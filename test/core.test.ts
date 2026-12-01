import assert from 'node:assert/strict';
import test from 'node:test';
import type { Candidate, Report, ScanContext, Source } from '../src/model';
import { scan } from '../src/scan';
import { profileSource, validateProfile } from '../src/profiles';

function context(objects: Record<string, { type: string } | null>, overrides: Partial<ScanContext> = {}): ScanContext {
    return {
        signal: new AbortController().signal,
        timeout: () => () => undefined,
        objects: () => Promise.resolve([]),
        allObjects: () => Promise.resolve({ objects: [], complete: true }),
        object: id => Promise.resolve((objects[id] as ioBroker.Object | null) ?? null),
        state: () => Promise.resolve(null),
        directory: () => Promise.resolve([]),
        file: () => Promise.resolve(''),
        ...overrides,
    };
}

function candidate(targetId: string, extra: Partial<Candidate> = {}): Candidate {
    return {
        sourceId: 'fixture',
        instanceId: 'fixture.0',
        targetId,
        expected: ['state'],
        usage: 'read',
        kind: 'literal',
        location: { objectId: 'fixture.0.script', path: ['native', 'target'] },
        ...extra,
    };
}

function source(
    extractions: Array<{ instanceId: string; coverage: 'complete' | 'partial' | 'error'; candidates: Candidate[] }>,
): Source {
    return {
        id: 'fixture',
        async *collect() {
            await Promise.resolve();
            for (const extraction of extractions) {
                yield { ...extraction, diagnostics: [] };
            }
        },
    };
}

void test('resolves existence and type, and keeps separate locations for duplicate targets', async () => {
    let calls = 0;
    const ctx = context(
        { 'good.id': { type: 'state' }, 'wrong.id': { type: 'channel' } },
        {
            object: id => {
                calls++;
                return Promise.resolve(
                    ({ 'good.id': { type: 'state' }, 'wrong.id': { type: 'channel' } }[id] as
                        ioBroker.Object | undefined) ?? null,
                );
            },
        },
    );
    const report = await scan(ctx, [
        source([
            {
                instanceId: 'fixture.0',
                coverage: 'complete',
                candidates: [
                    candidate('good.id'),
                    candidate('wrong.id'),
                    candidate('missing.id'),
                    candidate('good.id', { location: { file: 'scripts/main.js', line: 3 } }),
                ],
            },
        ]),
    ]);
    assert.deepEqual(report.findings.map(item => item.outcome).sort(), ['missing', 'type-conflict']);
    const conflict = report.findings.find(item => item.outcome === 'type-conflict');
    assert.equal(conflict?.actualType, 'channel');
    assert.equal(report.findings.find(item => item.outcome === 'missing')?.actualType, undefined);
    const sameReference = await scan(context({ 'wrong.id': { type: 'device' } }), [
        source([{ instanceId: 'fixture.0', coverage: 'complete', candidates: [candidate('wrong.id')] }]),
    ]);
    assert.equal(sameReference.findings[0].key, conflict?.key, 'detected type does not change the stable finding key');
    assert.equal(calls, 3, 'the per-scan cache performs only one lookup for each target');
    assert.equal(new Set(report.findings.map(item => item.key)).size, 2);
});

void test('dynamic and invalid references are explicit without performing lookups', async () => {
    let calls = 0;
    const report = await scan(
        context(
            {},
            {
                object: () => {
                    calls++;
                    return Promise.resolve(null);
                },
            },
        ),
        [
            source([
                {
                    instanceId: 'fixture.0',
                    coverage: 'complete',
                    candidates: [candidate('', { kind: 'dynamic' }), candidate('unsafe', { invalid: true })],
                },
            ]),
        ],
    );
    assert.deepEqual(report.findings.map(item => item.outcome).sort(), ['dynamic', 'invalid']);
    assert.equal(calls, 0);
});

