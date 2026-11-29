import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import type { Candidate, ScanContext, Source } from '../src/model';
import { profileSource, type Profile } from '../src/profiles';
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
