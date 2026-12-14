import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Storage } from '../src/storage';
import type { Candidate, Report, ScanContext, Source } from '../src/model';
import { partialCoverageMessages, scan } from '../src/scan';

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
    extractions: Array<{
        instanceId: string;
        coverage: 'complete' | 'partial' | 'skipped' | 'error';
        candidates: Candidate[];
    }>,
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

function auraWidgetCandidate(
    targetId: string,
    usage: 'read' | 'write',
    path = ['state', 'layouts', 0, 'widgets', 0, 'datapoint'],
): Candidate {
    return candidate(targetId, {
        sourceId: 'aura',
        instanceId: 'aura.0',
        usage,
        kind: 'aura-widget-datapoint',
        location: { objectId: 'aura.0.config.dashboard', path, label: 'Home / Switch' },
    });
}

function auraSource(candidates: Candidate[]): Source {
    return {
        id: 'aura',
        async *collect() {
            yield { instanceId: 'aura.0', coverage: 'partial', candidates, diagnostics: [] };
        },
    };
}

void test('combines complementary Aura widget datapoint usages only for findings', async () => {
    const candidates = [auraWidgetCandidate('missing.id', 'read'), auraWidgetCandidate('missing.id', 'write')];
    const report = await scan(context({}), [auraSource(candidates)]);

    assert.equal(report.findings.length, 1);
    assert.equal(report.findings[0].usage, 'read/write');

    const collected: Candidate[] = [];
    await scan(context({}), [auraSource(candidates)], undefined, undefined, {
        collectOnly: true,
        referenceSearch: true,
        onCandidate: item => collected.push(item),
    });
    assert.deepEqual(
        collected.map(item => item.usage),
        ['read', 'write'],
    );
});

void test('deduplicates Aura widget datapoints shown by different hosts without changing reference collection', async () => {
    const read = auraWidgetCandidate('missing.id', 'read');
    const secondView: Candidate = { ...read, location: { ...read.location, label: 'Other / Switch' } };
    const original = await scan(context({}), [auraSource([read])]);

    for (const usage of ['read', 'write'] as const) {
        const report = await scan(context({}), [auraSource([{ ...secondView, usage }, read])]);
        assert.equal(report.findings.length, 1);
        assert.equal(report.findings[0].usage, usage === 'read' ? 'read' : 'read/write');
        assert.equal(report.findings[0].outcome, 'missing');
        if (usage === 'write') {
            assert.equal(report.findings[0].key, original.findings[0].key);
        }
    }

    const collected: Candidate[] = [];
    const candidates = [secondView, read, { ...secondView, usage: 'write' as const }];
    const report = await scan(context({}), [auraSource(candidates)], undefined, undefined, {
        collectOnly: true,
        referenceSearch: true,
        onCandidate: item => collected.push(item),
    });
    assert.deepEqual(collected, candidates);
    assert.equal(report.sources[0].checked, 0);
    assert.deepEqual(report.findings, []);
});

void test('combines Aura datapoints only when both target and location match', async () => {
    const report = await scan(context({}), [
        auraSource([
            auraWidgetCandidate('missing.id', 'read'),
            auraWidgetCandidate('missing.id', 'write'),
            auraWidgetCandidate('missing.id', 'write', ['state', 'layouts', 1, 'widgets', 0, 'datapoint']),
            auraWidgetCandidate('other.id', 'write'),
        ]),
    ]);

    assert.deepEqual(report.findings.map(item => item.usage).sort(), ['read/write', 'write', 'write']);
});

