import assert from 'node:assert/strict';
import test from 'node:test';
import type { Extraction, ScanContext, Source, SourceCollectionOptions } from '../src/model';
import { scan } from '../src/scan';
import {
    aliasSource,
    alexa2Source,
    auraSource,
    builtInSources,
    echartsSource,
    eventlistSource,
    iqontrolSource,
    iotSource,
    javascriptSource,
    matterSource,
    schedulerSource,
    scenesSource,
    text2commandSource,
    vis2Source,
    yahkaSource,
} from '../src/sources';
import scripts from './fixtures/javascript/scripts.json';
import views from './fixtures/vis-2/vis-views.json';
import commands from './fixtures/text2command/rules.json';
import matter from './fixtures/matter/devices.json';
import iot from './fixtures/iot/instance.json';
import yahka from './fixtures/yahka/config.json';
import alexa from './fixtures/alexa2/multiroom.json';
import charts from './fixtures/echarts/presets.json';
import aliases from './fixtures/alias/aliases.json';
import scenario from './fixtures/shared/scenario.json';

function fixtureObject(value: unknown, type?: string): ioBroker.Object {
    const object = value as Record<string, any>;
    return { ...object, type: object.type ?? type ?? 'state' } as ioBroker.Object;
}
function context(
    options: {
        objects?: ioBroker.Object[];
        objectMap?: Record<string, ioBroker.Object>;
        states?: Record<string, unknown>;
        project?: unknown;
        instances?: string[];
        instanceObjects?: ioBroker.Object[];
        disabledInstances?: string[];
    } = {},
): ScanContext {
    const objects = options.objects ?? [];
    const objectMap = options.objectMap ?? {};
    const states = options.states ?? {};
    return {
        signal: new AbortController().signal,
        timeout: () => () => undefined,
        objects: async (type, prefix) => {
            if (type === 'instance') {
                return (
                    options.instanceObjects ??
                    (options.instances ?? []).map(id =>
                        fixtureObject(
                            {
                                _id: `system.adapter.${id}`,
                                common: options.disabledInstances?.includes(id) ? { enabled: false } : {},
                                native: {},
                            },
                            'instance',
                        ),
                    )
                );
            }
            return objects.filter(o => o._id.startsWith(prefix) && (type === 'object' || o.type === type));
        },
        allObjects: async () => ({ objects, complete: true }),
        object: async id => objectMap[id] ?? null,
        state: async id =>
            Object.hasOwn(states, id)
                ? ({ val: states[id], ack: true, ts: 1, lc: 1, from: 'test' } as ioBroker.State)
                : null,
        directory: async (namespace, path) => {
            assert.equal(namespace, 'vis-2.0');
            return path === 'project'
                ? [{ name: 'vis-views.json', directory: false }]
                : [{ name: 'project', directory: true }];
        },
        file: async (namespace, path, limit) => {
            assert.equal(namespace, 'vis-2.0');
            assert.equal(path, 'project/vis-views.json');
            assert.ok(limit <= 8 * 1024 * 1024);
            return JSON.stringify(options.project ?? views);
        },
    };
}
async function collect(source: Source, ctx: ScanContext, options?: SourceCollectionOptions): Promise<Extraction[]> {
    const out = [];
    for await (const extraction of source.collect(ctx, options)) {
        out.push(extraction);
    }
    return out;
}
function javascriptScript(id: string, instanceId: string, source: string): ioBroker.Object {
    return fixtureObject(
        { _id: id, common: { source, engine: `system.adapter.${instanceId}`, enabled: true }, native: {} },
        'script',
    );
}
function vis2Chart(data: Record<string, unknown>): unknown {
    return { main: { widgets: { chart: { tpl: 'tplEchartsChart', data } } } };
}

void test('registers all fourteen stable builtin source ids', () => {
    assert.deepEqual(
        builtInSources.map(source => source.id),
        [
            'javascript',
            'vis-2',
            'text2command',
            'matter',
            'iot',
            'yahka',
            'alexa2',
            'echarts',
            'alias',
            'scenes',
            'scheduler',
            'eventlist',
            'iqontrol',
            'aura',
        ],
    );
});

void test('JavaScript parses literal API references, preserves inactive scripts and resolves only API-specific relative IDs', async () => {
    const script = fixtureObject(scripts[0], 'script');
    const extractions = await collect(javascriptSource, context({ instances: ['javascript.2'], objects: [script] }));
    const refs = extractions[0].candidates;
    assert.equal(
        refs.some(ref => ref.targetId === 'hm-rpc.0.a.STATE'),
        true,
    );
    assert.equal(
        refs.some(ref => ref.targetId === 'javascript.2.internal'),
        true,
    );
    assert.equal(
        refs.some(ref => ref.targetId === 'foo.bar'),
        true,
    );
    assert.ok(refs.some(ref => ref.targetId === 'javascript.2.local'));
    assert.equal(
        refs.some(ref => ref.targetId.includes('must.not.match')),
        false,
    );
    assert.ok(refs.every(ref => ref.inactive === true));
});

void test('JavaScript resolves sandbox fallback IDs in upstream lookup order without changing foreign or async calls', async () => {
    const script = javascriptScript(
        'script.js.lookup',
        'javascript.0',
        `
        getState('local.path'); getState('both.path'); getState('local.path', callback);
        getStateAsync('local.path'); setState('local.path', 1); setState('both.path', 1);
        existsState('local.path'); getForeignState('local.path'); getObject('local.path');
    `,
    );
    const objectMap = Object.fromEntries(
        ['local.path', 'both.path', 'javascript.0.local.path', 'javascript.0.both.path']
            .filter(id => id !== 'local.path')
            .map(id => [id, fixtureObject({ _id: id, common: {}, native: {} })]),
    );
    const [extraction] = await collect(
        javascriptSource,
        context({
            instances: ['javascript.0'],
            objects: [script],
            objectMap,
            states: { 'javascript.0.local.path': 1, 'both.path': 1, 'javascript.0.both.path': 1 },
        }),
    );
    assert.deepEqual(
        extraction.candidates.map(item => item.targetId),
        [
            'javascript.0.local.path',
            'both.path',
            'local.path',
            'local.path',
            'javascript.0.local.path',
            'both.path',
            'local.path',
            'local.path',
            'local.path',
        ],
    );
});

void test('JavaScript resolves getState without a callback but keeps callback and shadowed undefined lookups exact', async () => {
    const script = javascriptScript(
        'script.js.optional-callback',
        'javascript.0',
        `
            getState('local.path', undefined);
            getState('local.path', (undefined));
            getState('local.path', null);
            getState('local.path', void 0);
            getState('local.path', (error, state) => {});
            function lookup(undefined) { getState('local.path', undefined); }
        `,
    );
    const [extraction] = await collect(
        javascriptSource,
        context({
            instances: ['javascript.0'],
            objects: [script],
            states: { 'javascript.0.local.path': 1 },
        }),
    );
    assert.deepEqual(
        extraction.candidates.map(item => item.targetId),
        [
            'javascript.0.local.path',
            'javascript.0.local.path',
            'javascript.0.local.path',
            'javascript.0.local.path',
            'local.path',
            'local.path',
        ],
    );
});

void test('JavaScript resolves local fallback targets for disabled instances', async () => {
    const script = javascriptScript('script.js.disabled', 'javascript.0', "getState('room.temperature');");
    const [extraction] = await collect(
        javascriptSource,
        context({
            instances: ['javascript.0'],
            disabledInstances: ['javascript.0'],
            objects: [script],
            states: { 'javascript.0.room.temperature': 1 },
        }),
    );
    assert.equal(extraction.candidates[0].targetId, 'javascript.0.room.temperature');
    assert.equal(extraction.candidates[0].inactive, true);
});

void test('JavaScript reads both getHistory options signatures and does not suppress conditional creation', async () => {
    const script = javascriptScript(
        'script.js.history',
        'javascript.0',
        `
        getHistory({ id: 'sensor.0.one' }, callback);
        getHistory('history.0', { id: 'sensor.0.two' }, callback);
        getHistoryAsync('history.0', { id: 'sensor.0.three' });
        getHistory('history.0', options, callback);
        if (false) createState('local.path');
        function neverCalled() { createState('other.path'); }
        getStateAsync('javascript.0.local.path');
        getStateAsync('javascript.0.other.path');
    `,
    );
    const [extraction] = await collect(javascriptSource, context({ instances: ['javascript.0'], objects: [script] }));
    assert.deepEqual(
        extraction.candidates.map(item => item.targetId),
        ['sensor.0.one', 'sensor.0.two', 'sensor.0.three', 'javascript.0.local.path', 'javascript.0.other.path'],
    );
    assert.equal(extraction.usageUncertain, true);
});

void test('normal scan reports partial JavaScript coverage for dynamic history options', async () => {
    for (const call of [
        "getHistory('history.0', options, callback);",
        'getHistory({ id: dynamicId }, callback);',
        'getHistory(options, callback);',
    ]) {
        const script = javascriptScript('script.js.history-dynamic', 'javascript.0', call);
        const report = await scan(context({ instances: ['javascript.0'], objects: [script] }), [javascriptSource]);
        assert.equal(report.coverage, 'partial');
        assert.equal(report.sources[0].coverage, 'partial');
        assert.ok(report.sources[0].diagnostics.some(item => item.code === 'javascript-history-dynamic'));
    }
});

void test('JavaScript only suppresses immediately sequenced awaited creation and reports unsafe creation', async () => {
    const script = javascriptScript(
        'script.js.creation',
        'javascript.0',
        `
        await createStateAsync('safe.path');
        getStateAsync('javascript.0.safe.path');
        createStateAsync('unawaited');
        getStateAsync('javascript.0.unawaited');
        if (condition) await createStateAsync('conditional');
        getStateAsync('javascript.0.conditional');
        await createStateAsync('notAdjacent');
        maybeDelete();
        getStateAsync('javascript.0.notAdjacent');
        function neverCalled() { createState('nested'); }
        getStateAsync('javascript.0.nested');
    `,
    );
    const ctx = context({ instances: ['javascript.0'], objects: [script] });
    const [extraction] = await collect(javascriptSource, ctx);
    assert.deepEqual(
        extraction.candidates.map(item => item.targetId),
        ['javascript.0.unawaited', 'javascript.0.conditional', 'javascript.0.notAdjacent', 'javascript.0.nested'],
    );
    assert.ok(extraction.diagnostics.some(item => item.code === 'javascript-create-state-uncertain'));
    const [usage] = await collect(javascriptSource, ctx, {
        targetUsage: true,
        targetUsageIds: ['javascript.0.safe.path'],
    });
    assert.ok(usage.candidates.some(item => item.targetId === 'javascript.0.safe.path'));
});

