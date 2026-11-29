import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import type { Candidate, ScanContext, Source } from '../src/model';
import { profileSource, type Profile } from '../src/profiles';
import { aliasSource } from '../src/sources/alias';
import { RequestError, ScanService } from '../src/service';
import { Storage } from '../src/storage';

const context = (signal: AbortSignal): ScanContext => ({
    signal,
    async objects(type, prefix) {
        if (type === 'instance' && prefix === 'system.adapter.samplelamp.') {
            return [
                {
                    _id: `${prefix}0`,
                    type: 'instance',
                    common: { enabled: true },
                    native: { primaryState: 'samplelamp.0.missing' },
                },
            ] as unknown as ioBroker.Object[];
        }
        return [];
    },
    async object(id) {
        if (id === 'system.adapter.samplelamp.0') {
            return {
                _id: id,
                type: 'instance',
                common: { enabled: true },
                native: { primaryState: 'samplelamp.0.missing' },
            } as unknown as ioBroker.Object;
        }
        return null;
    },
    async state() {
        return null;
    },
    async directory() {
        return [];
    },
    async file() {
        throw new Error('Unexpected file access');
    },
});

const request = (service: ScanService, action: string, data: object = {}): Promise<unknown> =>
    service.request({ version: 1, action, ...data });

async function complete(service: ScanService): Promise<void> {
    for (let attempts = 0; attempts < 200 && service.state === 'running'; attempts++) {
        await wait(5);
    }
    assert.notEqual(service.state, 'running');
}

const profile: Profile = {
    id: 'sample-lamp-links',
    version: 1,
    adapter: 'samplelamp',
    collection: { type: 'instance-config' },
    rules: [{ id: 'primary-state', path: ['primaryState'], format: 'id', expected: ['state'], usage: 'read' }],
};