void test('a partial Aura scan replaces renamed or reordered findings only for the checked field', async () => {
    const read = auraWidgetCandidate('missing.id', 'read');
    const previous = await scan(context({}), [
        auraSource([
            { ...read, location: { ...read.location, label: 'Previous / Switch' } },
            auraWidgetCandidate('missing.id', 'read', ['state', 'layouts', 1, 'widgets', 0, 'datapoint']),
        ]),
    ]);
    const old = previous.findings.find(item => item.location.path?.[2] === 0);
    const distinct = previous.findings.find(item => item.location.path?.[2] === 1);
    assert.ok(old);
    assert.ok(distinct);
    previous.findings.push({
        ...old,
        key: 'legacy-reordered',
        location: { label: read.location.label, path: read.location.path, objectId: read.location.objectId },
    });
    const freshSource = auraSource([read]);

    const missing = await scan(context({}), [freshSource], previous);
    assert.deepEqual(
        missing.findings.filter(item => !item.stale).map(item => item.location),
        [read.location],
    );
    assert.deepEqual(
        missing.findings.filter(item => item.stale),
        [{ ...distinct, stale: true }],
    );

    const conflict = await scan(context({ 'missing.id': { type: 'channel' } }), [freshSource], previous);
    assert.deepEqual(
        conflict.findings.map(item => [item.location.path?.[2], item.outcome, item.actualType, item.stale]).sort(),
        [
            [0, 'type-conflict', 'channel', undefined],
            [1, 'missing', undefined, true],
        ],
    );

    const resolved = await scan(context({ 'missing.id': { type: 'state' } }), [freshSource], previous);
    assert.deepEqual(resolved.findings, [{ ...distinct, stale: true }]);
});

void test('coalesces legacy Aura read/write findings during partial carry-forward', async () => {
    const read = auraWidgetCandidate('missing.id', 'read');
    const write = auraWidgetCandidate('missing.id', 'write');
    const previous: Report = {
        id: 'legacy',
        startedAt: 0,
        finishedAt: 1,
        coverage: 'partial',
        sources: [],
        findings: [read, { ...write, location: { ...write.location, label: 'Previous / Switch' } }].map(
            (item, index) => ({ ...item, key: `legacy-${index}`, outcome: 'missing' as const }),
        ),
    };

    const stillReferenced = await scan(context({}), [auraSource([read, write])], previous);
    assert.equal(stillReferenced.findings.length, 1);
    assert.equal(stillReferenced.findings[0].usage, 'read/write');
    assert.equal(stillReferenced.findings[0].stale, undefined);

    const resolved = await scan(context({ 'missing.id': { type: 'state' } }), [auraSource([read, write])], previous);
    assert.deepEqual(resolved.findings, []);

    const lookupFailed = await scan(
        context({}, { object: () => Promise.reject(new Error('lookup failed')) }),
        [auraSource([read, write])],
        previous,
    );
    assert.equal(lookupFailed.findings.length, 1);
    assert.equal(lookupFailed.findings[0].usage, 'read/write');
    assert.equal(lookupFailed.findings[0].stale, true);

    const configUnavailable = await scan(context({}), [auraSource([])], previous);
    assert.equal(configUnavailable.findings.length, 1);
    assert.equal(configUnavailable.findings[0].usage, 'read/write');
    assert.equal(configUnavailable.findings[0].stale, true);
});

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