void test('JavaScript keeps existing type conflicts and deferred calls after awaited creation', async () => {
    const script = javascriptScript(
        'script.js.creation-edge',
        'javascript.0',
        `
        await createStateAsync('wrong');
        getStateAsync('javascript.0.wrong');
        await createStateAsync('later');
        register(() => getStateAsync('javascript.0.later'));
    `,
    );
    const wrong = fixtureObject({ _id: 'javascript.0.wrong', type: 'channel', common: {}, native: {} });
    const [extraction] = await collect(
        javascriptSource,
        context({
            instances: ['javascript.0'],
            objects: [script],
            objectMap: { 'javascript.0.wrong': wrong },
        }),
    );
    assert.deepEqual(
        extraction.candidates.map(item => item.targetId),
        ['javascript.0.wrong', 'javascript.0.later'],
    );
});

void test('JavaScript fallback lookup budget marks unchecked targets uncertain', async () => {
    const script = javascriptScript(
        'script.js.lookup-limit',
        'javascript.0',
        Array.from({ length: 25001 }, (_, i) => `setState('x${i}.value', 1);`).join('\n'),
    );
    const [extraction] = await collect(javascriptSource, context({ instances: ['javascript.0'], objects: [script] }));
    assert.equal(extraction.coverage, 'partial');
    assert.equal(extraction.usageUncertain, true);
    assert.ok(extraction.diagnostics.some(item => item.code === 'javascript-lookup-limit'));
    assert.ok(extraction.candidates.some(item => item.uncertain));
});

void test('JavaScript resolves awaited creation before synchronous fallback without hiding global targets', async () => {
    const script = javascriptScript(
        'script.js.creation-fallback',
        'javascript.0',
        `
        await createStateAsync('x');
        getState('javascript.0.x');
        await createStateAsync('room.value');
        setState('room.value', 1);
        await createStateAsync('global');
        getState('global');
    `,
    );
    const [extraction] = await collect(
        javascriptSource,
        context({
            instances: ['javascript.0'],
            objects: [script],
            states: { global: 1 },
        }),
    );
    assert.deepEqual(
        extraction.candidates.map(item => item.targetId),
        ['global'],
    );
});

void test('JavaScript identity context ignores trivia but changes with tokens', async () => {
    const extract = async (source: string, options?: SourceCollectionOptions): Promise<Extraction> => {
        const script = javascriptScript('script.js.identity', 'javascript.0', source);
        return (
            await collect(javascriptSource, context({ instances: ['javascript.0'], objects: [script] }), options)
        )[0];
    };
    const original = await extract("getStateAsync('demo.0.value');");
    const trivia = await extract("// comment\n getStateAsync ( 'demo.0.value' ) ; /* test */");
    const changed = await extract("getStateAsync('demo.0.other');");
    assert.match(original.candidates[0].identityContext ?? '', /^[a-f0-9]{64}$/);
    assert.equal(original.candidates[0].identityContext, trivia.candidates[0].identityContext);
    assert.notEqual(original.candidates[0].identityContext, changed.candidates[0].identityContext);
    for (const [first, second] of [
        [
            "getStateAsync('demo.0.value'); const x = `hi ${value} a`;",
            "getStateAsync('demo.0.value'); const x = `hi ${value}  a`;",
        ],
        ["getStateAsync('demo.0.value'); const x = /a b/;", "getStateAsync('demo.0.value'); const x = /a  b/;"],
    ]) {
        assert.notEqual(
            (await extract(first)).candidates[0].identityContext,
            (await extract(second)).candidates[0].identityContext,
        );
    }
    const usage = await extract("getStateAsync('demo.0.value');", { targetUsage: true });
    assert.equal(usage.candidates[0].identityContext, undefined);
});

void test('JavaScript on-demand searches resolve local fallback once and expose failed or dynamic lookups', async () => {
    const script = javascriptScript('script.js.usage', 'javascript.0', "getState('room.temp'); getState(dynamicId);");
    const ctx = context({ instances: ['javascript.0'], objects: [script], states: { 'javascript.0.room.temp': 1 } });
    for (const options of [
        { targetUsage: true, targetUsageIds: ['javascript.0.room.temp'] },
        { referenceSearch: true, referenceSearchTargetId: 'javascript.0.room.temp' },
        { referenceSearch: true, referenceSearchTargetId: 'room.temp' },
    ]) {
        const [extraction] = await collect(javascriptSource, ctx, options);
        assert.equal(extraction.candidates.filter(item => item.targetId === 'javascript.0.room.temp').length, 1);
        assert.equal(extraction.candidates.filter(item => item.kind === 'javascript-text-literal').length, 0);
        assert.equal(extraction.usageUncertain, true);
    }
    ctx.state = async () => {
        throw new Error('unavailable');
    };
    const [failed] = await collect(javascriptSource, ctx, {
        targetUsage: true,
        targetUsageIds: ['javascript.0.room.temp'],
    });
    assert.equal(failed.coverage, 'partial');
    assert.equal(failed.usageUncertain, true);
    assert.ok(failed.candidates[0].uncertain);
    assert.ok(failed.diagnostics.some(item => item.code === 'javascript-lookup-failed'));
});

void test('JavaScript fallback lookups run with bounded concurrency', async () => {
    const script = javascriptScript(
        'script.js.concurrent',
        'javascript.0',
        Array.from({ length: 70 }, (_, i) => `setState('x${i}.value', 1);`).join('\n'),
    );
    const ctx = context({ instances: ['javascript.0'], objects: [script] });
    let active = 0;
    let maximum = 0;
    ctx.object = async () => {
        maximum = Math.max(maximum, ++active);
        await new Promise(resolve => setTimeout(resolve, 1));
        active--;
        return null;
    };
    const [extraction] = await collect(javascriptSource, ctx);
    assert.equal(extraction.candidates.length, 70);
    assert.ok(maximum > 1 && maximum <= 32);
});

void test('marks JavaScript references inactive when their adapter instance is disabled', async () => {
    const [extraction] = await collect(
        javascriptSource,
        context({
            instances: ['javascript.0'],
            disabledInstances: ['javascript.0'],
            objects: [javascriptScript('script.js.enabled', 'javascript.0', "getState('hm-rpc.0.state');")],
        }),
    );
    assert.equal(extraction.candidates.length, 1);
    assert.equal(extraction.candidates[0].inactive, true);
});

void test('JavaScript reports partial coverage when bounded script enumeration exceeds 100,000 rows', async () => {
    const script = javascriptScript('script.js.unrelated', 'javascript.1', '');
    const scripts = Array<ioBroker.Object>(100_000).fill(script);
    const ctx = context({ instances: ['javascript.0', 'javascript.2'] });
    ctx.objectsBounded = async (type, prefix, limit) => {
        assert.equal(type, 'script');
        assert.equal(prefix, 'script.js.');
        assert.equal(limit, 100_000);
        return { objects: scripts, complete: false };
    };

    const extractions = await collect(javascriptSource, ctx);

    assert.equal(extractions.length, 2);
    for (const extraction of extractions) {
        assert.equal(extraction.coverage, 'partial');
        assert.ok(extraction.diagnostics.some(item => item.code === 'script-list-limit'));
    }
});