void test('uncertain missing references are unresolved and failed lookup does not claim absence', async () => {
    const report = await scan(
        context(
            {},
            {
                object: id => {
                    if (id === 'unknown') {
                        return Promise.reject(new Error('sensitive backend detail'));
                    }
                    return Promise.resolve(null);
                },
            },
        ),
        [
            source([
                {
                    instanceId: 'fixture.0',
                    coverage: 'complete',
                    candidates: [candidate('uncertain', { uncertain: true }), candidate('unknown')],
                },
            ]),
        ],
    );
    assert.deepEqual(
        report.findings.map(item => item.outcome),
        ['unresolved'],
    );
    assert.equal(report.sources[0].coverage, 'partial');
    assert.deepEqual(
        report.sources[0].diagnostics.map(item => item.code),
        ['object-lookup-error'],
    );
    assert.equal(JSON.stringify(report).includes('sensitive backend detail'), false);
});

void test('retains findings as stale for incomplete selected sources, but not removed sources', async () => {
    const old = await scan(context({ 'missing.id': null }), [
        source([{ instanceId: 'fixture.0', coverage: 'complete', candidates: [candidate('missing.id')] }]),
    ]);
    const partial = await scan(
        context({}),
        [source([{ instanceId: 'fixture.0', coverage: 'partial', candidates: [] }])],
        old,
    );
    assert.equal(partial.findings.length, 1);
    assert.equal(partial.findings[0].stale, true);
    const repaired = await scan(
        context({ 'missing.id': { type: 'state' } }),
        [source([{ instanceId: 'fixture.0', coverage: 'partial', candidates: [candidate('missing.id')] }])],
        old,
    );
    assert.equal(repaired.findings.length, 0);
    const removed = await scan(context({}), [], old);
    assert.equal(removed.findings.length, 0);
});

void test('does not carry forward JavaScript dynamic-reference hints after the policy change', async () => {
    const dynamicSource: Source = {
        id: 'javascript',
        async *collect() {
            yield {
                instanceId: 'javascript.0',
                coverage: 'complete',
                candidates: [
                    candidate('', {
                        sourceId: 'javascript',
                        instanceId: 'javascript.0',
                        kind: 'dynamic',
                        location: { objectId: 'script.js.test', line: 1 },
                    }),
                ],
                diagnostics: [],
            };
        },
    };
    const incompleteSource: Source = {
        id: 'javascript',
        async *collect() {
            yield { instanceId: 'javascript.0', coverage: 'partial', candidates: [], diagnostics: [] };
        },
    };
    const previous = await scan(context({}), [dynamicSource]);
    const current = await scan(context({}), [incompleteSource], previous);

    assert.deepEqual(
        previous.findings.map(item => item.outcome),
        ['dynamic'],
    );
    assert.deepEqual(current.findings, []);
});

void test('validates declarative profiles and extracts only namespace-scoped configured references', async () => {
    const profile = validateProfile({
        id: 'sample-lamp-links',
        version: 1,
        adapter: 'samplelamp',
        collection: { type: 'instance-config' },
        rules: [
            { id: 'target', path: ['primaryState'], format: 'id', expected: ['state'] },
            { id: 'protected', path: ['opaque'], format: 'id', expected: ['state'] },
        ],
    });
    const src = profileSource(profile);
    const profileCtx = context(
        {},
        {
            objects: (_type, prefix) =>
                Promise.resolve(
                    prefix === 'system.adapter.samplelamp.'
                        ? [{ _id: 'system.adapter.samplelamp.0' } as ioBroker.Object]
                        : [],
                ),
            object: id =>
                Promise.resolve(
                    (id === 'system.adapter.samplelamp.0'
                        ? { type: 'instance', native: { primaryState: '  Test.0.Å  ', opaque: 'internal.value' } }
                        : id === 'system.adapter.samplelamp'
                          ? { type: 'adapter', protectedNative: ['opaque'] }
                          : null) as ioBroker.Object | null,
                ),
        },
    );
    const extractions = [];
    for await (const extraction of src.collect(profileCtx)) {
        extractions.push(extraction);
    }
    assert.equal(extractions[0].instanceId, 'samplelamp.0');
    assert.equal(extractions[0].candidates.length, 1);
    assert.equal(extractions[0].coverage, 'partial');
    assert.equal(extractions[0].candidates[0].instanceId, 'samplelamp.0');
    assert.equal(extractions[0].candidates[0].location.objectId, 'system.adapter.samplelamp.0');
    assert.equal(extractions[0].candidates[0].targetId, '  Test.0.Å  ');
    assert.deepEqual(extractions[0].candidates[0].location.path, ['primaryState']);
    assert.equal(
        validateProfile({
            id: 'vis2-example',
            version: 1,
            adapter: 'vis-2',
            collection: { type: 'instance-config' },
            rules: [{ id: 'binding', path: ['oid'], format: 'id', expected: ['state'] }],
        }).adapter,
        'vis-2',
    );
    assert.throws(
        () =>
            validateProfile({
                id: 'bad-profile',
                version: 2,
                adapter: 'samplelamp',
                collection: { type: 'files', files: ['../../secrets.json'] },
                rules: [{ id: 'x', path: ['native', 'password'], format: 'id', expected: ['state'] }],
            }),
        /Invalid profile version/,
    );
    assert.throws(
        () =>
            validateProfile({
                id: 'bad-profile',
                version: 1,
                adapter: 'samplelamp',
                collection: { type: 'files', files: ['../../secrets.json'] },
                rules: [{ id: 'x', path: ['native', 'password'], format: 'id', expected: ['state'] }],
            }),
        /Invalid profile collection.files/,
    );
});