void test('keeps JavaScript finding keys when source positions shift', async () => {
    const jsSource = (lines: number[], identityContext = 'a'.repeat(64), partial = false): Source => ({
        id: 'javascript',
        async *collect() {
            yield {
                instanceId: 'javascript.0',
                coverage: partial ? 'partial' : 'complete',
                diagnostics: [],
                candidates: lines.map(line =>
                    candidate('missing.id', {
                        sourceId: 'javascript',
                        instanceId: 'javascript.0',
                        kind: 'getState',
                        identityContext,
                        location: { objectId: 'script.js.test', line, column: 10 },
                    }),
                ),
            };
        },
    });
    const initial = await scan(context({}), [jsSource([1, 2])]);
    const shifted = await scan(context({}), [jsSource([2, 3])], initial);
    assert.equal(initial.findings.length, 2);
    assert.equal(new Set(initial.findings.map(item => item.key)).size, 2);
    assert.deepEqual(
        shifted.findings.map(item => item.key),
        initial.findings.map(item => item.key),
    );
    assert.deepEqual(shifted.findings.map(item => item.location.line).sort(), [2, 3]);
    const failedLookup = await scan(
        context(
            {},
            {
                object: async () => {
                    throw new Error('lookup failed');
                },
            },
        ),
        [jsSource([1, 2])],
        initial,
    );
    assert.ok(failedLookup.findings.every(item => item.stale));
    const recovered = await scan(context({}), [jsSource([1, 2])], failedLookup);
    assert.deepEqual(
        recovered.findings.map(item => item.key),
        initial.findings.map(item => item.key),
    );
    const removedDuplicate = await scan(context({}), [jsSource([2])], shifted);
    assert.equal(
        shifted.findings.some(item => item.key === removedDuplicate.findings[0].key),
        false,
    );
    const reintroduced = await scan(context({}), [jsSource([1, 2])], removedDuplicate);
    assert.equal(
        reintroduced.findings.some(item => initial.findings.some(old => old.key === item.key)),
        false,
    );
    const partial = await scan(context({}), [jsSource([2], 'a'.repeat(64), true)], shifted);
    const partialAgain = await scan(context({}), [jsSource([2], 'a'.repeat(64), true)], partial);
    assert.equal(partialAgain.findings.length, partial.findings.length);
    assert.equal(partialAgain.findings.find(item => !item.stale)?.key, partial.findings.find(item => !item.stale)?.key);
    const replaced = await scan(context({}), [jsSource([2, 4], 'b'.repeat(64))], shifted);
    assert.equal(
        replaced.findings.some(item => shifted.findings.some(old => old.key === item.key)),
        false,
    );
    const legacy = {
        ...initial,
        findings: initial.findings.map((item, index) => ({
            ...item,
            identityContext: undefined,
            key: String(index).repeat(64),
        })),
    };
    const unchangedLegacy = await scan(context({}), [jsSource([1, 2])], legacy);
    assert.deepEqual(
        unchangedLegacy.findings.map(item => item.key).sort(),
        legacy.findings.map(item => item.key).sort(),
    );
    const single = await scan(context({}), [jsSource([1])]);
    const unrelatedEdit = await scan(context({}), [jsSource([1], 'b'.repeat(64))], single);
    assert.equal(unrelatedEdit.findings[0].key, single.findings[0].key);
    single.findings[0].key = 'a'.repeat(64);
    delete single.findings[0].identityContext;
    const migrated = await scan(context({}), [jsSource([2])], single);
    assert.equal(migrated.findings[0].key, 'a'.repeat(64));
});

void test('retains ignored JavaScript identities across resolution and storage reload without matching ambiguous duplicates', async t => {
    const directory = await mkdtemp(join(process.cwd(), '.test-build', 'js-identity-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const jsSource = (lines: number[], hash: string): Source => ({
        id: 'javascript',
        async *collect() {
            yield {
                instanceId: 'javascript.0',
                coverage: 'complete',
                diagnostics: [],
                candidates: lines.map(line =>
                    candidate('missing.id', {
                        sourceId: 'javascript',
                        instanceId: 'javascript.0',
                        kind: 'getState',
                        identityContext: hash.repeat(64),
                        location: { objectId: 'script.js.test', line, column: 1 },
                    }),
                ),
            };
        },
    });
    const initial = await scan(context({}), [jsSource([1], 'a')]);
    const key = initial.findings[0].key;
    const resolved = await scan(
        context({ 'missing.id': { type: 'state' } }),
        [jsSource([2], 'b')],
        initial,
        undefined,
        { ignoredKeys: [key] },
    );
    assert.equal(resolved.findings.length, 0);
    const storage = new Storage(directory);
    await storage.update(current => ({ ...current, report: resolved, ignored: [key] }));
    const restored = new Storage(directory);
    await restored.load();
    const recurring = await scan(context({}), [jsSource([3], 'c')], restored.current.report, undefined, {
        ignoredKeys: restored.current.ignored,
    });
    assert.equal(recurring.findings[0].key, key);
    const unavailable: Source = {
        id: 'javascript',
        async *collect() {
            yield { instanceId: 'javascript.0', coverage: 'partial', candidates: [], diagnostics: [] };
        },
    };
    const interrupted = await scan(context({}), [unavailable], restored.current.report, undefined, {
        ignoredKeys: [key],
    });
    const afterInterruption = await scan(context({}), [jsSource([3], 'c')], interrupted, undefined, {
        ignoredKeys: [key],
    });
    assert.equal(afterInterruption.findings[0].key, key);

    const duplicates = await scan(context({}), [jsSource([1, 2], 'a')]);
    const ignored = duplicates.findings[0].key;
    const resolvedDuplicates = await scan(
        context({ 'missing.id': { type: 'state' } }),
        [jsSource([1, 2], 'a')],
        duplicates,
        undefined,
        { ignoredKeys: [ignored] },
    );
    const changed = await scan(context({}), [jsSource([2], 'b')], resolvedDuplicates, undefined, {
        ignoredKeys: [ignored],
    });
    assert.notEqual(changed.findings[0].key, ignored);
});