void test('JavaScript extracts supported foreign State and Object APIs without adding the instance prefix', async () => {
    const references = [
        { call: "getForeignState('alias.0.live');", target: 'alias.0.live', expected: 'state', usage: 'read' },
        { call: "getForeignStateAsync('remoteState');", target: 'remoteState', expected: 'state', usage: 'read' },
        {
            call: "setForeignState('remote.0.setState', 1);",
            target: 'remote.0.setState',
            expected: 'state',
            usage: 'write',
        },
        {
            call: "setForeignStateAsync('remote.0.setStateAsync', 1);",
            target: 'remote.0.setStateAsync',
            expected: 'state',
            usage: 'write',
        },
        {
            call: "setForeignStateChanged('remote.0.setStateChanged', 1);",
            target: 'remote.0.setStateChanged',
            expected: 'state',
            usage: 'write',
        },
        {
            call: "setForeignStateChangedAsync('remote.0.setStateChangedAsync', 1);",
            target: 'remote.0.setStateChangedAsync',
            expected: 'state',
            usage: 'write',
        },
        {
            call: "delForeignState('remote.0.delState');",
            target: 'remote.0.delState',
            expected: 'state',
            usage: 'write',
        },
        {
            call: "delForeignStateAsync('remote.0.delStateAsync');",
            target: 'remote.0.delStateAsync',
            expected: 'state',
            usage: 'write',
        },
        {
            call: "getForeignStates('remote.0.getStates');",
            target: 'remote.0.getStates',
            expected: 'state',
            usage: 'read',
        },
        {
            call: "getForeignStatesAsync('remote.0.getStatesAsync');",
            target: 'remote.0.getStatesAsync',
            expected: 'state',
            usage: 'read',
        },
        {
            call: "subscribeForeignStates('remote.0.subscribeStates');",
            target: 'remote.0.subscribeStates',
            expected: 'state',
            usage: 'trigger',
        },
        {
            call: "subscribeForeignStatesAsync('remote.0.subscribeStatesAsync');",
            target: 'remote.0.subscribeStatesAsync',
            expected: 'state',
            usage: 'trigger',
        },
        {
            call: "unsubscribeForeignStates('remote.0.unsubscribeStates');",
            target: 'remote.0.unsubscribeStates',
            expected: 'state',
            usage: 'trigger',
        },
        {
            call: "unsubscribeForeignStatesAsync('remote.0.unsubscribeStatesAsync');",
            target: 'remote.0.unsubscribeStatesAsync',
            expected: 'state',
            usage: 'trigger',
        },
        {
            call: "getForeignObject('remote.0.getObject');",
            target: 'remote.0.getObject',
            expected: 'object',
            usage: 'read',
        },
        {
            call: "getForeignObjectAsync('remote.0.getObjectAsync');",
            target: 'remote.0.getObjectAsync',
            expected: 'object',
            usage: 'read',
        },
        {
            call: "getForeignObjects('remote.0.getObjects');",
            target: 'remote.0.getObjects',
            expected: 'object',
            usage: 'read',
        },
        {
            call: "getForeignObjectsAsync('remote.0.getObjectsAsync');",
            target: 'remote.0.getObjectsAsync',
            expected: 'object',
            usage: 'read',
        },
        {
            call: "foreignObjectExists('remote.0.objectExists');",
            target: 'remote.0.objectExists',
            expected: 'object',
            usage: 'read',
        },
        {
            call: "setForeignObject('remote.0.setObject', {});",
            target: 'remote.0.setObject',
            expected: 'object',
            usage: 'write',
        },
        {
            call: "setForeignObjectAsync('remote.0.setObjectAsync', {});",
            target: 'remote.0.setObjectAsync',
            expected: 'object',
            usage: 'write',
        },
        {
            call: "delForeignObject('remote.0.delObject');",
            target: 'remote.0.delObject',
            expected: 'object',
            usage: 'write',
        },
        {
            call: "delForeignObjectAsync('remote.0.delObjectAsync');",
            target: 'remote.0.delObjectAsync',
            expected: 'object',
            usage: 'write',
        },
        {
            call: "subscribeForeignObjects('remote.0.subscribeObjects');",
            target: 'remote.0.subscribeObjects',
            expected: 'object',
            usage: 'trigger',
        },
        {
            call: "subscribeForeignObjectsAsync('remote.0.subscribeObjectsAsync');",
            target: 'remote.0.subscribeObjectsAsync',
            expected: 'object',
            usage: 'trigger',
        },
        {
            call: "unsubscribeForeignObjects('remote.0.unsubscribeObjects');",
            target: 'remote.0.unsubscribeObjects',
            expected: 'object',
            usage: 'trigger',
        },
        {
            call: "unsubscribeForeignObjectsAsync('remote.0.unsubscribeObjectsAsync');",
            target: 'remote.0.unsubscribeObjectsAsync',
            expected: 'object',
            usage: 'trigger',
        },
    ];
    const script = javascriptScript(
        'script.js.foreign-apis',
        'javascript.2',
        [...references.map(reference => reference.call), "getState('local');"].join('\n'),
    );
    const ctx = context({ instances: ['javascript.2'], objects: [script] });
    const [extraction] = await collect(javascriptSource, ctx);

    assert.deepEqual(
        extraction.candidates.map(candidate => [candidate.targetId, candidate.expected[0], candidate.usage]),
        [
            ...references.map(({ target, expected, usage }) => [target, expected, usage]),
            ['javascript.2.local', 'state', 'read'],
        ],
    );
    const report = await scan(ctx, [javascriptSource]);
    assert.equal(report.coverage, 'complete');
    assert.ok(report.findings.some(finding => finding.targetId === 'alias.0.live'));
    assert.ok(report.findings.some(finding => finding.targetId === 'remoteState'));
    assert.ok(report.findings.some(finding => finding.targetId === 'javascript.2.local'));
});

void test('JavaScript lists custom IDs once per occurrence across scripts and preserves source locations', async () => {
    const scripts = [
        javascriptScript(
            'script.js.first',
            'javascript.0',
            ['// first script', "getState('alias.0.shared');", "const copy = 'alias.0.shared';"].join('\n'),
        ),
        javascriptScript(
            'script.js.second',
            'javascript.0',
            ['// second script', "getState('alias.0.shared');", "const copy = 'alias.0.shared';"].join('\n'),
        ),
    ];
    const extractions: Extraction[] = [];
    for await (const extraction of javascriptSource.collect(
        context({ instances: ['javascript.0'], objects: scripts }),
        { targetUsage: true },
    )) {
        extractions.push(extraction);
    }

    assert.equal(extractions.length, 1);
    assert.deepEqual(
        extractions[0].candidates.map(candidate => [
            candidate.kind,
            candidate.location.objectId,
            candidate.location.line,
            candidate.location.column,
        ]),
        [
            ['getState', 'script.js.first', 2, 10],
            ['javascript-listed-id', 'script.js.first', 3, 15],
            ['getState', 'script.js.second', 2, 10],
            ['javascript-listed-id', 'script.js.second', 3, 15],
        ],
    );
});

void test('global reference search marks text-only 0_userdata IDs uncertain', async () => {
    const script = javascriptScript('script.js.notes', 'javascript.0', 'const note = "0_userdata.0.room.temp";');
    const extractions: Extraction[] = [];
    for await (const extraction of javascriptSource.collect(
        context({ instances: ['javascript.0'], objects: [script] }),
        { referenceSearch: true },
    )) {
        extractions.push(extraction);
    }

    const match = extractions
        .flatMap(extraction => extraction.candidates)
        .find(candidate => candidate.targetId === '0_userdata.0.room.temp');
    assert.equal(match?.kind, 'javascript-text-literal');
    assert.equal(match?.uncertain, true);
});

void test('JavaScript marks wildcard foreign API targets usage-uncertain without affecting normal findings', async () => {
    const script = javascriptScript(
        'script.js.foreign-patterns',
        'javascript.0',
        ["getForeignStates('alias.0.*');", "getForeignObjects('0_userdata.0.*');"].join('\n'),
    );
    const ctx = context({ instances: ['javascript.0'], objects: [script] });
    const [extraction] = await collect(javascriptSource, ctx);

    assert.equal(extraction.usageUncertain, true);
    assert.deepEqual(extraction.candidates, []);
    const report = await scan(ctx, [javascriptSource]);
    assert.deepEqual(report.findings, []);
    assert.equal(report.coverage, 'complete');
});

void test('JavaScript reports the UTF-8 size and per-script limit for oversized scripts', async () => {
    const source = `getState('demo.0.skipped');\n//${'é'.repeat(1024 * 1024)}`;
    const sourceBytes = Buffer.byteLength(source, 'utf8');
    const perScriptMaximum = 2 * 1024 * 1024;
    assert.ok(source.length < perScriptMaximum);
    assert.ok(sourceBytes > perScriptMaximum);
    const script = javascriptScript('script.js.large', 'javascript.0', source);
    const ctx = context({ instances: ['javascript.0'], objects: [script] });
    const [extraction] = await collect(javascriptSource, ctx);
    const expectedDiagnostic = {
        code: 'script-byte-limit',
        location: {
            objectId: 'script.js.large',
            label: `Script size ${sourceBytes} bytes exceeds per-script maximum ${perScriptMaximum} bytes`,
        },
    };

    assert.equal(extraction.coverage, 'partial');
    assert.deepEqual(extraction.candidates, []);
    assert.deepEqual(extraction.diagnostics, [expectedDiagnostic]);

    const report = await scan(ctx, [javascriptSource]);
    assert.equal(report.coverage, 'partial');
    assert.equal(report.sources[0].coverage, 'partial');
    assert.deepEqual(report.sources[0].diagnostics, [expectedDiagnostic]);
    assert.deepEqual(report.findings, []);
});

void test('JavaScript accepts scripts at the per-script byte limit and rejects the first byte over', async () => {
    const perScriptMaximum = 2 * 1024 * 1024;
    const prefix = "getState('demo.0.edge');\n";
    for (const size of [perScriptMaximum - 1, perScriptMaximum, perScriptMaximum + 1]) {
        const source = `${prefix}${' '.repeat(size - Buffer.byteLength(prefix, 'utf8'))}`;
        assert.equal(Buffer.byteLength(source, 'utf8'), size);
        const script = javascriptScript(`script.js.${size}`, 'javascript.0', source);
        const [extraction] = await collect(
            javascriptSource,
            context({ instances: ['javascript.0'], objects: [script] }),
        );

        if (size <= perScriptMaximum) {
            assert.equal(extraction.coverage, 'complete');
            assert.deepEqual(extraction.diagnostics, []);
            assert.deepEqual(
                extraction.candidates.map(candidate => candidate.targetId),
                ['demo.0.edge'],
            );
        } else {
            assert.equal(extraction.coverage, 'partial');
            assert.deepEqual(extraction.candidates, []);
            assert.equal(extraction.diagnostics[0].code, 'script-byte-limit');
            assert.equal(extraction.diagnostics[0].location?.objectId, `script.js.${size}`);
        }
    }
});

void test('JavaScript accepts the exact aggregate byte budget and reports the exhausted remainder', async () => {
    const aggregateMaximum = 8 * 1024 * 1024;
    const scriptLimit = 2 * 1024 * 1024;
    const collectWithSizes = async (sizes: number[]): Promise<Extraction> => {
        const scripts = sizes.map((size, index) =>
            javascriptScript(`script.js.budget${index}`, 'javascript.0', ' '.repeat(size)),
        );
        const [extraction] = await collect(
            javascriptSource,
            context({ instances: ['javascript.0'], objects: scripts }),
        );
        return extraction;
    };

    const below = await collectWithSizes([scriptLimit, scriptLimit, scriptLimit, scriptLimit - 1]);
    assert.equal(below.coverage, 'complete');
    assert.deepEqual(below.diagnostics, []);

    const exact = await collectWithSizes([scriptLimit, scriptLimit, scriptLimit, scriptLimit]);
    assert.equal(exact.coverage, 'complete');
    assert.deepEqual(exact.diagnostics, []);

    const over = await collectWithSizes([scriptLimit, scriptLimit, scriptLimit, scriptLimit, 1]);
    assert.equal(over.coverage, 'partial');
    assert.deepEqual(over.diagnostics, [
        {
            code: 'script-byte-limit',
            location: {
                objectId: 'script.js.budget4',
                label: `Script size 1 byte exceeds remaining aggregate budget of 0 bytes (${aggregateMaximum} bytes total)`,
            },
        },
    ]);
});

void test('JavaScript accepts modern JavaScript and TypeScript syntax without reducing coverage', async () => {
    const scripts = [
        fixtureObject(
            {
                _id: 'script.js.modern',
                common: {
                    source: "const value = globalThis?.optional ?? 'fallback'; getState('demo.0.javascript');",
                    engine: 'system.adapter.javascript.0',
                    engineType: 'Javascript/js',
                    enabled: true,
                },
                native: {},
            },
            'script',
        ),
        fixtureObject(
            {
                _id: 'script.js.typed',
                common: {
                    source: "type StateId = string; const id: StateId = 'demo.0.typescript'; getState('demo.0.typescript');",
                    engine: 'system.adapter.javascript.0',
                    engineType: 'TypeScript/ts',
                    enabled: true,
                },
                native: {},
            },
            'script',
        ),
    ];
    const [extraction] = await collect(javascriptSource, context({ instances: ['javascript.0'], objects: scripts }));

    assert.equal(extraction.coverage, 'complete');
    assert.deepEqual(extraction.diagnostics, []);
    assert.deepEqual(
        extraction.candidates.map(candidate => candidate.targetId),
        ['demo.0.javascript', 'demo.0.typescript'],
    );
});