void test('marks profile references inactive when the source adapter instance is disabled', async () => {
    const profile = validateProfile({
        id: 'disabled-profile',
        version: 1,
        adapter: 'samplelamp',
        collection: { type: 'instance-config' },
        rules: [{ id: 'target', path: ['target'], format: 'id', expected: ['state'] }],
    });
    const src = profileSource(profile);
    const profileContext = context(
        {},
        {
            objects: () =>
                Promise.resolve([
                    { _id: 'system.adapter.samplelamp.0', common: { enabled: false } } as ioBroker.Object,
                ]),
            object: id =>
                Promise.resolve(
                    id === 'system.adapter.samplelamp.0'
                        ? ({
                              _id: id,
                              type: 'instance',
                              common: { enabled: false },
                              native: { target: 'device.0.state' },
                          } as unknown as ioBroker.Object)
                        : null,
                ),
        },
    );
    const extractions = [];
    for await (const extraction of src.collect(profileContext)) {
        extractions.push(extraction);
    }
    assert.equal(extractions[0].candidates.length, 1);
    assert.equal(extractions[0].candidates[0].inactive, true);
});

void test('rejects secret-like state profile IDs while accepting ordinary state IDs', () => {
    const profile = {
        id: 'state-profile',
        version: 1,
        adapter: 'samplelamp',
        rules: [{ id: 'target', path: ['value'], format: 'id', expected: ['state'] }],
    };
    const valid = validateProfile({
        ...profile,
        collection: { type: 'states', ids: ['temperature', 'sensor.current'] },
    });
    assert.deepEqual(valid.collection, { type: 'states', ids: ['temperature', 'sensor.current'] });
    for (const id of ['credentials.apiToken', 'system.auth.password', 'privateKey']) {
        assert.throws(
            () => validateProfile({ ...profile, collection: { type: 'states', ids: [id] } }),
            /Invalid profile collection\.ids: must not select secret-like state IDs/,
        );
    }
});

void test('reports source exceptions without leaking the exception text', async () => {
    const broken: Source = {
        id: 'broken',
        async *collect() {
            yield { instanceId: 'broken.0', coverage: 'complete', candidates: [], diagnostics: [] };
            await Promise.reject(new Error('secret path /home/user'));
        },
    };
    const report: Report = await scan(context({}), [broken]);
    const failure = report.sources.find(item => item.coverage === 'error');
    assert.ok(failure);
    assert.deepEqual(
        failure.diagnostics.map(item => item.code),
        ['source-error'],
    );
    assert.equal(JSON.stringify(report).includes('/home/user'), false);
});

void test('reports aggregate partial when one source fails but another is usable', async () => {
    const broken: Source = {
        id: 'broken',
        async *collect(ctx) {
            await Promise.resolve();
            if (ctx.signal.aborted) {
                yield { instanceId: '', coverage: 'skipped', candidates: [], diagnostics: [] };
            }
            throw new Error('hidden');
        },
    };
    const usable: Source = source([
        { instanceId: 'fixture.0', coverage: 'complete', candidates: [candidate('missing.id')] },
    ]);
    const report = await scan(context({ 'missing.id': null }), [broken, usable]);
    assert.equal(report.coverage, 'partial');
    assert.equal(report.findings[0].outcome, 'missing');
    const onlyFailure = await scan(context({}), [broken]);
    assert.equal(onlyFailure.coverage, 'error');
});