void test('preserves the original ignored duplicate group through a partial scan and restart', async t => {
    const directory = await mkdtemp(join(process.cwd(), '.test-build', 'js-partial-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const source = (lines: number[], coverage: 'complete' | 'partial', hash = 'a'): Source => ({
        id: 'javascript',
        async *collect() {
            yield {
                instanceId: 'javascript.0',
                coverage,
                diagnostics: [],
                candidates: lines.map(line =>
                    candidate('missing.id', {
                        sourceId: 'javascript',
                        instanceId: 'javascript.0',
                        kind: 'getState',
                        identityContext: hash.repeat(64),
                        location: { objectId: 'script.js.test', line, column: 1 },
                    }),
                ),
            };
        },
    });
    const initial = await scan(context({}), [source([1, 2], 'complete')]);
    const ignored = initial.findings[0].key;
    const options = { ignoredKeys: [ignored] };
    const resolved = await scan(
        context({ 'missing.id': { type: 'state' } }),
        [source([1, 2], 'complete')],
        initial,
        undefined,
        options,
    );
    const partial = await scan(context({}), [source([2], 'partial')], resolved, undefined, options);
    assert.notEqual(partial.findings[0].key, ignored);
    assert.deepEqual(
        partial.javascriptReferences?.map(item => item.key).sort(),
        initial.findings.map(item => item.key).sort(),
    );
    const storage = new Storage(directory);
    await storage.update(current => ({ ...current, report: partial, ignored: [ignored] }));
    const restored = new Storage(directory);
    await restored.load();
    const recovered = await scan(
        context({}),
        [source([1, 2], 'complete')],
        restored.current.report,
        undefined,
        options,
    );
    assert.deepEqual(recovered.findings.map(item => item.key).sort(), initial.findings.map(item => item.key).sort());
    const changed = await scan(
        context({}),
        [source([2], 'complete', 'b')],
        restored.current.report,
        undefined,
        options,
    );
    assert.ok(changed.findings.every(item => item.key !== ignored));

    const legacy = {
        ...partial,
        javascriptReferences: undefined,
        findings: [...partial.findings, ...initial.findings.map(item => ({ ...item, stale: true }))],
    };
    const migrated = await scan(context({}), [source([2], 'partial')], legacy, undefined, options);
    const afterMigration = await scan(context({}), [source([1, 2], 'complete')], migrated, undefined, options);
    assert.deepEqual(
        afterMigration.findings.map(item => item.key).sort(),
        initial.findings.map(item => item.key).sort(),
    );
});

void test('reserves JavaScript reference capacity for genuinely ignored findings', async () => {
    const source: Source = {
        id: 'javascript',
        async *collect() {
            yield {
                instanceId: 'javascript.0',
                coverage: 'complete',
                diagnostics: [],
                candidates: Array.from({ length: 2001 }, (_, index) =>
                    candidate('missing.id', {
                        sourceId: 'javascript',
                        instanceId: 'javascript.0',
                        kind: 'getState',
                        identityContext: 'a'.repeat(64),
                        location: { objectId: `script.js.${index}`, line: 1, column: 1 },
                    }),
                ),
            };
        },
    };
    const initial = await scan(context({}), [source]);
    const ignored = initial.findings.find(item => item.location.objectId === 'script.js.2000')!.key;
    const resolved = await scan(context({ 'missing.id': { type: 'state' } }), [source], initial, undefined, {
        ignoredKeys: [ignored],
    });
    assert.deepEqual(
        resolved.javascriptReferences?.map(item => item.key),
        [ignored],
    );
    const recurring = await scan(context({}), [source], resolved, undefined, { ignoredKeys: [ignored] });
    assert.equal(recurring.findings.find(item => item.location.objectId === 'script.js.2000')?.key, ignored);
    assert.equal(recurring.findings.filter(item => item.key === ignored).length, 1);
});