void test('JavaScript reports the first syntax error location and continues parsing later scripts', async () => {
    const broken = fixtureObject(
        {
            _id: 'script.js.broken',
            common: {
                source: 'const = 1;',
                engine: 'system.adapter.javascript.0',
                engineType: 'Javascript/js',
                enabled: true,
            },
            native: {},
        },
        'script',
    );
    const valid = javascriptScript('script.js.valid', 'javascript.0', "getState('demo.0.valid');");
    const [extraction] = await collect(
        javascriptSource,
        context({ instances: ['javascript.0'], objects: [broken, valid] }),
    );

    assert.equal(extraction.coverage, 'partial');
    const expectedDiagnostic = {
        code: 'script-parse-error',
        location: {
            objectId: 'script.js.broken',
            line: 1,
            column: 7,
            label: 'JavaScript syntax parse error: Variable declaration expected.',
        },
    };
    assert.deepEqual(extraction.diagnostics, [expectedDiagnostic]);
    assert.deepEqual(
        extraction.candidates.map(candidate => candidate.targetId),
        ['demo.0.valid'],
    );

    const report = await scan(context({ instances: ['javascript.0'], objects: [broken, valid] }), [javascriptSource]);
    assert.deepEqual(report.sources[0].diagnostics, [expectedDiagnostic]);
});

void test('JavaScript applies an aggregate source budget across instances and retains earlier candidates', async () => {
    const padding = 'x'.repeat(2000 * 1024);
    const aggregateMaximum = 8 * 1024 * 1024;
    const scriptBytes = Buffer.byteLength(`getState('demo.0.kept0');\n//${padding}`, 'utf8');
    const skippedScriptBytes = Buffer.byteLength(`getState('demo.0.skipped');\n//${padding}`, 'utf8');
    const remainingBytes = aggregateMaximum - scriptBytes * 4;
    const expectedDiagnostic = {
        code: 'script-byte-limit',
        location: {
            objectId: 'script.js.second',
            label: `Script size ${skippedScriptBytes} bytes exceeds remaining aggregate budget of ${remainingBytes} bytes (${aggregateMaximum} bytes total)`,
        },
    };
    const scripts = [
        ...Array.from({ length: 4 }, (_, index) =>
            javascriptScript(
                `script.js.first${index}`,
                'javascript.0',
                `getState('demo.0.kept${index}');\n//${padding}`,
            ),
        ),
        javascriptScript('script.js.second', 'javascript.1', `getState('demo.0.skipped');\n//${padding}`),
    ];
    const ctx = context({ instances: ['javascript.0', 'javascript.1'], objects: scripts });
    const [first, second] = await collect(javascriptSource, ctx);

    assert.equal(first.coverage, 'complete');
    assert.deepEqual(
        first.candidates.map(candidate => candidate.targetId),
        ['demo.0.kept0', 'demo.0.kept1', 'demo.0.kept2', 'demo.0.kept3'],
    );
    assert.equal(second.coverage, 'partial');
    assert.deepEqual(second.candidates, []);
    assert.deepEqual(second.diagnostics, [expectedDiagnostic]);

    const report = await scan(ctx, [javascriptSource]);
    assert.equal(report.coverage, 'partial');
    assert.deepEqual(
        report.sources.map(source => source.coverage),
        ['complete', 'partial'],
    );
    assert.deepEqual(report.sources[1].diagnostics, [expectedDiagnostic]);
    assert.deepEqual(report.findings.map(finding => finding.targetId).sort(), [
        'demo.0.kept0',
        'demo.0.kept1',
        'demo.0.kept2',
        'demo.0.kept3',
    ]);
});

void test('JavaScript stops collecting beyond the source candidate cap', async () => {
    const source = `on([${Array.from({ length: 80_001 }, () => "'a.b'").join(',')}], () => {});`;
    const [extraction] = await collect(
        javascriptSource,
        context({
            instances: ['javascript.0'],
            objects: [javascriptScript('script.js.many', 'javascript.0', source)],
        }),
    );

    assert.equal(extraction.candidates.length, 80_000);
    assert.equal(extraction.coverage, 'partial');
    assert.deepEqual(
        extraction.diagnostics.map(item => item.code),
        ['candidate-limit'],
    );
});

void test('Blockly checks each target in chained literal concat subscriptions independently', async () => {
    const script = fixtureObject(
        {
            _id: 'script.js.blockly',
            common: {
                source: "on({ id: [].concat(['demo.0.present']).concat(['demo.0.missing']), change: 'ne' }, () => {});",
                engine: 'system.adapter.javascript.0',
                engineType: 'Blockly',
                enabled: true,
            },
        },
        'script',
    );
    const report = await scan(
        context({
            instances: ['javascript.0'],
            objects: [script],
            objectMap: { 'demo.0.present': fixtureObject({ _id: 'demo.0.present' }) },
        }),
        [javascriptSource],
    );

    assert.deepEqual(
        report.findings.map(finding => [finding.outcome, finding.targetId, finding.usage]),
        [['missing', 'demo.0.missing', 'trigger']],
    );
});

void test('Blockly checks literal IDs in generated concat subscriptions and ignores dynamic parts', async () => {
    const script = fixtureObject(
        {
            _id: 'script.js.blockly',
            common: {
                source: [
                    "on({ id: [].concat(['demo.0.removed']), change: 'ne' }, () => {});",
                    "on({ id: [].concat(getOtherIds(), ['demo.0.present']), change: 'ne' }, () => {});",
                ].join('\n'),
                engine: 'system.adapter.javascript.0',
                engineType: 'Blockly',
                enabled: true,
            },
        },
        'script',
    );
    const report = await scan(
        context({
            instances: ['javascript.0'],
            objects: [script],
            objectMap: { 'demo.0.present': fixtureObject({ _id: 'demo.0.present' }) },
        }),
        [javascriptSource],
    );
    const missing = report.findings.find(finding => finding.outcome === 'missing');
    assert.equal(missing?.targetId, 'demo.0.removed');
    assert.equal(missing?.location.label, 'generated Blockly code');
    assert.equal(missing?.location.line, 1);
    assert.deepEqual(
        report.findings.map(finding => finding.outcome),
        ['missing'],
    );
});

void test('Reference search matches special literal IDs in Blockly subscriptions and text', async () => {
    const targetId = 'alias.0.Lampen.3D Drucker Licht (AC).Switch';
    const script = fixtureObject(
        {
            _id: 'script.js.blockly-special-id',
            common: {
                source: [
                    `on({ id: ${JSON.stringify(targetId)}, change: 'ne' }, () => {});`,
                    `on({ id: ${JSON.stringify(`${targetId}.*`)}, change: 'ne' }, () => {});`,
                    `// ${targetId}`,
                ].join('\n'),
                engine: 'system.adapter.javascript.0',
                engineType: 'Blockly',
                enabled: true,
            },
        },
        'script',
    );
    const [extraction] = await collect(javascriptSource, context({ instances: ['javascript.0'], objects: [script] }), {
        referenceSearch: true,
        referenceSearchTargetId: targetId,
    });

    assert.equal(extraction.coverage, 'complete');
    assert.equal(extraction.usageUncertain, true);
    assert.ok(extraction.candidates.some(candidate => candidate.targetId === targetId && candidate.kind === 'on'));
    assert.equal(
        extraction.candidates.some(candidate => candidate.targetId === `${targetId}.*`),
        false,
    );
    assert.deepEqual(
        extraction.candidates
            .filter(candidate => candidate.kind === 'javascript-text-literal')
            .map(({ location }) => [location.objectId, location.line, location.column, location.label]),
        [
            ['script.js.blockly-special-id', 1, 11, 'generated Blockly code'],
            ['script.js.blockly-special-id', 3, 4, 'generated Blockly code'],
        ],
    );
});

void test('JavaScript marks concatenated target IDs usage-uncertain without changing findings', async () => {
    const script = javascriptScript('script.js.dynamic-target', 'javascript.0', "getState('alias.0.' + suffix);");
    const ctx = context({ instances: ['javascript.0'], objects: [script] });
    const [extraction] = await collect(javascriptSource, ctx);

    assert.equal(extraction.usageUncertain, true);
    assert.deepEqual(extraction.candidates, []);
    const report = await scan(ctx, [javascriptSource]);
    assert.deepEqual(report.findings, []);
    assert.equal(report.coverage, 'complete');
});

void test('JavaScript ignores variable IDs but reports omitted or empty API targets', async () => {
    const script = fixtureObject(
        {
            _id: 'script.js.targets',
            common: {
                source: [
                    'setStateDelayed(i, { val: 0, ack: false }, 0, false);',
                    "setState('', 1);",
                    'setState();',
                    "on({ id: '', change: 'ne' }, () => {});",
                    "on({ change: 'ne' }, () => {});",
                    "setState('demo.0.missing', 1);",
                ].join('\n'),
                engine: 'system.adapter.javascript.0',
                engineType: 'Blockly',
                enabled: true,
            },
        },
        'script',
    );
    const report = await scan(context({ instances: ['javascript.0'], objects: [script] }), [javascriptSource]);

    assert.deepEqual(
        report.findings
            .map(finding => [finding.outcome, finding.targetId, finding.kind] as const)
            .sort((left, right) => left[0].localeCompare(right[0]) || left[1].localeCompare(right[1])),
        [
            ['invalid', '', 'javascript-target-unconfigured'],
            ['invalid', '', 'javascript-target-unconfigured'],
            ['invalid', '', 'javascript-target-unconfigured'],
            ['missing', 'demo.0.missing', 'setState'],
        ],
    );
});