void test('persists imported profiles and ignore decisions; restarting and rescanning needs no code changes', async t => {
    const directory = await mkdtemp(join(tmpdir(), 'refcheck-service-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const store = new Storage(directory);
    const builtIn: Source = {
        id: 'alias',
        async *collect() {
            yield { instanceId: 'alias.0', coverage: 'complete', candidates: [], diagnostics: [] };
        },
    };
    const service = new ScanService(store, [builtIn], context, async () => undefined);
    await assert.rejects(request(service, 'importProfile', { profile: { ...profile, id: 'alias' } }), RequestError);
    await request(service, 'importProfile', { profile });
    await request(service, 'setProfile', { id: profile.id, enabled: true });
    const initial = service.start();
    assert.deepEqual(service.start(), { ...initial, alreadyRunning: true });
    await complete(service);
    const first = store.current.report;
    assert.equal(first?.id, initial.scanId);
    assert.equal(first?.findings[0]?.targetId, 'samplelamp.0.missing');
    await request(service, 'ignore', { key: first?.findings[0]?.key, ignored: true });
    await service.stop();

    const restored = new Storage(directory);
    await restored.load();
    const restarted = new ScanService(restored, [builtIn], context, async () => undefined);
    assert.equal(restored.current.report?.id, first?.id);
    assert.equal(restored.current.custom[0].enabled, true);
    restarted.start();
    await complete(restarted);
    assert.notEqual(restored.current.report?.id, first?.id);
    assert.equal(restored.current.report?.findings[0]?.key, first?.findings[0]?.key);
    assert.equal(restored.current.ignored[0], first?.findings[0]?.key);
    assert.deepEqual(await request(restarted, 'findings', { status: 'active' }), {
        reportId: restored.current.report?.id,
        items: [],
        total: 0,
    });
    await restarted.stop();
});

void test('automatically loads adapter-provided profiles without replacing built-in or custom profiles', async t => {
    const directory = await mkdtemp(join(tmpdir(), 'refcheck-auto-profile-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const builtIn: Source = {
        id: 'alias',
        async *collect() {
            yield { instanceId: 'alias.0', coverage: 'complete', candidates: [], diagnostics: [] };
        },
    };
    const automatic: Profile = {
        ...profile,
        id: 'sample-lamp-automatic',
    };
    const store = new Storage(directory);
    const service = new ScanService(
        store,
        [builtIn],
        context,
        async () => undefined,
        async () => [profileSource(automatic)],
    );
    const manual = { ...profile, id: 'sample-lamp-manual' };
    await request(service, 'importProfile', { profile: manual });
    await request(service, 'setProfile', { id: manual.id, enabled: true });
    const profileInfo = (await request(service, 'profiles')) as {
        builtIn: string[];
        automatic: string[];
        custom: { profile: { id: string }; enabled: boolean }[];
    };
    assert.deepEqual(profileInfo.builtIn, ['alias']);
    assert.deepEqual(profileInfo.automatic, [automatic.id]);
    assert.deepEqual(
        profileInfo.custom.map(entry => [entry.profile.id, entry.enabled]),
        [[manual.id, true]],
    );
    await assert.rejects(request(service, 'importProfile', { profile: automatic }), RequestError);

    service.start();
    await complete(service);
    assert.deepEqual(
        new Set(store.current.report?.sources.map(source => source.sourceId)),
        new Set(['alias', `profile:${automatic.id}`, `profile:${manual.id}`]),
    );
    assert.deepEqual(
        new Set(store.current.report?.findings.map(finding => finding.sourceId)),
        new Set([`profile:${automatic.id}`, `profile:${manual.id}`]),
    );
    await service.stop();
});

void test('exposes found object types and keeps saved reports backward-compatible', async t => {
    const directory = await mkdtemp(join(tmpdir(), 'refcheck-type-conflict-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const targetId = 'fixture.0.wrong-type';
    const mismatch: Candidate = {
        sourceId: 'fixture',
        instanceId: 'fixture.0',
        targetId,
        expected: ['state'],
        usage: 'read',
        kind: 'literal',
        location: { objectId: 'fixture.0.owner', path: ['native', 'target'] },
    };
    const source: Source = {
        id: 'fixture',
        async *collect() {
            yield { instanceId: 'fixture.0', coverage: 'complete', candidates: [mismatch], diagnostics: [] };
        },
    };
    const scanContext = (signal: AbortSignal): ScanContext => ({
        ...context(signal),
        async object(id) {
            return id === targetId ? ({ _id: id, type: 'channel' } as unknown as ioBroker.Object) : null;
        },
    });
    const store = new Storage(directory);
    const service = new ScanService(store, [source], scanContext, async () => undefined);
    service.start();
    await complete(service);

    const response = (await request(service, 'findings')) as { items: { key: string; actualType?: string }[] };
    assert.equal(response.items[0].actualType, 'channel');
    const key = response.items[0].key;
    await service.stop();

    const restored = new Storage(directory);
    await restored.load();
    assert.equal(restored.current.report?.findings[0].actualType, 'channel');
    assert.equal(restored.current.report?.findings[0].key, key);

    await writeFile(
        join(directory, 'refcheck-v1.json'),
        JSON.stringify({
            version: 1,
            report: {
                id: 'legacy-report',
                startedAt: 1,
                finishedAt: 2,
                coverage: 'complete',
                sources: [],
                findings: [
                    {
                        key: 'legacy-key',
                        outcome: 'type-conflict',
                        sourceId: 'fixture',
                        instanceId: 'fixture.0',
                        targetId,
                        expected: ['state'],
                        usage: 'read',
                        kind: 'literal',
                        location: {},
                    },
                ],
            },
            history: [],
            custom: [],
            ignored: [],
        }),
    );
    const legacy = new Storage(directory);
    await legacy.load();
    assert.equal(legacy.current.report?.findings[0].key, 'legacy-key');
    assert.equal(legacy.current.report?.findings[0].actualType, undefined);
});

void test('findings are sorted by adapter across paginated results', async t => {
    const directory = await mkdtemp(join(tmpdir(), 'refcheck-sort-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const candidate = (sourceId: string): Candidate => ({
        sourceId,
        instanceId: `${sourceId}.0`,
        targetId: `${sourceId}.0.missing`,
        expected: ['state'] as const,
        usage: 'read' as const,
        kind: 'test-reference',
        location: { objectId: `system.adapter.${sourceId}.0`, path: ['native', 'test'] },
    });
    const sources: Source[] = ['yahka', 'alias'].map(sourceId => ({
        id: sourceId,
        async *collect() {
            yield {
                instanceId: `${sourceId}.0`,
                coverage: 'complete',
                candidates: [candidate(sourceId)],
                diagnostics: [],
            };
        },
    }));
    const service = new ScanService(new Storage(directory), sources, context, async () => undefined);
    service.start();
    await complete(service);
    const first = (await request(service, 'findings', { offset: 0, limit: 1 })) as {
        items: { sourceId: string }[];
    };
    const second = (await request(service, 'findings', { offset: 1, limit: 1 })) as {
        items: { sourceId: string }[];
    };
    assert.deepEqual(
        [...first.items, ...second.items].map(finding => finding.sourceId),
        ['alias', 'yahka'],
    );
    await service.stop();
});

void test('filters findings by multiple outcomes and validates filter input', async t => {
    const directory = await mkdtemp(join(tmpdir(), 'refcheck-outcome-filter-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const candidates: Candidate[] = [
        {
            sourceId: 'fixture',
            instanceId: 'fixture.0',
            targetId: 'missing.id',
            expected: ['state'],
            usage: 'read',
            kind: 'literal',
            location: {},
        },
        {
            sourceId: 'fixture',
            instanceId: 'fixture.0',
            targetId: '',
            expected: ['state'],
            usage: 'read',
            kind: 'dynamic',
            location: {},
        },
    ];
    const source: Source = {
        id: 'fixture',
        async *collect() {
            yield { instanceId: 'fixture.0', coverage: 'complete', candidates, diagnostics: [] };
        },
    };
    const service = new ScanService(new Storage(directory), [source], context, async () => undefined);
    service.start();
    await complete(service);

    const matching = (await request(service, 'findings', { outcomes: ['missing', 'dynamic'], limit: 1 })) as {
        total: number;
        items: { outcome: string }[];
    };
    const next = (await request(service, 'findings', {
        outcomes: ['missing', 'dynamic'],
        offset: 1,
        limit: 1,
    })) as { items: { outcome: string }[] };
    assert.equal(matching.total, 2);
    assert.equal(matching.items.length + next.items.length, 2);
    assert.deepEqual(
        new Set([...matching.items, ...next.items].map(item => item.outcome)),
        new Set(['missing', 'dynamic']),
    );
    assert.equal(((await request(service, 'findings', { outcomes: [] })) as { total: number }).total, 2);
    assert.equal(((await request(service, 'findings', { outcome: 'missing' })) as { total: number }).total, 1);
    await assert.rejects(request(service, 'findings', { outcomes: ['unknown'] }), RequestError);
    await assert.rejects(request(service, 'findings', { outcomes: 'missing' }), RequestError);
    await assert.rejects(request(service, 'findings', { outcomes: Array(6).fill('missing') }), RequestError);
    await assert.rejects(request(service, 'findings', { outcomes: ['missing'], outcome: 'missing' }), RequestError);
    await service.stop();
});

void test('returns bounded JavaScript source lines on demand without persisting source text', async t => {
    const directory = await mkdtemp(join(tmpdir(), 'refcheck-source-line-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const scriptId = 'script.js.house.climate';
    const longLine = `getState(${`x`.repeat(2100)});`;
    const scriptSource = `getState('missing.id');\r\n${longLine}\r\ngetState(dynamicId);\r\nsetState();\r\n`;
    const candidates: Candidate[] = [
        {
            sourceId: 'javascript',
            instanceId: 'javascript.0',
            targetId: 'missing.id',
            expected: ['state'],
            usage: 'read',
            kind: 'state-id',
            location: { objectId: scriptId, line: 1, label: 'generated Blockly code' },
        },
        {
            sourceId: 'javascript',
            instanceId: 'javascript.0',
            targetId: '',
            expected: ['state'],
            usage: 'read',
            kind: 'dynamic',
            location: { objectId: scriptId, line: 2, label: 'generated Blockly code' },
        },
        {
            sourceId: 'javascript',
            instanceId: 'javascript.0',
            targetId: '',
            expected: ['state'],
            usage: 'read',
            kind: 'literal',
            location: { objectId: scriptId, line: 3, label: 'generated Blockly code' },
        },
        {
            sourceId: 'javascript',
            instanceId: 'javascript.0',
            targetId: '',
            expected: ['state'],
            usage: 'write',
            kind: 'javascript-target-unconfigured',
            location: { objectId: scriptId, line: 4, label: 'generated Blockly code' },
            invalid: true,
        },
    ];
    const source: Source = {
        id: 'javascript',
        async *collect() {
            yield { instanceId: 'javascript.0', coverage: 'complete', candidates, diagnostics: [] };
        },
    };
    let scriptObject = {
        _id: scriptId,
        type: 'script',
        ts: 1,
        common: {
            name: 'Climate',
            source: scriptSource,
            engine: 'javascript.0',
            engineType: 'Blockly',
            enabled: true,
            debug: false,
            verbose: false,
        },
        native: {},
    } as unknown as ioBroker.Object;
    const scanContext = (signal: AbortSignal): ScanContext => ({
        ...context(signal),
        async object(id) {
            return id === scriptId ? scriptObject : null;
        },
    });
    const store = new Storage(directory);
    const service = new ScanService(store, [source], scanContext, async () => undefined);
    service.start();
    await complete(service);
    const report = store.current.report!;
    const missing = report.findings.find(finding => finding.outcome === 'missing')!;
    const dynamic = report.findings.find(finding => finding.outcome === 'dynamic')!;
    const unresolved = report.findings.find(finding => finding.outcome === 'unresolved')!;
    const unconfigured = report.findings.find(finding => finding.kind === 'javascript-target-unconfigured')!;
    const reportId = report.id;

    const first = (await request(service, 'javascriptSourceLine', { key: missing.key, reportId })) as {
        line: number;
        text: string;
        truncated: boolean;
    };
    const second = (await request(service, 'javascriptSourceLine', { key: dynamic.key, reportId })) as {
        line: number;
        text: string;
        truncated: boolean;
    };
    const fourth = (await request(service, 'javascriptSourceLine', { key: unconfigured.key, reportId })) as {
        line: number;
        text: string;
        truncated: boolean;
    };
    assert.deepEqual(first, { line: 1, text: "getState('missing.id');", truncated: false });
    assert.equal(second.line, 2);
    assert.equal(second.text.length, 2000);
    assert.equal(second.truncated, true);
    assert.deepEqual(fourth, { line: 4, text: 'setState();', truncated: false });
    assert.equal(JSON.stringify(store.current.report).includes(scriptSource), false);
    await assert.rejects(request(service, 'javascriptSourceLine', { key: unresolved.key, reportId }), RequestError);
    await assert.rejects(
        request(service, 'javascriptSourceLine', { key: dynamic.key, reportId: 'old-report' }),
        RequestError,
    );

    scriptObject = { ...scriptObject, ts: report.startedAt + 1 };
    await assert.rejects(request(service, 'javascriptSourceLine', { key: dynamic.key, reportId }), RequestError);
    scriptObject = {
        ...scriptObject,
        ts: 1,
        common: { ...(scriptObject as ioBroker.ScriptObject).common, engine: 'javascript.1' },
        native: {},
    } as ioBroker.Object;
    await assert.rejects(request(service, 'javascriptSourceLine', { key: missing.key, reportId }), RequestError);
    scriptObject = { ...scriptObject, native: { protected: true } } as ioBroker.Object;
    await assert.rejects(request(service, 'javascriptSourceLine', { key: missing.key, reportId }), RequestError);
    await service.stop();
});

void test('repairs the current alias direction and rescans after concurrent scans', async t => {
    const directory = await mkdtemp(join(tmpdir(), 'refcheck-alias-repair-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const aliasId = 'alias.0.room.temperature';
    const selectedId = 'device.0.temperature';
    const chainId = 'alias.0.other';
    let updateStarted!: () => void;
    const updateBeginning = new Promise<void>(resolve => {
        updateStarted = resolve;
    });
    let releaseUpdate!: () => void;
    const updateGate = new Promise<void>(resolve => {
        releaseUpdate = resolve;
    });
    let secondScanCollected!: () => void;
    const secondScanStarted = new Promise<void>(resolve => {
        secondScanCollected = resolve;
    });
    let releaseSecondScan!: () => void;
    const secondScanGate = new Promise<void>(resolve => {
        releaseSecondScan = resolve;
    });
    let collectionCount = 0;
    let aliasObject = {
        _id: aliasId,
        type: 'state',
        common: { alias: { id: { read: 'missing.read', write: 'existing.write' } } },
        native: {},
    } as unknown as ioBroker.Object;
    const objects: Record<string, ioBroker.Object> = {
        [selectedId]: {
            _id: selectedId,
            type: 'state',
            common: {},
            native: {},
        } as unknown as ioBroker.Object,
        [chainId]: {
            _id: chainId,
            type: 'state',
            common: { alias: { id: 'device.0.temperature' } },
            native: {},
        } as unknown as ioBroker.Object,
    };
    const source: Source = {
        id: 'alias',
        async *collect() {
            const scanNumber = ++collectionCount;
            const alias = (aliasObject.common as Record<string, unknown>).alias as Record<string, unknown>;
            const id = alias.id as Record<string, unknown>;
            yield {
                instanceId: 'alias.0',
                coverage: 'complete',
                candidates: [
                    {
                        sourceId: 'alias',
                        instanceId: 'alias.0',
                        targetId: typeof id.read === 'string' ? id.read : '',
                        expected: ['state'],
                        usage: 'read',
                        kind: 'alias-target',
                        location: { objectId: aliasId, path: ['common', 'alias', 'id', 'read'] },
                    },
                ],
                diagnostics: [],
            };
            if (scanNumber === 2) {
                secondScanCollected();
                await secondScanGate;
            }
        },
    };
    const scanContext = (signal: AbortSignal): ScanContext => ({
        ...context(signal),
        async object(id) {
            if (id === aliasId) {
                return aliasObject;
            }
            return objects[id] ?? null;
        },
    });
    const updates: {
        aliasId: string;
        direction: string;
        expectedTargetId: string;
        targetId: string;
    }[] = [];
    const store = new Storage(directory);
    const service = new ScanService(
        store,
        [source],
        scanContext,
        async () => undefined,
        undefined,
        async update => {
            updates.push(update);
            updateStarted();
            await updateGate;
            const common = aliasObject.common as Record<string, unknown>;
            const alias = common.alias as Record<string, unknown>;
            const id = alias.id as Record<string, unknown>;
            aliasObject = {
                ...aliasObject,
                common: { ...common, alias: { ...alias, id: { ...id, [update.direction]: update.targetId } } },
            } as ioBroker.Object;
        },
    );
    service.start();
    await complete(service);
    const report = service.status() as { report: { id: string } };
    const finding = ((await request(service, 'findings')) as { items: { key: string }[] }).items[0];
    assert.ok(finding);
    await assert.rejects(
        request(service, 'setAliasTarget', { key: finding.key, reportId: report.report.id, targetId: chainId }),
        RequestError,
    );
    const repair = request(service, 'setAliasTarget', {
        key: finding.key,
        reportId: report.report.id,
        targetId: selectedId,
    });
    await updateBeginning;
    const concurrentScan = service.start();
    assert.equal(concurrentScan.alreadyRunning, false);
    await secondScanStarted;
    releaseUpdate();
    releaseSecondScan();
    const result = (await repair) as { aliasId: string; direction: string; targetId: string; scanId: string };
    assert.notEqual(result.scanId, concurrentScan.scanId);
    assert.equal(result.aliasId, aliasId);
    assert.equal(result.direction, 'read');
    assert.equal(result.targetId, selectedId);
    assert.ok(result.scanId);
    await complete(service);
    assert.equal(store.current.report?.findings.length, 0);
    assert.deepEqual(updates, [{ aliasId, direction: 'read', expectedTargetId: 'missing.read', targetId: selectedId }]);
    const aliasConfig = (aliasObject.common as Record<string, unknown>).alias as Record<string, unknown>;
    assert.deepEqual(aliasConfig.id, { read: selectedId, write: 'existing.write' });
    await assert.rejects(
        request(service, 'setAliasTarget', { key: finding.key, reportId: report.report.id, targetId: selectedId }),
        RequestError,
    );
    await service.stop();
});

void test('repairs unconfigured direct aliases with absent or empty metadata without replacing common fields', async t => {
    const directory = await mkdtemp(join(tmpdir(), 'refcheck-unconfigured-alias-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const aliasId = 'alias.0.Test_ohne_Ziel';
    const targetId = 'device.0.temperature';
    const commonMetadata = {
        name: 'Test ohne Ziel',
        desc: 'User description',
        role: 'value.temperature',
        type: 'number',
        read: true,
        write: true,
        def: 18,
    };
    let aliasObject = {
        _id: aliasId,
        type: 'state',
        common: { ...commonMetadata },
        native: {},
    } as unknown as ioBroker.Object;
    const targetObject = {
        _id: targetId,
        type: 'state',
        common: {},
        native: {},
    } as unknown as ioBroker.Object;
    const scanContext = (signal: AbortSignal): ScanContext => ({
        ...context(signal),
        async objects(type, prefix) {
            return type === 'state' && prefix === 'alias.0.' ? [aliasObject] : [];
        },
        async object(id) {
            if (id === aliasId) {
                return aliasObject;
            }
            return id === targetId ? targetObject : null;
        },
    });
    const updates: { aliasId: string; direction: string; expectedTargetId: string; targetId: string }[] = [];
    const service = new ScanService(
        new Storage(directory),
        [aliasSource],
        scanContext,
        async () => undefined,
        undefined,
        async update => {
            updates.push(update);
            const common = aliasObject.common as Record<string, unknown>;
            const currentAlias = common.alias;
            const alias =
                currentAlias && typeof currentAlias === 'object' && !Array.isArray(currentAlias)
                    ? (currentAlias as Record<string, unknown>)
                    : {};
            aliasObject = {
                ...aliasObject,
                common: { ...common, alias: { ...alias, id: update.targetId } },
            } as ioBroker.Object;
        },
    );
    const variants: { alias?: unknown; includeAlias: boolean }[] = [
        { includeAlias: false },
        { alias: null, includeAlias: true },
        { alias: {}, includeAlias: true },
        { alias: { id: null }, includeAlias: true },
        { alias: { id: '' }, includeAlias: true },
    ];

    for (let index = 0; index < variants.length; index++) {
        const variant = variants[index];
        assert.ok(variant);
        aliasObject = {
            ...aliasObject,
            common: {
                ...commonMetadata,
                ...(variant.includeAlias ? { alias: variant.alias } : {}),
            },
        } as ioBroker.Object;
        service.start();
        await complete(service);

        const report = service.status() as { report: { id: string } };
        const result = (await request(service, 'findings')) as {
            items: {
                key: string;
                kind: string;
                targetId: string;
                location: { objectId?: string; path?: string[] };
            }[];
        };
        const finding = result.items[0];
        assert.ok(finding);
        assert.equal(finding.kind, 'alias-target-unconfigured');
        assert.equal(finding.targetId, '');
        assert.equal(finding.location.objectId, aliasId);
        assert.deepEqual(finding.location.path, ['common', 'alias', 'id']);

        if (index === 0) {
            await assert.rejects(
                request(service, 'setAliasTarget', { key: finding.key, reportId: report.report.id, targetId: aliasId }),
                RequestError,
            );
        }
        await request(service, 'setAliasTarget', {
            key: finding.key,
            reportId: report.report.id,
            targetId,
        });
        await complete(service);

        const updatedCommon = aliasObject.common as Record<string, unknown>;
        assert.deepEqual(
            Object.fromEntries(Object.entries(updatedCommon).filter(([key]) => key !== 'alias')),
            commonMetadata,
        );
        assert.deepEqual(updatedCommon.alias, { id: targetId });
    }
    assert.equal(updates.length, variants.length);
    assert.ok(updates.every(update => update.direction === 'id' && update.expectedTargetId === ''));
    await service.stop();
});

void test('a failed or stopped run does not replace a valid saved report', { timeout: 1500 }, async t => {
    const directory = await mkdtemp(join(tmpdir(), 'refcheck-stop-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const store = new Storage(directory);
    let mode: 'ok' | 'fail' | 'wait' = 'ok';
    const source: Source = {
        id: 'source',
        async *collect() {
            if (mode === 'wait') {
                await new Promise<void>(() => undefined);
            }
            if (mode === 'fail') {
                throw new Error('Unavailable');
            }
            yield { instanceId: 'source.0', coverage: 'complete', candidates: [], diagnostics: [] };
        },
    };
    const service = new ScanService(store, [source], context, async () => undefined);
    const baseline = service.start();
    await complete(service);
    assert.equal(store.current.report?.id, baseline.scanId);
    mode = 'fail';
    service.start();
    await complete(service);
    assert.equal(service.state, 'error');
    assert.equal(store.current.report?.id, baseline.scanId);
    mode = 'wait';
    service.start();
    await wait(5);
    await service.stop();
    assert.equal(store.current.report?.id, baseline.scanId);
    assert.equal(store.current.history.length, 1);
});
