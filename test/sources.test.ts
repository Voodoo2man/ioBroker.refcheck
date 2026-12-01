import assert from 'node:assert/strict';
import test from 'node:test';
import type { Extraction, ScanContext, Source } from '../src/model';
import { scan } from '../src/scan';
import {
    aliasSource,
    alexa2Source,
    builtInSources,
    echartsSource,
    iotSource,
    javascriptSource,
    matterSource,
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
                return (options.instances ?? []).map(id =>
                    fixtureObject(
                        {
                            _id: `system.adapter.${id}`,
                            common: options.disabledInstances?.includes(id) ? { enabled: false } : {},
                            native: {},
                        },
                        'instance',
                    ),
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
async function collect(source: Source, ctx: ScanContext): Promise<Extraction[]> {
    const out = [];
    for await (const extraction of source.collect(ctx)) {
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

void test('registers all nine stable builtin source ids', () => {
    assert.deepEqual(
        builtInSources.map(source => source.id),
        ['javascript', 'vis-2', 'text2command', 'matter', 'iot', 'yahka', 'alexa2', 'echarts', 'alias'],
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

void test('JavaScript skips oversized UTF-8 scripts before parsing and reports sanitized partial coverage', async () => {
    const source = `getState('demo.0.skipped');\n//${'é'.repeat(1024 * 1024)}`;
    assert.ok(source.length < 2 * 1024 * 1024);
    assert.ok(Buffer.byteLength(source, 'utf8') > 2 * 1024 * 1024);
    const script = javascriptScript('script.js.large', 'javascript.0', source);
    const ctx = context({ instances: ['javascript.0'], objects: [script] });
    const [extraction] = await collect(javascriptSource, ctx);

    assert.equal(extraction.coverage, 'partial');
    assert.deepEqual(extraction.candidates, []);
    assert.deepEqual(
        extraction.diagnostics.map(item => item.code),
        ['script-byte-limit'],
    );

    const report = await scan(ctx, [javascriptSource]);
    assert.equal(report.coverage, 'partial');
    assert.equal(report.sources[0].coverage, 'partial');
    assert.deepEqual(report.sources[0].diagnostics, [{ code: 'script-byte-limit' }]);
    assert.deepEqual(report.findings, []);
});

void test('JavaScript applies an aggregate source budget across instances and retains earlier candidates', async () => {
    const padding = 'x'.repeat(2000 * 1024);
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
    assert.deepEqual(
        second.diagnostics.map(item => item.code),
        ['script-byte-limit'],
    );

    const report = await scan(ctx, [javascriptSource]);
    assert.equal(report.coverage, 'partial');
    assert.deepEqual(
        report.sources.map(source => source.coverage),
        ['complete', 'partial'],
    );
    assert.deepEqual(report.sources[1].diagnostics, [{ code: 'script-byte-limit' }]);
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