void test('vis-2 extracts direct fields and bindings but excludes quoted values', async () => {
    const [extraction] = await collect(vis2Source, context({ instances: ['vis-2.0'] }));
    assert.equal(extraction.candidates.filter(ref => ref.targetId === 'hm-rpc.0.a.STATE').length, 2);
    assert.equal(extraction.candidates.find(ref => ref.targetId === 'hm-rpc.0.a.ACK')?.usage, 'write');
    assert.equal(
        extraction.candidates.some(ref => ref.targetId === 'demo.0.Wärmepumpe Süd'),
        true,
    );
    assert.equal(extraction.coverage, 'complete');
    assert.equal(
        extraction.candidates.some(ref => ref.targetId.includes('not-an-id')),
        false,
    );
});

void test('vis-2 ECharts charts report an explicitly configured history pair once', async () => {
    const [extraction] = await collect(
        vis2Source,
        context({
            instances: ['vis-2.0'],
            project: vis2Chart({ history_oid: 'hm-rpc.0.temperature', history_instance: 'history.3' }),
        }),
    );
    const provider = extraction.candidates.filter(ref => ref.targetId === 'system.adapter.history.3');
    const historyId = extraction.candidates.filter(ref => ref.targetId === 'hm-rpc.0.temperature');
    assert.equal(provider.length, 1);
    assert.deepEqual(provider[0].expected, ['instance']);
    assert.equal(provider[0].usage, 'link');
    assert.equal(provider[0].kind, 'history-instance');
    assert.deepEqual(provider[0].location.path, ['main', 'widgets', 'chart', 'data', 'history_instance']);
    assert.equal(historyId.length, 1);
    assert.deepEqual(historyId[0].expected, ['state']);
    assert.deepEqual(historyId[0].location.path, ['main', 'widgets', 'chart', 'data', 'history_oid']);
    assert.equal(extraction.coverage, 'complete');
});

void test('vis-2 ECharts charts ignore incomplete history pairs without using the default provider', async () => {
    const [extraction] = await collect(
        vis2Source,
        context({
            instances: ['vis-2.0'],
            project: {
                main: {
                    widgets: {
                        missing: { tpl: 'tplEchartsChart', data: { history_oid: 'demo.0.missing-provider' } },
                        empty: {
                            tpl: 'tplEchartsChart',
                            data: { history_oid: 'demo.0.empty-provider', history_instance: '' },
                        },
                        instanceOnly: { tpl: 'tplEchartsChart', data: { history_instance: 'history.9' } },
                        dynamic: { tpl: 'tplEchartsChart', data: { history_oid: '{demo.0.dynamic-history}' } },
                    },
                },
            },
            objectMap: {
                'system.config': fixtureObject(
                    { _id: 'system.config', common: { defaultHistory: 'history.0' } },
                    'config',
                ),
            },
        }),
    );
    assert.deepEqual(extraction.candidates, []);
    assert.deepEqual(extraction.diagnostics, []);
    assert.equal(extraction.coverage, 'complete');
});

void test('vis-2 ECharts preset mode suppresses configured history candidates', async () => {
    const [extraction] = await collect(
        vis2Source,
        context({
            instances: ['vis-2.0'],
            project: {
                main: {
                    widgets: {
                        chart: {
                            tpl: 'tplEchartsChart',
                            data: {
                                echart_oid: 'temperature',
                                history_oid: 'hm-rpc.0.temperature',
                                history_instance: 'history.bad',
                            },
                        },
                        dynamicChart: {
                            tpl: 'tplEchartsChart',
                            data: {
                                echart_oid: 'humidity',
                                history_oid: '{demo.0.preset-dynamic}',
                                history_instance: 'history.0',
                            },
                        },
                    },
                },
            },
        }),
    );
    assert.deepEqual(extraction.candidates.map(ref => ref.targetId).sort(), [
        'echarts.0.humidity',
        'echarts.0.temperature',
    ]);
    assert.deepEqual(extraction.diagnostics, []);
    assert.equal(extraction.coverage, 'complete');
});

void test('vis-2 reports malformed explicit providers only for an active history pair', async () => {
    const [extraction] = await collect(
        vis2Source,
        context({
            instances: ['vis-2.0'],
            project: {
                main: {
                    widgets: {
                        active: {
                            tpl: 'tplEchartsChart',
                            data: { history_oid: 'demo.0.history', history_instance: 'history.bad' },
                        },
                        inactive: { tpl: 'tplEchartsChart', data: { history_instance: 'history.also-bad' } },
                    },
                },
            },
        }),
    );
    assert.equal(extraction.coverage, 'partial');
    assert.ok(extraction.candidates.some(ref => ref.targetId === 'demo.0.history'));
    assert.deepEqual(extraction.diagnostics, [
        {
            code: 'unresolved-history-provider',
            location: {
                file: 'project/vis-views.json',
                project: 'project',
                view: 'main',
                widget: 'active',
                path: ['main', 'widgets', 'active', 'data', 'history_instance'],
            },
        },
    ]);
    assert.doesNotMatch(JSON.stringify(extraction.diagnostics), /history\.bad/u);
});

void test('text2command checks only declared ID argument positions and flags unknown templates', async () => {
    const cfg = fixtureObject(
        { ...commands, _id: 'system.adapter.text2command.0', type: 'instance', native: commands },
        'instance',
    );
    const [extraction] = await collect(
        text2commandSource,
        context({ instances: ['text2command.0'], objectMap: { 'system.adapter.text2command.0': cfg } }),
    );
    assert.deepEqual(
        extraction.candidates.map(ref => ref.targetId),
        ['alias.0.temp', 'alias.0.humidity', 'alias.0.output', '0_userdata.0.processor'],
    );
    assert.equal(extraction.coverage, 'partial');
});

void test('Text2Command labels only rule references with their saved names, not trigger phrases', async () => {
    const cfg = fixtureObject(
        {
            _id: 'system.adapter.text2command.0',
            native: {
                rules: [
                    {
                        template: 'userQuery',
                        name: 'Living room temperature',
                        words: 'How warm is the living room?',
                        args: ['alias.0.temperature'],
                    },
                    { template: 'whatIsYourName', name: 'General answer' },
                    { template: 'sendText', words: 'Send a message', args: ['alias.0.output'] },
                    { template: 'sendText', name: '   ', args: ['alias.0.fallback'] },
                ],
                sayitInstance: 'sayit.0.tts.text',
            },
        },
        'instance',
    );
    const [extraction] = await collect(
        text2commandSource,
        context({ instances: ['text2command.0'], objectMap: { 'system.adapter.text2command.0': cfg } }),
    );

    assert.deepEqual(
        extraction.candidates.map(({ targetId, location }) => [targetId, location.label]),
        [
            ['alias.0.temperature', 'Living room temperature'],
            ['alias.0.output', undefined],
            ['alias.0.fallback', undefined],
            ['sayit.0.tts.text', undefined],
        ],
    );
    assert.equal(extraction.candidates.at(-1)?.kind, 'speech-output');
    assert.deepEqual(extraction.candidates.at(-1)?.location.path, ['native', 'sayitInstance']);
});

void test('Matter reads direct and bridge mappings while retaining disabled flags', async () => {
    const [extraction] = await collect(
        matterSource,
        context({ instances: ['matter.0'], objects: matter.map(o => fixtureObject(o, 'channel')) }),
    );
    assert.equal(extraction.candidates.find(ref => ref.targetId === 'hm-rpc.0.a.STATE')?.inactive, true);
    assert.equal(
        extraction.candidates.some(ref => ref.targetId === 'hm-rpc.0.a.LEVEL'),
        true,
    );
    assert.equal(
        extraction.candidates.some(ref => ref.targetId === 'hm-rpc.0.b.STATE' && ref.inactive),
        true,
    );
});

void test('IoT enum findings point to the exact Unicode enum member', async () => {
    const instance = fixtureObject({ ...iot, native: { amazonAlexaV3: true } }, 'instance');
    const enumObject = fixtureObject(
        { _id: 'enum.rooms.küche', common: { members: ['device.0.missing'] }, native: {} },
        'enum',
    );
    const [extraction] = await collect(
        iotSource,
        context({ instances: ['iot.0'], objectMap: { 'system.adapter.iot.0': instance }, objects: [enumObject] }),
    );
    assert.deepEqual(extraction.candidates[0], {
        sourceId: 'iot',
        instanceId: 'iot.0',
        targetId: 'device.0.missing',
        expected: ['state', 'channel', 'device'],
        usage: 'link',
        kind: 'enum-member',
        location: { objectId: 'enum.rooms.küche', path: ['common', 'members', 0] },
    });
});

void test('iot validates configured local service and instance references, not labels', async () => {
    const [extraction] = await collect(
        iotSource,
        context({ instances: ['iot.0'], objectMap: { 'system.adapter.iot.0': fixtureObject(iot, 'instance') } }),
    );
    assert.deepEqual(
        extraction.candidates.map(ref => ref.targetId),
        [
            'text2command.2.text',
            'system.adapter.nightscout.1',
            'system.adapter.web.3',
            'system.credentials.cloud.primary',
        ],
    );
});

void test('Yahka uses only recognized function parameter formats', async () => {
    const [extraction] = await collect(
        yahkaSource,
        context({ instances: ['yahka.0'], objectMap: { 'system.adapter.yahka.0': fixtureObject(yahka, 'instance') } }),
    );
    assert.equal(extraction.candidates[0].targetId, 'hm-rpc.0.a.STATE');
    assert.deepEqual(extraction.candidates[0].location.path, [
        'native',
        'bridge',
        'devices',
        0,
        'services',
        0,
        'characteristics',
        0,
        'inOutParameters',
    ]);
});

void test('Yahka missing-function diagnostics include safe device, service, characteristic, and path context', async () => {
    const config = fixtureObject(
        {
            _id: 'system.adapter.yahka.1',
            native: {
                bridge: {
                    devices: [
                        {
                            name: 'Büro Drucker',
                            enabled: true,
                            pin: 'private-pin',
                            services: [
                                {
                                    type: 'Switch',
                                    characteristics: [
                                        {
                                            name: 'Active',
                                            enabled: true,
                                            inOutParameters: 'private-parameters',
                                        },
                                    ],
                                },
                            ],
                        },
                    ],
                },
            },
        },
        'instance',
    );
    const ctx = context({
        instances: ['yahka.1'],
        objectMap: { 'system.adapter.yahka.1': config },
    });
    const [extraction] = await collect(yahkaSource, ctx);
    const path = ['native', 'bridge', 'devices', 0, 'services', 0, 'characteristics', 0, 'inOutFunction'];
    const label = 'Büro Drucker / Switch / Active';
    assert.equal(extraction.coverage, 'partial');
    assert.deepEqual(extraction.diagnostics, [
        {
            code: 'missing-yahka-function',
            location: { objectId: 'system.adapter.yahka.1', path, label },
        },
    ]);
    assert.doesNotMatch(JSON.stringify(extraction.diagnostics), /private-pin|private-parameters/);

    const report = await scan(ctx, [yahkaSource]);
    assert.deepEqual(report.sources[0].diagnostics, [{ code: 'missing-yahka-function', location: { path, label } }]);
    assert.doesNotMatch(JSON.stringify(report.sources), /private-pin|private-parameters/);
});