void test('preserves ignored JavaScript identities while scripts are excluded', async () => {
    let scriptHash = 'a'.repeat(64);
    const source: Source = {
        id: 'javascript',
        async *collect(_ctx, options) {
            yield {
                instanceId: 'javascript.0',
                coverage: 'complete',
                diagnostics: [],
                candidates: options?.scriptExcluded?.('javascript.0', 'script.js.test')
                    ? []
                    : [
                          candidate('missing.id', {
                              sourceId: 'javascript',
                              instanceId: 'javascript.0',
                              kind: 'getState',
                              identityContext: scriptHash,
                              location: { objectId: 'script.js.test', line: 1, column: 1 },
                          }),
                      ],
            };
        },
    };
    const initial = await scan(context({}), [source]);
    const key = initial.findings[0].key;
    const excluded = await scan(context({}), [source], initial, undefined, {
        ignoredKeys: [key],
        scope: { excludedInstances: [], excludedScripts: { 'javascript.0': ['script.js.test'] } },
    });
    assert.equal(excluded.findings.length, 0);
    assert.equal(excluded.javascriptReferences?.[0].key, key);
    const restored = await scan(context({}), [source], excluded, undefined, { ignoredKeys: [key] });
    assert.equal(restored.findings[0].key, key);
    scriptHash = 'b'.repeat(64);
    const otherExcluded = await scan(context({}), [source], restored, undefined, {
        ignoredKeys: [key],
        scope: { excludedInstances: [], excludedScripts: { 'javascript.0': ['script.js.other'] } },
    });
    assert.equal(otherExcluded.findings[0].key, key);
});

