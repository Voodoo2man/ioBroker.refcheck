import assert from 'node:assert/strict';
import test from 'node:test';
import type { Report, ScanContext } from '../src/model';
import { platformContext } from '../src/scan-context';
import fixture from './fixtures/platform-sources.json';
import { scan } from '../src/scan';
import { builtInSources } from '../src/sources';

function scanContextForFixture(): { context: () => ScanContext; setTargets: (present: boolean) => void } {
    const objects = new Map<string, unknown>(fixture.objects.map(object => [object._id, object]));
    const list = (
        { startkey, endkey }: ioBroker.GetObjectListParams,
        type?: string,
    ): { rows: { id: string; value: unknown }[] } => ({
        rows: [...objects.entries()]
            .filter(
                ([id, value]) =>
                    (!startkey || id >= startkey) &&
                    (!endkey || id <= endkey) &&
                    (!type || (value as { type: string }).type === type),
            )
            .map(([id, value]) => ({ id, value })),
    });
    const states = new Map(Object.entries(fixture.states));
    const content = JSON.stringify(fixture.vis);
    const adapter = {
        setTimeout: () => undefined,
        clearTimeout: () => undefined,
        getObjectViewAsync: (design: string, type: string, params: ioBroker.GetObjectListParams) => {
            assert.equal(design, 'system');
            return Promise.resolve(list(params, type));
        },
        getObjectListAsync: (params: ioBroker.GetObjectListParams) => Promise.resolve(list(params)),
        getForeignObjectAsync: (id: string) => Promise.resolve(objects.get(id) ?? null),
        getForeignStateAsync: (id: string) =>
            Promise.resolve(states.has(id) ? { val: states.get(id), ack: true } : null),
        readDirAsync: (namespace: string, path: string) => {
            assert.equal(namespace, 'vis-2.1');
            assert.ok(path === '' || path === 'Demo');
            return Promise.resolve(
                path === 'Demo'
                    ? [{ file: 'vis-views.json', isDir: false, stats: { size: Buffer.byteLength(content) } }]
                    : [{ file: 'Demo', isDir: true }],
            );
        },
        readFileAsync: (namespace: string, path: string) => {
            assert.equal(namespace, 'vis-2.1');
            assert.equal(path, 'Demo/vis-views.json');
            return Promise.resolve({ file: Buffer.from(content) });
        },
    } as unknown as ioBroker.Adapter;
    return {
        context: () => platformContext(adapter, new AbortController().signal),
        setTargets: present => {
            for (const target of fixture.targets) {
                if (present) {
                    objects.set(target.id, { _id: target.id, type: target.type });
                } else {
                    objects.delete(target.id);
                }
            }
        },
    };
}

void test('allObjects returns every object when the database contains more than 20,000 rows', async () => {
    const rows = Array.from({ length: 20_001 }, (_, index) => {
        const id = `fixture.${index}`;
        return { id, value: { _id: id, type: 'state' } };
    });
    let calls = 0;
    const adapter = {
        setTimeout: () => undefined,
        clearTimeout: () => undefined,
        getObjectListAsync: async () => {
            calls++;
            return { rows };
        },
    } as unknown as ioBroker.Adapter;
    const result = await platformContext(adapter, new AbortController().signal).allObjects();

    assert.equal(calls, 1);
    assert.equal(result.objects.length, rows.length);
    assert.equal(result.objects[20_000]._id, 'fixture.20000');
    assert.equal(result.complete, true);
});

void test('object queries accept up to the 100,000-row budget', async () => {
    const rows = Array.from({ length: 100_001 }, (_, index) => ({
        id: `fixture.0.${index}`,
        value: { _id: `fixture.0.${index}`, type: 'state' },
    }));
    const adapter = {
        setTimeout: () => undefined,
        clearTimeout: () => undefined,
        getObjectViewAsync: async () => ({ rows }),
    } as unknown as ioBroker.Adapter;
    const context = platformContext(adapter, new AbortController().signal);

    await assert.rejects(context.objects('state', 'fixture.0.'), /Object collection limit/);
    const bounded = await context.objectsBounded!('state', 'fixture.0.', 100_000);
    assert.equal(bounded.objects.length, 100_000);
    assert.equal(bounded.complete, false);
    rows.pop();
    assert.equal((await context.objects('state', 'fixture.0.')).length, 100_000);
    assert.equal((await context.objectsBounded!('state', 'fixture.0.', 100_000)).complete, true);
});

void test('database timeouts use adapter timers and clear them after aborting an operation', async () => {
    let expire: (() => void) | undefined;
    let cleared = false;
    const adapter = {
        setTimeout: (callback: () => void) => {
            expire = callback;
            return undefined;
        },
        clearTimeout: (timer: undefined) => {
            assert.equal(timer, undefined);
            cleared = true;
        },
        getObjectViewAsync: () => new Promise(() => undefined),
    } as unknown as ioBroker.Adapter;
    const pending = platformContext(adapter, new AbortController().signal).objects('state', 'fixture.0');

    assert.ok(expire);
    expire();
    await assert.rejects(pending, /Database timeout/);
    assert.equal(cleared, true);
});

void test('all fourteen stored formats detect removal and recreation through the platform APIs', async () => {
    const { context, setTargets } = scanContextForFixture();
    const hardFindings = (report: Report): string[] =>
        [
            ...new Set(
                report.findings
                    .filter(finding => ['missing', 'invalid', 'type-conflict'].includes(finding.outcome))
                    .map(finding => `${finding.sourceId}:${finding.targetId}`),
            ),
        ].sort();

    setTargets(true);
    const baseline = await scan(context(), builtInSources);
    assert.deepEqual(hardFindings(baseline), []);
    assert.equal(baseline.sources.length, builtInSources.length);
    assert.ok(
        baseline.sources.every(
            source => (source.checked > 0 || source.coverage === 'not-installed') && source.coverage !== 'error',
        ),
    );
    assert.equal(baseline.sources.find(source => source.sourceId === 'text2command')?.coverage, 'complete');
    assert.deepEqual(
        baseline.findings
            .filter(finding => finding.sourceId === 'yahka')
            .map(({ outcome, kind, targetId, location }) => ({ outcome, kind, targetId, device: location.label })),
        [{ outcome: 'unresolved', kind: 'yahka-device-unbound', targetId: '', device: 'Not configured' }],
    );
    assert.ok(baseline.findings.some(finding => finding.sourceId === 'vis-2' && finding.outcome === 'dynamic'));
    assert.ok(
        baseline.findings.some(
            finding =>
                finding.sourceId === 'alexa2' &&
                finding.outcome === 'unresolved' &&
                finding.targetId.endsWith('.CLOUD_ONLY'),
        ),
    );

    setTargets(false);
    const missing = await scan(context(), builtInSources, baseline);
    const expected = fixture.targets.map(target => `${target.sourceId}:${target.id}`).sort();
    assert.deepEqual(hardFindings(missing), expected);
    assert.ok(
        missing.findings
            .filter(finding => finding.outcome === 'missing')
            .every(finding => finding.location.objectId || finding.location.file),
    );

    setTargets(true);
    const recovered = await scan(context(), builtInSources, missing);
    assert.deepEqual(hardFindings(recovered), []);
});