void test('Alexa2 emits uncertain hints unless a matching serialNumber state proves a local mapping', async () => {
    const stateObjects = alexa.filter((o: any) => o._id.includes('.Info.')).map(o => fixtureObject(o, 'state'));
    const states = Object.fromEntries(alexa.filter((o: any) => o.val !== undefined).map((o: any) => [o._id, o.val]));
    const [extraction] = await collect(
        alexa2Source,
        context({ instances: ['alexa2.0'], objects: stateObjects, states }),
    );
    const orphan = extraction.candidates.find(ref => ref.targetId.endsWith('.orphan-app-device'));
    assert.equal(
        orphan?.uncertain,
        false,
        'the matching local serialNumber state proves this missing projection is actionable',
    );
    assert.equal(
        extraction.candidates.some(ref => ref.targetId.endsWith('.room-member') && ref.uncertain),
        true,
        'an unproven device mapping remains a hint',
    );
});

void test('Alexa2 keeps mappings uncertain when the active-status state cannot be read', async () => {
    const stateObjects = alexa.filter((o: any) => o._id.includes('.Info.')).map(o => fixtureObject(o, 'state'));
    const states = Object.fromEntries(alexa.filter((o: any) => o.val !== undefined).map((o: any) => [o._id, o.val]));
    const base = context({ instances: ['alexa2.0'], objects: stateObjects, states });
    const [extraction] = await collect(alexa2Source, {
        ...base,
        state: async id => {
            if (id.endsWith('.isMultiroomDevice')) {
                throw new Error('state unavailable');
            }
            return base.state(id);
        },
    });
    assert.equal(extraction.coverage, 'partial');
    assert.equal(extraction.candidates.find(ref => ref.targetId.endsWith('.orphan-app-device'))?.uncertain, true);
});

void test('ECharts checks lines and only explicit or selected history providers', async () => {
    const [extraction] = await collect(
        echartsSource,
        context({ instances: ['echarts.0'], objects: charts.map(o => fixtureObject(o, 'chart')) }),
    );
    assert.equal(
        extraction.candidates.some(ref => ref.targetId === 'alias.0.temp'),
        true,
    );
    assert.equal(
        extraction.candidates.some(ref => ref.targetId === 'system.adapter.history.9'),
        false,
        'current-value chart does not need history',
    );
    assert.equal(
        extraction.candidates.some(ref => ref.targetId === 'system.adapter.history.0'),
        true,
    );
});

void test('ECharts accepts optional empty lines and presets without any line configuration', async () => {
    const objects = [
        fixtureObject({ _id: 'echarts.0.emptyLine', native: { data: { l: [{ id: '' }] } } }, 'chart'),
        fixtureObject({ _id: 'echarts.0.blankLegacyLine', native: { data: { lines: [{ id: '  ' }] } } }, 'chart'),
        fixtureObject({ _id: 'echarts.0.noLines', native: { data: {} } }, 'chart'),
        fixtureObject({ _id: 'echarts.0.emptyLegacyIds', native: { data: { _ids: '' } } }, 'chart'),
    ];
    const [extraction] = await collect(echartsSource, context({ instances: ['echarts.0'], objects }));

    assert.equal(extraction.coverage, 'complete');
    assert.deepEqual(extraction.diagnostics, []);
    assert.deepEqual(extraction.candidates, []);
});

void test('ECharts identifies malformed line entries by preset and line index', async () => {
    const objects = [
        fixtureObject({ _id: 'echarts.0.broken', native: { data: { l: [null, { unit: '°C' }] } } }, 'chart'),
    ];
    const ctx = context({ instances: ['echarts.0'], objects });
    const [extraction] = await collect(echartsSource, ctx);

    assert.equal(extraction.coverage, 'partial');
    assert.deepEqual(
        extraction.diagnostics.map(({ code, location }) => ({ code, location })),
        [
            {
                code: 'invalid-chart-line',
                location: {
                    objectId: 'echarts.0.broken',
                    path: ['native', 'data', 'l', 0, 'id'],
                    label: 'Line 1: expected a string data-point ID',
                },
            },
            {
                code: 'invalid-chart-line',
                location: {
                    objectId: 'echarts.0.broken',
                    path: ['native', 'data', 'l', 1, 'id'],
                    label: 'Line 2: expected a string data-point ID',
                },
            },
        ],
    );

    const report = await scan(ctx, [echartsSource]);
    assert.deepEqual(
        report.sources[0].diagnostics,
        extraction.diagnostics.map(({ code, location }) => ({
            code,
            location: {
                objectId: location?.objectId,
                path: location?.path,
                label: location?.label,
            },
        })),
    );
});

void test('aliases expose read/write targets and mark prohibited alias chains', async () => {
    const all = aliases.map(o => fixtureObject(o, 'state'));
    all.push(fixtureObject({ _id: 'alias.0.cycle', common: { alias: { id: 'alias.9.other' } } }, 'state'));
    const [extraction] = await collect(aliasSource, context({ objects: all }));
    assert.equal(extraction.candidates.find(ref => ref.usage === 'read')?.targetId, 'hm-rpc.0.input');
    assert.equal(extraction.candidates.find(ref => ref.usage === 'write')?.targetId, 'hm-rpc.0.output');
    assert.equal(extraction.candidates.find(ref => ref.targetId === 'alias.9.other')?.invalid, true);
});

void test('aliases without a target or with an empty direction are configuration findings', async () => {
    const objects = [
        fixtureObject({ _id: 'alias.0.noTarget', common: {} }),
        fixtureObject({ _id: 'alias.0.emptyTarget', common: { alias: { id: '' } } }),
        fixtureObject({
            _id: 'alias.0.oneDirection',
            common: { alias: { id: { read: 'demo.0.present', write: '' } } },
        }),
        fixtureObject({ _id: 'alias.0.configured', common: { alias: { id: 'demo.0.present' } } }),
    ];
    const report = await scan(
        context({
            objects,
            objectMap: { 'demo.0.present': fixtureObject({ _id: 'demo.0.present' }) },
        }),
        [aliasSource],
    );
    assert.deepEqual(report.findings.map(finding => finding.location.objectId).sort(), [
        'alias.0.emptyTarget',
        'alias.0.noTarget',
        'alias.0.oneDirection',
    ]);
    assert.ok(
        report.findings.every(
            finding =>
                finding.outcome === 'invalid' &&
                finding.kind === 'alias-target-unconfigured' &&
                finding.targetId === '',
        ),
    );
    assert.deepEqual(report.findings.find(finding => finding.usage === 'write')?.location.path, [
        'common',
        'alias',
        'id',
        'write',
    ]);
});

void test('marks built-in adapter references inactive when their instance is disabled', async () => {
    const [extraction] = await collect(
        text2commandSource,
        context({
            instances: ['text2command.0'],
            disabledInstances: ['text2command.0'],
            objectMap: {
                'system.adapter.text2command.0': fixtureObject(
                    {
                        _id: 'system.adapter.text2command.0',
                        common: { enabled: false },
                        native: { processorId: '0_userdata.0.processor' },
                    },
                    'instance',
                ),
            },
        }),
    );
    assert.equal(extraction.candidates.length, 1);
    assert.equal(extraction.candidates[0].inactive, true);
});

void test('marks references from disabled alias objects inactive', async () => {
    const [extraction] = await collect(
        aliasSource,
        context({
            objects: [fixtureObject({ ...aliases[0], common: { ...aliases[0].common, enabled: false } }, 'state')],
        }),
    );
    assert.equal(extraction.candidates.length, 1);
    assert.equal(extraction.candidates[0].inactive, true);
});

void test('scenes checks active member, trigger and exact placeholder references without treating values as IDs', async () => {
    const [extraction] = await collect(
        scenesSource,
        context({
            instances: ['scenes.0'],
            objects: [
                fixtureObject(
                    {
                        _id: 'scene.0.lights',
                        common: { engine: 'system.adapter.scenes.0', enabled: true, name: 'Lights' },
                        native: {
                            members: [
                                {
                                    id: 'demo.0.switch',
                                    setIfTrue: '{{demo.0.level}}',
                                    condition: 'on',
                                    value: 'not-an-id',
                                },
                                { id: 'demo.0.disabled', disabled: true },
                                { id: 'demo.0.enum-member', enums: ['enum.rooms.living'] },
                            ],
                            onTrue: { trigger: { id: 'demo.0.trigger' } },
                            onFalse: { trigger: { id: 'demo.0.disabled-trigger', enabled: false } },
                        },
                    },
                    'state',
                ),
                fixtureObject(
                    {
                        _id: 'scene.0.disabled-trigger',
                        common: { engine: 'system.adapter.scenes.0', enabled: true },
                        native: { onFalse: { enabled: false, trigger: { id: 'demo.0.disabled-group-trigger' } } },
                    },
                    'state',
                ),
            ],
        }),
    );
    assert.deepEqual(extraction.candidates.map(({ targetId, usage }) => `${targetId}:${usage}`).sort(), [
        'demo.0.enum-member:read',
        'demo.0.enum-member:write',
        'demo.0.level:read',
        'demo.0.switch:read',
        'demo.0.switch:write',
        'demo.0.trigger:trigger',
    ]);
    assert.equal(extraction.coverage, 'partial', 'dynamic enum expansion is reported as partial');
    assert.equal(
        extraction.candidates.every(candidate => candidate.location.label === 'Lights'),
        true,
    );
});