void test('bounds source candidates and object lookups with visible partial coverage', async () => {
    const candidates = Array.from({ length: 80_001 }, (_, index) => candidate(`exists.${index}`));
    let lookups = 0;
    const report = await scan(
        context(
            {},
            {
                object: () => {
                    lookups++;
                    return Promise.resolve({ type: 'state' } as unknown as ioBroker.Object);
                },
            },
        ),
        [source([{ instanceId: 'fixture.0', coverage: 'complete', candidates }])],
    );
    assert.equal(lookups, 50_000);
    assert.equal(report.sources[0].checked, 50_000);
    assert.equal(report.sources[0].coverage, 'partial');
    assert.ok(report.sources[0].diagnostics.some(item => item.code === 'candidate-limit'));
    assert.ok(report.sources[0].diagnostics.some(item => item.code === 'lookup-limit'));
});

void test('applies the expanded per-source and total candidate budgets', async () => {
    const candidatesFor = (sourceId: string, count: number): Source => {
        const instanceId = `${sourceId}.0`;
        const repeatedCandidate = candidate('exists.id', { sourceId, instanceId });
        return {
            id: sourceId,
            async *collect() {
                yield {
                    instanceId,
                    coverage: 'complete' as const,
                    candidates: Array.from({ length: count }, () => repeatedCandidate),
                    diagnostics: [],
                };
            },
        };
    };
    const report = await scan(context({ 'exists.id': { type: 'state' } }), [
        candidatesFor('javascript', 80_001),
        candidatesFor('other', 80_000),
        candidatesFor('third', 80_000),
    ]);

    assert.deepEqual(
        report.sources.map(({ sourceId, checked, coverage, diagnostics }) => ({
            sourceId,
            checked,
            coverage,
            diagnosticCodes: diagnostics.map(item => item.code),
        })),
        [
            { sourceId: 'javascript', checked: 80_000, coverage: 'partial', diagnosticCodes: ['candidate-limit'] },
            { sourceId: 'other', checked: 80_000, coverage: 'complete', diagnosticCodes: [] },
            { sourceId: 'third', checked: 40_000, coverage: 'partial', diagnosticCodes: ['candidate-limit'] },
        ],
    );
});

void test('preserves exact array indices and marks malformed list entries as partial', async () => {
    const profile = validateProfile({
        id: 'indexed-list',
        version: 1,
        adapter: 'samplelamp',
        collection: { type: 'instance-config' },
        rules: [{ id: 'targets', path: ['targets'], format: 'list', expected: ['state'] }],
    });
    const src = profileSource(profile);
    const profileCtx = context(
        {},
        {
            objects: (_type, prefix) =>
                Promise.resolve(
                    prefix === 'system.adapter.samplelamp.'
                        ? [{ _id: 'system.adapter.samplelamp.0' } as ioBroker.Object]
                        : [],
                ),
            object: id =>
                Promise.resolve(
                    id === 'system.adapter.samplelamp.0'
                        ? ({ native: { targets: ['first', 7, 'third'] } } as unknown as ioBroker.Object)
                        : null,
                ),
        },
    );
    const [extraction] = await (async () => {
        const items = [];
        for await (const item of src.collect(profileCtx)) {
            items.push(item);
        }
        return items;
    })();
    assert.equal(extraction.coverage, 'partial');
    assert.deepEqual(
        extraction.candidates.map(item => item.location.path),
        [
            ['targets', 0],
            ['targets', 2],
        ],
    );
    assert.ok(extraction.diagnostics.some(item => item.code === 'profile-malformed-reference'));
    assert.throws(
        () =>
            validateProfile({
                id: 'bad-profile',
                version: 1,
                adapter: 'vis-2',
                collection: { type: 'instance-config' },
                rules: [{ id: 'x', path: ['__proto__'], format: 'id', expected: ['state'] }],
            }),
        /prototype fields/,
    );
});