void test('reports an ignored JavaScript identity overflow instead of silently losing coverage', async () => {
    const source: Source = {
        id: 'javascript',
        async *collect() {
            yield {
                instanceId: 'javascript.0',
                coverage: 'complete',
                diagnostics: [],
                candidates: Array.from({ length: 2001 }, (_, index) =>
                    candidate('missing.id', {
                        sourceId: 'javascript',
                        instanceId: 'javascript.0',
                        kind: 'getState',
                        identityContext: 'a'.repeat(64),
                        location: { objectId: 'script.js.test', line: index + 1, column: 1 },
                    }),
                ),
            };
        },
    };
    const initial = await scan(context({}), [source]);
    const ignored = initial.findings[0].key;
    const resolved = await scan(context({ 'missing.id': { type: 'state' } }), [source], initial, undefined, {
        ignoredKeys: [ignored],
    });
    assert.equal(resolved.coverage, 'partial');
    assert.ok(resolved.sources[0].diagnostics.some(item => item.code === 'javascript-identity-limit'));
    assert.match(partialCoverageMessages(resolved).warning!, /identity limit reached/);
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

void test('does not count uninstalled adapters as incomplete scan coverage', async t => {
    const absent = { ...source([]), id: 'absent' };
    const cases = [
        [[], 'not-installed'],
        [['complete'], 'complete'],
        [['partial'], 'partial'],
        [['skipped'], 'skipped'],
        [['complete', 'skipped'], 'partial'],
        [['error'], 'error'],
    ] as const;

    for (const [coverages, expected] of cases) {
        await t.test(`not-installed + ${coverages.join(' + ') || 'no other sources'}`, async () => {
            const extractions = coverages.map((coverage, index) => ({
                instanceId: `fixture.${index}`,
                coverage,
                candidates: [],
            }));
            const report = await scan(context({}), extractions.length ? [absent, source(extractions)] : [absent]);

            assert.equal(report.coverage, expected);
            assert.equal(report.sources.find(entry => entry.sourceId === 'absent')?.coverage, 'not-installed');
        });
    }
});

void test('formats bounded and safe partial coverage reasons', async () => {
    const javascript: Source = {
        id: 'javascript',
        async *collect() {
            yield {
                instanceId: 'javascript.0',
                coverage: 'partial',
                candidates: [],
                diagnostics: [
                    {
                        code: 'script-parse-error',
                        location: { objectId: 'script.js.test', line: 12, label: 'secret value' },
                    },
                    { code: 'unexpected-code' },
                    { code: 'secret\nvalue' },
                    { code: 'omitted-code' },
                ],
            };
        },
    };
    const report = await scan(context({}), [
        javascript,
        { ...source([]), id: 'absent' },
        source([
            { instanceId: 'fixture.0', coverage: 'error', candidates: [] },
            { instanceId: 'fixture.1', coverage: 'skipped', candidates: [] },
        ]),
    ]);
    const warning = partialCoverageMessages(report).warning!;
    assert.match(warning, /javascript javascript\.0 \[partial\]/);
    assert.match(warning, /Script could not be parsed.*script-parse-error.*script\.js\.test:12/);
    assert.match(warning, /unexpected-code/);
    assert.match(warning, /source-diagnostic/);
    assert.match(warning, /fixture\.0 \[error\]: No diagnostic available/);
    assert.match(warning, /fixture\.1 \[skipped\]: No diagnostic available/);
    assert.match(warning, /additional diagnostics omitted/);
    assert.doesNotMatch(warning, /secret|omitted-code|absent/);
    assert.equal(
        partialCoverageMessages(
            await scan(context({}), [
                source([{ instanceId: 'fixture.0', coverage: 'complete', candidates: [] }]),
                { ...source([]), id: 'absent' },
            ]),
        ).warning,
        undefined,
    );
    assert.equal(
        partialCoverageMessages(await scan(context({}), [{ ...source([]), id: 'absent' }])).warning,
        undefined,
    );
    const many = await scan(context({}), [
        source(
            Array.from({ length: 12 }, (_, index) => ({
                instanceId: `fixture.${index}`,
                coverage: 'partial' as const,
                candidates: [],
            })),
        ),
    ]);
    assert.match(partialCoverageMessages(many).warning!, /2 additional source entries omitted/);
    const reasons = {
        ...report,
        sources: [
            {
                sourceId: 'aura',
                instanceId: 'aura.0',
                coverage: 'partial' as const,
                checked: 0,
                diagnostics: [
                    { code: 'instance-excluded' },
                    { code: 'scripts-excluded' },
                    { code: 'aura-pin-vault-not-scanned' },
                ],
            },
        ],
    };
    const messages = partialCoverageMessages(reasons);
    assert.match(messages.info!, /Instance excluded.*Scripts excluded/);
    assert.match(messages.warning!, /PIN-protected Aura content/);
    assert.doesNotMatch(messages.warning!, /excluded/);
    const error = { ...reasons, sources: [{ ...reasons.sources[0], coverage: 'error' as const }] };
    assert.equal(partialCoverageMessages(error).info, undefined);
    assert.match(partialCoverageMessages(error).warning!, /instance-excluded/);
    assert.match(partialCoverageMessages({ ...reasons, sources: [] }).warning!, /No diagnostic available/);

    const missingDiagnostic = await scan(
        context({}),
        [{ ...source([{ instanceId: 'javascript.0', coverage: 'partial', candidates: [] }]), id: 'javascript' }],
        undefined,
        undefined,
        { scope: { excludedInstances: [], excludedScripts: { 'javascript.0': ['script.js.test'] } } },
    );
    assert.match(partialCoverageMessages(missingDiagnostic).info!, /scripts-excluded/);
    assert.match(partialCoverageMessages(missingDiagnostic).warning!, /source-coverage-incomplete/);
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