void test('scheduler checks state references but ignores generated states, profile IDs and schedule values', async () => {
    const [extraction] = await collect(
        schedulerSource,
        context({
            instances: ['scheduler.2'],
            objectMap: {
                'system.adapter.scheduler.2': fixtureObject(
                    {
                        _id: 'system.adapter.scheduler.2',
                        native: {
                            holidayId: 'calendar.0.holiday',
                            profiles: [
                                { id: 'profile-internal', type: 'folder' },
                                {
                                    id: 'profile-internal-2',
                                    title: 'Heating',
                                    type: 'profile',
                                    data: {
                                        members: ['heating.0.target'],
                                        state: 'heating.0.enabled',
                                        activeState: 'heating.0._active',
                                        values: [
                                            { label: 'Comfort', value: '21' },
                                            { label: 'Eco', id: 'heating.0.eco' },
                                        ],
                                        intervals: [6, 7, 8],
                                    },
                                },
                            ],
                        },
                    },
                    'instance',
                ),
            },
        }),
    );
    assert.deepEqual(extraction.candidates.map(({ targetId, usage }) => `${targetId}:${usage}`).sort(), [
        'calendar.0.holiday:read',
        'heating.0.eco:read',
        'heating.0.enabled:read',
        'heating.0.target:write',
    ]);
    assert.equal(
        extraction.candidates.every(
            candidate => candidate.location.label === 'Heating' || candidate.kind === 'scheduler-holiday',
        ),
        true,
    );
});

void test('eventlist detects missing datapoints retained in its event history', async () => {
    const activeState = fixtureObject(
        {
            _id: 'demo.0.active',
            common: { custom: { 'eventlist.0': { enabled: true, event: 'changed' } } },
        },
        'state',
    );
    const ctx = context({
        instances: ['eventlist.0'],
        objects: [
            activeState,
            fixtureObject(
                { _id: 'demo.0.disabled', common: { custom: { 'eventlist.0': { enabled: false } } } },
                'state',
            ),
            fixtureObject({ _id: 'eventlist.0.eventListRaw', common: {}, native: { id: 'demo.0.ignored' } }, 'state'),
        ],
        states: {
            'eventlist.0.eventListRaw': JSON.stringify([
                { ts: 3, id: 'demo.0.deleted', event: 'Deleted datapoint event' },
                { ts: 2, id: 'demo.0.active', event: 'Active datapoint event' },
                { ts: 1, id: 'demo.0.deleted', event: 'Older deleted datapoint event' },
            ]),
        },
        objectMap: { 'demo.0.active': activeState },
    });
    const [extraction] = await collect(eventlistSource, ctx);

    assert.deepEqual(extraction.candidates.map(candidate => `${candidate.targetId}:${candidate.kind}`).sort(), [
        'demo.0.active:eventlist-history-state',
        'demo.0.active:eventlist-observed-state',
        'demo.0.active:eventlist-state-change',
        'demo.0.deleted:eventlist-history-state',
    ]);
    assert.equal(extraction.coverage, 'complete');

    const report = await scan(ctx, [eventlistSource]);
    assert.deepEqual(
        report.findings.map(({ targetId, kind, outcome }) => [targetId, kind, outcome]),
        [['demo.0.deleted', 'eventlist-history-state', 'missing']],
    );
});

void test('iQontrol checks explicit calculations and custom target fields but reports selector and consumer gaps', async () => {
    const [extraction] = await collect(
        iqontrolSource,
        context({
            instanceObjects: [
                fixtureObject(
                    {
                        _id: 'system.adapter.iqontrol.1',
                        common: {},
                        native: {
                            lists: [
                                {
                                    active: true,
                                    selectors: [{ type: 'enum', value: 'enum.rooms' }],
                                    calculations: [
                                        { calculationSteps: [{ id: 'sensor.0.input', value: 'not-an-id' }] },
                                    ],
                                },
                                { active: false, calculations: [{ calculationSteps: [{ id: 'sensor.0.inactive' }] }] },
                            ],
                        },
                    },
                    'instance',
                ),
            ],
            objects: [
                fixtureObject(
                    {
                        _id: 'device.0.switch',
                        common: {
                            name: 'Switch',
                            custom: {
                                'iqontrol.1': {
                                    targetValueId: 'device.0.command',
                                    targetValues: [
                                        { key: 'on', targetValue: 'true', targetDatapointId: 'device.0.target' },
                                    ],
                                },
                            },
                        },
                    },
                    'state',
                ),
            ],
        }),
    );
    assert.deepEqual(extraction.candidates.map(({ targetId, usage }) => `${targetId}:${usage}`).sort(), [
        'device.0.command:write',
        'device.0.target:write',
        'sensor.0.input:read',
    ]);
    assert.equal(extraction.coverage, 'partial');
    assert.ok(extraction.diagnostics.some(item => item.code === 'dynamic-iqontrol-selectors'));
    assert.ok(extraction.diagnostics.some(item => item.code === 'unverified-iqontrol-target-consumer'));
    assert.ok(
        extraction.candidates
            .filter(candidate => candidate.targetId.startsWith('device.0.'))
            .every(candidate => candidate.uncertain),
    );
});

void test('iQontrol reports missing view and exact selector targets in the reference scan', async () => {
    const viewTarget = 'sensor.0.deleted-manual-widget';
    const arrayTarget = 'sensor.0.deleted-array-widget';
    const selectorTarget = 'sensor.0.deleted-list-target';
    const existingObject = fixtureObject({ _id: 'Sensor.0.Present', common: {} }, 'state');
    const ctx = context({
        instanceObjects: [
            fixtureObject(
                {
                    _id: 'system.adapter.iqontrol.2',
                    common: {},
                    native: {
                        views: [
                            {
                                commonName: 'Home',
                                devices: [
                                    {
                                        commonName: 'Manual device',
                                        states: [
                                            { state: 'STATE', commonRole: 'linkedState', value: viewTarget },
                                            {
                                                state: 'URL',
                                                commonRole: 'const',
                                                value: 'https://example.invalid/widget',
                                            },
                                            {
                                                state: 'INFO_A',
                                                commonRole: 'array',
                                                value: JSON.stringify([{ name: 'Temperature', value: arrayTarget }]),
                                            },
                                            {
                                                state: 'INFO_B',
                                                commonRole: 'linkedStateArray',
                                                value: JSON.stringify([
                                                    { name: 'Humidity', value: 'sensor.0.deleted-legacy-array-widget' },
                                                ]),
                                            },
                                        ],
                                    },
                                ],
                            },
                        ],
                        widgetsDatapoints: [{ id: 'sensor.0.widget-id-is-not-a-target' }],
                        lists: [
                            {
                                active: true,
                                name: 'Selected data points',
                                selectors: [
                                    {
                                        type: 'id',
                                        modifier: 'add',
                                        operator: 'eq',
                                        value: `${selectorTarget}, sensor.0.present`,
                                    },
                                ],
                            },
                        ],
                    },
                },
                'instance',
            ),
        ],
        objects: [existingObject],
        objectMap: { [existingObject._id]: existingObject },
    });

    const report = await scan(ctx, [iqontrolSource]);

    assert.deepEqual(
        report.findings.map(({ targetId, kind, outcome }) => [targetId, kind, outcome]).sort(),
        [
            [arrayTarget, 'iqontrol-view-state', 'missing'],
            ['sensor.0.deleted-legacy-array-widget', 'iqontrol-view-state', 'missing'],
            [selectorTarget, 'iqontrol-id-selector', 'missing'],
            [viewTarget, 'iqontrol-view-state', 'missing'],
        ].sort(),
    );
    const viewFinding = report.findings.find(finding => finding.targetId === viewTarget);
    assert.deepEqual(viewFinding?.location.path, ['native', 'views', 0, 'devices', 0, 'states', 0, 'value']);
});

void test('Aura scans persisted dashboards, group and popup widgets plus explicit conditions', async () => {
    const states = {
        'aura.0.config.dashboard': JSON.stringify({
            state: {
                layouts: [
                    {
                        id: 'layout-internal',
                        name: 'Home',
                        sections: [
                            {
                                name: 'Main',
                                condition: {
                                    clauses: [
                                        { datapoint: 'sensor.0.visible', operator: '==', value: 'true' },
                                        {
                                            datapoint: 'sensor.0.compare',
                                            operator: '==',
                                            value: 'sensor.0.expected',
                                            valueType: 'datapoint',
                                        },
                                    ],
                                },
                                tabs: [
                                    {
                                        id: 'tab-internal',
                                        name: 'Overview',
                                        widgets: [
                                            {
                                                id: 'widget-internal',
                                                type: 'switch',
                                                title: 'Pump',
                                                datapoint: 'sensor.0.pump?soc',
                                                options: { targetDp: 'sensor.0.command', note: 'not.an.object.id' },
                                            },
                                            {
                                                id: 'group-host',
                                                type: 'group',
                                                title: 'Group',
                                                datapoint: '',
                                                options: { defId: 'group-1' },
                                            },
                                        ],
                                    },
                                ],
                            },
                        ],
                    },
                ],
            },
            version: 0,
        }),
        'aura.0.config.group-defs': JSON.stringify({
            state: {
                defs: {
                    'group-1': [{ id: 'child-id', type: 'value', title: 'Child', datapoint: 'sensor.0.group-child' }],
                },
            },
            version: 0,
        }),
        'aura.0.config.popup-config': JSON.stringify({
            state: {
                views: [
                    {
                        id: 'popup-internal',
                        name: 'Details',
                        widgets: [
                            { id: 'popup-widget', type: 'chart', title: 'Popup chart', datapoint: 'sensor.0.popup' },
                        ],
                    },
                ],
            },
            version: 0,
        }),
    };
    const [extraction] = await collect(auraSource, context({ instances: ['aura.0'], states }));

    assert.deepEqual(
        [...new Set(extraction.candidates.map(candidate => candidate.targetId))].sort(),
        [
            'sensor.0.command',
            'sensor.0.compare',
            'sensor.0.expected',
            'sensor.0.group-child',
            'sensor.0.pump',
            'sensor.0.popup',
            'sensor.0.visible',
        ].sort(),
    );
    assert.equal(extraction.candidates.filter(candidate => candidate.targetId === 'sensor.0.pump').length, 2);
    assert.equal(extraction.coverage, 'partial', 'Aura PIN-vault contents cannot be inspected by the object scan');
    assert.ok(extraction.candidates.some(candidate => candidate.location.objectId === 'aura.0.config.group-defs'));
    assert.ok(
        extraction.candidates.every(
            candidate =>
                !candidate.targetId.includes('layout-internal') && !candidate.targetId.includes('widget-internal'),
        ),
    );
});

void test('deleted then recreated JavaScript/vis shared targets produce two distinct uses', async () => {
    const script = fixtureObject(scenario.script, 'script');
    const scriptCtx = context({ instances: ['javascript.0'], objects: [script] });
    const js = (await collect(javascriptSource, scriptCtx))[0];
    const viewCtx = context({ instances: ['vis-2.0'], project: scenario.views });
    const vis = (await collect(vis2Source, viewCtx))[0];
    const uses = [...js.candidates, ...vis.candidates].filter(ref => ref.targetId === 'shared.state');
    assert.equal(uses.length, 2);
    assert.notDeepEqual(uses[0].location, uses[1].location);
    const ctx = context({ instances: ['javascript.0', 'vis-2.0'], objects: [script], project: scenario.views });
    const sources = [javascriptSource, vis2Source];
    const missing = await scan(ctx, sources);
    assert.equal(missing.findings.length, 2);
    const partial = await scan(
        {
            ...ctx,
            objects: (type, prefix) =>
                prefix === 'system.adapter.vis-2.'
                    ? Promise.reject(new Error('Could not list vis-2 instances'))
                    : ctx.objects(type, prefix),
        },
        sources,
        missing,
    );
    assert.equal(partial.coverage, 'partial');
    assert.equal(partial.findings.find(finding => finding.sourceId === 'vis-2')?.stale, true);
    assert.equal(partial.findings.find(finding => finding.sourceId === 'javascript')?.stale, undefined);
    const recreated = await scan(
        {
            ...ctx,
            object: id => Promise.resolve(id === 'shared.state' ? fixtureObject({ _id: id }, 'state') : null),
        },
        sources,
        partial,
    );
    assert.equal(recreated.findings.length, 0);
});

void test('target usage finds manually created IDs in script text and flags unsupported IDs', async () => {
    const script = javascriptScript(
        'script.js.manual',
        'javascript.0',
        '// javascript.0.manual\nconst x = "javascript.0.manual";',
    );
    const [result] = await collect(javascriptSource, context({ instances: ['javascript.0'], objects: [script] }), {
        targetUsage: true,
        targetUsageIds: ['javascript.0.manual', 'javascript.0.with space'],
    });
    assert.deepEqual(
        result.candidates.map(item => item.targetId),
        ['javascript.0.manual', 'javascript.0.manual'],
    );
    assert.equal(result.coverage, 'partial');
    assert.ok(result.diagnostics.some(item => item.code === 'unsupported-target-id'));
});

void test('script inclusion can override an excluded JavaScript instance without changing other scans', async () => {
    const scripts = [
        javascriptScript('script.js.global.shared', 'javascript.0', "getState('missing.global');"),
        javascriptScript('script.js.folder.skip', 'javascript.0', "getState('missing.skip');"),
        javascriptScript('script.js.folder2.keep', 'javascript.0', "getState('missing.keep');"),
        javascriptScript('script.js.other.keep', 'javascript.1', "getState('missing.other');"),
    ];
    const ctx = context({ instances: ['javascript.0', 'javascript.1'], objects: scripts });
    const unrestricted = await scan(ctx, [javascriptSource]);
    const scoped = await scan(ctx, [javascriptSource], unrestricted, undefined, {
        scope: {
            excludedInstances: ['javascript.1'],
            excludedScripts: { 'javascript.0': ['script.js.folder'] },
            includedScripts: { 'javascript.1': ['script.js.other.keep'] },
        },
    });
    assert.deepEqual(scoped.findings.map(f => f.targetId).sort(), ['missing.global', 'missing.keep', 'missing.other']);
    assert.equal(scoped.coverage, 'partial');
    assert.ok(
        scoped.sources.some(
            source =>
                source.instanceId === 'javascript.1' &&
                source.coverage === 'partial' &&
                source.diagnostics.some(d => d.code === 'scripts-excluded'),
        ),
    );
    assert.ok(
        scoped.sources.some(
            source =>
                source.instanceId === 'javascript.0' && source.diagnostics.some(d => d.code === 'scripts-excluded'),
        ),
    );
    const unrestrictedAgain = await scan(ctx, [javascriptSource]);
    assert.ok(unrestrictedAgain.findings.some(f => f.targetId === 'missing.skip'));
    assert.ok(unrestrictedAgain.findings.some(f => f.targetId === 'missing.other'));
});

void test('excluding a JavaScript instance without script inclusions still skips it', async () => {
    const scripts = [
        javascriptScript('script.js.keep', 'javascript.0', "getState('missing.keep');"),
        javascriptScript('script.js.skip', 'javascript.1', "getState('missing.skip');"),
    ];
    const ctx = context({ instances: ['javascript.0', 'javascript.1'], objects: scripts });
    const report = await scan(ctx, [javascriptSource], undefined, undefined, {
        scope: { excludedInstances: ['javascript.1'], excludedScripts: {} },
    });

    assert.deepEqual(
        report.findings.map(f => f.targetId),
        ['missing.keep'],
    );
    assert.ok(report.sources.some(source => source.instanceId === 'javascript.1' && source.coverage === 'skipped'));
});

void test('included JavaScript child overrides its excluded ancestor and instance but not siblings', async () => {
    const scripts = [
        javascriptScript('script.js.global', 'javascript.0', "getState('missing.ancestor');"),
        javascriptScript('script.js.global.shared', 'javascript.0', "getState('missing.shared');"),
        javascriptScript('script.js.global.shared.deep', 'javascript.0', "getState('missing.deep');"),
        javascriptScript('script.js.global.sibling', 'javascript.0', "getState('missing.sibling');"),
    ];
    const ctx = context({ instances: ['javascript.0', 'javascript.1'], objects: scripts });
    const report = await scan(ctx, [javascriptSource], undefined, undefined, {
        scope: {
            excludedInstances: ['javascript.1'],
            excludedScripts: {
                'javascript.0': ['script.js.global'],
                'javascript.1': ['script.js.global'],
            },
            includedScripts: {
                'javascript.0': ['script.js.global.shared'],
                'javascript.1': ['script.js.global.shared'],
            },
        },
    });
    assert.deepEqual(report.findings.map(f => `${f.instanceId}:${f.targetId}`).sort(), [
        'javascript.0:missing.deep',
        'javascript.0:missing.shared',
        'javascript.1:missing.deep',
        'javascript.1:missing.shared',
    ]);
    assert.ok(
        report.sources.some(
            source =>
                source.instanceId === 'javascript.1' &&
                source.coverage === 'partial' &&
                source.diagnostics.some(d => d.code === 'scripts-excluded'),
        ),
    );
});

void test('an included script in an excluded instance can still resolve its previous findings', async () => {
    const instanceId = 'javascript.1';
    const shared = javascriptScript('script.js.global.shared', instanceId, "getState('missing.shared');");
    const sibling = javascriptScript('script.js.global.sibling', instanceId, "getState('missing.sibling');");
    const ctx = context({ instances: [instanceId], objects: [shared, sibling] });
    const previous = await scan(ctx, [javascriptSource]);
    const scope = {
        excludedInstances: [instanceId],
        excludedScripts: {},
        includedScripts: { [instanceId]: ['script.js.global.shared'] },
    };
    const report = await scan(
        context({
            instances: [instanceId],
            objects: [javascriptScript('script.js.global.shared', instanceId, 'const noReference = true;'), sibling],
        }),
        [javascriptSource],
        previous,
        undefined,
        { scope },
    );

    assert.deepEqual(report.findings, []);
});

void test('JavaScript exclusions apply per instance to shared scripts and skip parsing excluded scripts', async () => {
    const scripts = [
        javascriptScript('script.js.global.shared', 'javascript.0', "getState('missing.shared');"),
        javascriptScript('script.js.bad', 'javascript.0', 'this is not valid !!!'),
    ];
    const ctx = context({ instances: ['javascript.0', 'javascript.1'], objects: scripts });
    const report = await scan(ctx, [javascriptSource], undefined, undefined, {
        scope: {
            excludedInstances: [],
            excludedScripts: { 'javascript.0': ['script.js.global.shared', 'script.js.bad'] },
        },
    });
    assert.deepEqual(
        report.findings.map(f => f.instanceId),
        ['javascript.1'],
    );
    assert.equal(report.findings[0].targetId, 'missing.shared');
    assert.ok(!report.sources.some(source => source.diagnostics.some(d => d.code === 'script-parse-error')));
});

void test('excluding the alias namespace skips the alias source and reports limited coverage', async () => {
    const ctx = context({ objects: [fixtureObject(aliases[0])] });
    const report = await scan(ctx, [aliasSource], undefined, undefined, {
        scope: { excludedInstances: ['alias.0'], excludedScripts: {} },
    });
    assert.equal(report.coverage, 'skipped');
    assert.equal(report.sources[0].diagnostics[0].code, 'instance-excluded');
    assert.equal(report.findings.length, 0);
});

void test('intentional script exclusions do not make successfully checked scripts stale', async () => {
    const instanceId = 'javascript.0';
    const ignored = javascriptScript('script.js.excluded.one', instanceId, "getState('missing.excluded');");
    const before = javascriptScript('script.js.checked.one', instanceId, "getState('missing.removed');");
    const scope = { excludedInstances: [], excludedScripts: { [instanceId]: ['script.js.excluded'] } };
    const previous = await scan(context({ instances: [instanceId], objects: [ignored, before] }), [javascriptSource]);
    const after = javascriptScript('script.js.checked.one', instanceId, 'const noReference = true;');
    const report = await scan(
        context({ instances: [instanceId], objects: [ignored, after] }),
        [javascriptSource],
        previous,
        undefined,
        { scope },
    );
    assert.equal(report.coverage, 'partial');
    assert.ok(report.sources[0].diagnostics.some(d => d.code === 'scripts-excluded'));
    assert.deepEqual(report.findings, []);

    const broken = javascriptScript('script.js.checked.broken', instanceId, 'this is not valid !!!');
    const incomplete = await scan(
        context({ instances: [instanceId], objects: [ignored, after, broken] }),
        [javascriptSource],
        previous,
        undefined,
        { scope },
    );
    assert.equal(incomplete.coverage, 'partial');
    assert.ok(incomplete.sources[0].diagnostics.some(d => d.code === 'script-parse-error'));
    assert.deepEqual(
        incomplete.findings.map(f => [f.targetId, f.stale]),
        [['missing.removed', true]],
    );
});
