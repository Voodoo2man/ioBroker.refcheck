import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import type { Candidate, ScanContext, Source } from '../src/model';
import { profileSource, type Profile } from '../src/profiles';
import { aliasSource } from '../src/sources/alias';
import { javascriptSource } from '../src/sources/javascript';
import { scan } from '../src/scan';
import { deleteAliasObjectSafely } from '../src/alias-deletion';
import { EnumMemberChangedError, removeEnumMemberSafely } from '../src/enum-members';
import { RequestError, ScanService } from '../src/service';
import { Storage } from '../src/storage';

const context = (signal: AbortSignal): ScanContext => ({
    signal,
    timeout(callback, milliseconds) {
        const timer = setTimeout(callback, milliseconds);
        return () => clearTimeout(timer);
    },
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
    async allObjects() {
        return { objects: [], complete: true };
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

const testTempRoot = join(process.cwd(), '.test-build');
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

function usageCandidate(targetId: string, line: number): Candidate {
    return {
        sourceId: 'fixture',
        instanceId: 'fixture.0',
        targetId,
        expected: ['state'],
        usage: 'read',
        kind: 'literal',
        location: { objectId: 'script.js.fixture', line },
    };
}

function enumMemberFixture(
    directory: string,
    options: { sourceId?: string; targetType?: string; enumId?: string } = {},
): {
    service: ScanService;
    enumId: string;
    targetId: string;
    readEnum: () => ioBroker.Object;
    setMembers: (members: unknown[]) => void;
    updateCount: () => number;
} {
    const sourceId = options.sourceId ?? 'iot';
    const enumId = options.enumId ?? 'enum.rooms.küche';
    const targetId = 'device.0.missing';
    const beforeId = 'device.0.before';
    const afterId = 'device.0.after';
    let enumObject = {
        _id: enumId,
        type: 'enum',
        common: { name: 'Kitchen', members: [beforeId, targetId, afterId], color: 'blue' },
        native: { keep: true },
    } as unknown as ioBroker.Object;
    const targetObject = options.targetType
        ? ({ _id: targetId, type: options.targetType, common: {}, native: {} } as unknown as ioBroker.Object)
        : null;
    let updates = 0;
    const source: Source = {
        id: sourceId,
        async *collect() {
            const members = (enumObject.common as Record<string, unknown>).members as string[];
            const index = members.indexOf(targetId);
            yield {
                instanceId: 'iot.0',
                coverage: 'complete',
                candidates:
                    index < 0
                        ? []
                        : [
                              {
                                  sourceId,
                                  instanceId: 'iot.0',
                                  targetId,
                                  expected: ['state', 'channel', 'device'],
                                  usage: 'link',
                                  kind: 'enum-member',
                                  location: { objectId: enumId, path: ['common', 'members', index] },
                              },
                          ],
                diagnostics: [],
            };
        },
    };
    const scanContext = (signal: AbortSignal): ScanContext => ({
        ...context(signal),
        async object(id) {
            if (id === enumId) {
                return enumObject;
            }
            return id === targetId ? targetObject : null;
        },
    });
    const service = new ScanService(
        new Storage(directory),
        [source],
        scanContext,
        async () => undefined,
        undefined,
        undefined,
        async ({ enumId: requestedEnumId, index, targetId: expectedTargetId }) =>
            removeEnumMemberSafely(
                requestedEnumId,
                index,
                expectedTargetId,
                async id => (id === enumId ? enumObject : null),
                async (id, members) => {
                    assert.equal(id, enumId);
                    const common = enumObject.common as Record<string, unknown>;
                    enumObject = { ...enumObject, common: { ...common, members } } as ioBroker.Object;
                    updates++;
                },
            ),
    );
    return {
        service,
        enumId,
        targetId,
        readEnum: () => enumObject,
        setMembers: members => {
            const common = enumObject.common as Record<string, unknown>;
            enumObject = { ...enumObject, common: { ...common, members } } as ioBroker.Object;
        },
        updateCount: () => updates,
    };
}

function aliasDeletionFixture(
    directory: string,
    options: { targetId?: string } = {},
): {
    service: ScanService;
    aliasId: string;
    readAlias: () => ioBroker.Object | null;
    deletionCount: () => number;
} {
    const aliasId = 'alias.0.Test_unconfigured';
    let aliasObject = {
        _id: aliasId,
        type: 'state',
        common: {
            name: options.targetId ? 'Broken alias' : 'Unconfigured alias',
            ...(options.targetId ? { alias: { id: options.targetId } } : {}),
        },
        native: { keep: true },
    } as unknown as ioBroker.Object | null;
    let deletions = 0;
    const scanContext = (signal: AbortSignal): ScanContext => ({
        ...context(signal),
        async objects(type, prefix) {
            return type === 'state' && prefix === 'alias.0.' && aliasObject ? [aliasObject] : [];
        },
        async object(id) {
            return id === aliasId ? aliasObject : null;
        },
    });
    const service = new ScanService(
        new Storage(directory),
        [aliasSource],
        scanContext,
        async () => undefined,
        undefined,
        undefined,
        undefined,
        async ({ aliasId: requestedAliasId, direction, expectedTargetId }) =>
            deleteAliasObjectSafely(
                requestedAliasId,
                direction,
                expectedTargetId,
                async id => (id === aliasId ? aliasObject : null),
                async id => {
                    assert.equal(id, aliasId);
                    aliasObject = null;
                    deletions++;
                },
            ),
    );
    return { service, aliasId, readAlias: () => aliasObject, deletionCount: () => deletions };
}

void test('deletes only the current unconfigured alias object and rescans', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-alias-delete-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const fixture = aliasDeletionFixture(directory);
    const initial = fixture.service.start();
    await complete(fixture.service);
    const reportId = (fixture.service.status() as { report: { id: string } }).report.id;
    const finding = ((await request(fixture.service, 'findings')) as { items: { key: string; targetId: string }[] })
        .items[0];
    assert.ok(finding);
    assert.equal(finding.targetId, '');

    const result = (await request(fixture.service, 'removeAlias', { key: finding.key, reportId })) as {
        aliasId: string;
        direction: string;
        scanId: string;
    };
    assert.equal(result.aliasId, fixture.aliasId);
    assert.equal(result.direction, 'id');
    assert.ok(result.scanId);
    await complete(fixture.service);
    assert.equal(fixture.readAlias(), null);
    assert.equal(fixture.deletionCount(), 1);
    assert.notEqual((fixture.service.status() as { report: { id: string } }).report.id, initial.scanId);
    assert.equal(((await request(fixture.service, 'findings')) as { total: number }).total, 0);
    await assert.rejects(request(fixture.service, 'removeAlias', { key: finding.key, reportId }), RequestError);
    await fixture.service.stop();
});

void test('deletes a broken configured alias after validating its current target', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-alias-delete-configured-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const fixture = aliasDeletionFixture(directory, { targetId: 'device.0.missing' });
    fixture.service.start();
    await complete(fixture.service);
    const reportId = (fixture.service.status() as { report: { id: string } }).report.id;
    const finding = (
        (await request(fixture.service, 'findings')) as {
            items: { key: string; kind: string; targetId: string }[];
        }
    ).items[0];
    assert.ok(finding);
    assert.equal(finding.kind, 'alias-target');
    assert.equal(finding.targetId, 'device.0.missing');

    await request(fixture.service, 'removeAlias', { key: finding.key, reportId });
    await complete(fixture.service);
    assert.equal(fixture.readAlias(), null);
    assert.equal(fixture.deletionCount(), 1);
    assert.equal(((await request(fixture.service, 'findings')) as { total: number }).total, 0);
    await fixture.service.stop();
});

void test('rejects alias deletion when the alias target changed after the report', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-alias-delete-stale-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const fixture = aliasDeletionFixture(directory);
    fixture.service.start();
    await complete(fixture.service);
    const reportId = (fixture.service.status() as { report: { id: string } }).report.id;
    const finding = ((await request(fixture.service, 'findings')) as { items: { key: string }[] }).items[0];
    assert.ok(finding);
    const alias = fixture.readAlias();
    assert.ok(alias);
    (alias.common as Record<string, unknown>).alias = { id: 'device.0.changed' };

    await assert.rejects(request(fixture.service, 'removeAlias', { key: finding.key, reportId }), RequestError);
    assert.equal(fixture.deletionCount(), 0);
    assert.ok(fixture.readAlias());
    await fixture.service.stop();
});

void test('removes only the exact missing IoT enum member and starts a fresh scan', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-enum-member-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const fixture = enumMemberFixture(directory);
    const { service } = fixture;
    const initial = service.start();
    await complete(service);
    const reportId = (service.status() as { report: { id: string } }).report.id;
    const finding = ((await request(service, 'findings')) as { items: { key: string; targetId: string }[] }).items[0];
    assert.ok(finding);
    assert.equal(finding.targetId, fixture.targetId);

    const result = (await request(service, 'removeEnumMember', {
        key: finding.key,
        reportId,
        targetId: fixture.targetId,
    })) as { enumId: string; index: number; targetId: string; scanId: string };
    assert.equal(result.enumId, fixture.enumId);
    assert.equal(result.index, 1);
    assert.equal(result.targetId, fixture.targetId);
    assert.ok(result.scanId);
    await complete(service);
    const enumObject = fixture.readEnum();
    assert.deepEqual((enumObject.common as Record<string, unknown>).members, ['device.0.before', 'device.0.after']);
    assert.equal((enumObject.common as Record<string, unknown>).name, 'Kitchen');
    assert.equal((enumObject.common as Record<string, unknown>).color, 'blue');
    assert.deepEqual(enumObject.native, { keep: true });
    assert.equal(fixture.updateCount(), 1);
    assert.notEqual((service.status() as { report: { id: string } }).report.id, initial.scanId);
    assert.equal(((await request(service, 'findings')) as { total: number }).total, 0);
    await service.stop();
});

void test('rejects stale enum member values or indices without changing members', async t => {
    for (const changedMembers of [
        ['device.0.before', 'device.0.changed', 'device.0.after'],
        ['device.0.missing', 'device.0.before', 'device.0.after'],
    ]) {
        const directory = await mkdtemp(join(testTempRoot, 'refcheck-enum-stale-'));
        t.after(() => rm(directory, { recursive: true, force: true }));
        const fixture = enumMemberFixture(directory);
        fixture.service.start();
        await complete(fixture.service);
        const reportId = (fixture.service.status() as { report: { id: string } }).report.id;
        const finding = ((await request(fixture.service, 'findings')) as { items: { key: string }[] }).items[0];
        assert.ok(finding);
        await assert.rejects(
            request(fixture.service, 'removeEnumMember', {
                key: finding.key,
                reportId,
                targetId: 'device.0.other',
            }),
            RequestError,
        );
        fixture.setMembers(changedMembers);
        await assert.rejects(
            request(fixture.service, 'removeEnumMember', {
                key: finding.key,
                reportId,
                targetId: fixture.targetId,
            }),
            RequestError,
        );
        assert.equal(fixture.updateCount(), 0);
        assert.deepEqual((fixture.readEnum().common as Record<string, unknown>).members, changedMembers);
        await fixture.service.stop();
    }
});

void test('only current missing IoT enum findings can request member removal', async t => {
    for (const options of [{ targetType: 'instance' }, { sourceId: 'fixture' }, { enumId: 'enum.devices.küche' }]) {
        const directory = await mkdtemp(join(testTempRoot, 'refcheck-enum-ineligible-'));
        t.after(() => rm(directory, { recursive: true, force: true }));
        const fixture = enumMemberFixture(directory, options);
        fixture.service.start();
        await complete(fixture.service);
        const reportId = (fixture.service.status() as { report: { id: string } }).report.id;
        const finding = ((await request(fixture.service, 'findings')) as { items: { key: string }[] }).items[0];
        assert.ok(finding);
        await assert.rejects(
            request(fixture.service, 'removeEnumMember', {
                key: finding.key,
                reportId,
                targetId: fixture.targetId,
            }),
            RequestError,
        );
        assert.equal(fixture.updateCount(), 0);
        await fixture.service.stop();
    }
});

void test('rejects enum removal requests for an outdated active report', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-enum-report-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const fixture = enumMemberFixture(directory);
    fixture.service.start();
    await complete(fixture.service);
    const finding = ((await request(fixture.service, 'findings')) as { items: { key: string }[] }).items[0];
    assert.ok(finding);
    await assert.rejects(
        request(fixture.service, 'removeEnumMember', {
            key: finding.key,
            reportId: 'older-report',
            targetId: fixture.targetId,
        }),
        RequestError,
    );
    assert.equal(fixture.updateCount(), 0);
    await fixture.service.stop();
});

void test('safely re-reads enum members and preserves the array when its index no longer matches', async () => {
    const members = ['first', 'changed', 'last'];
    let updated = false;
    await assert.rejects(
        removeEnumMemberSafely(
            'enum.rooms.küche',
            1,
            'expected',
            async id =>
                ({
                    _id: id,
                    type: 'enum',
                    common: { members },
                }) as unknown as ioBroker.Object,
            async () => {
                updated = true;
            },
        ),
        EnumMemberChangedError,
    );
    assert.equal(updated, false);
    assert.deepEqual(members, ['first', 'changed', 'last']);
});

void test('persists imported profiles and ignore decisions; restarting and rescanning needs no code changes', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-service-'));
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
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-auto-profile-'));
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

void test('on-demand target usage includes built-in and enabled profiles without persisting scan data', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-target-usage-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const targets = ['alias.0.direct', 'alias.0.profile', '0_userdata.0.direct', '0_userdata.0.disabled'].map(
        id => ({ _id: id, type: 'state' }) as unknown as ioBroker.Object,
    );
    const builtIn: Source = {
        id: 'fixture',
        async *collect() {
            yield {
                instanceId: 'fixture.0',
                coverage: 'complete',
                candidates: [
                    {
                        sourceId: 'fixture',
                        instanceId: 'fixture.0',
                        targetId: 'alias.0.direct',
                        expected: ['state'],
                        usage: 'read',
                        kind: 'literal',
                        location: { objectId: 'fixture.0.config', path: ['native', 'alias'] },
                    },
                    {
                        sourceId: 'fixture',
                        instanceId: 'fixture.0',
                        targetId: '0_userdata.0.direct',
                        expected: ['state'],
                        usage: 'read',
                        kind: 'literal',
                        location: { objectId: 'fixture.0.config', path: ['native', 'userData'] },
                    },
                ],
                diagnostics: [],
            };
        },
    };
    const automatic: Profile = { ...profile, id: 'sample-lamp-automatic' };
    const manual: Profile = { ...profile, id: 'sample-lamp-manual' };
    const disabled: Profile = {
        ...profile,
        id: 'sample-lamp-disabled',
        rules: [{ id: 'disabled-target', path: ['disabledTarget'], format: 'id', expected: ['state'], usage: 'read' }],
    };
    const store = new Storage(directory);
    const service = new ScanService(
        store,
        [builtIn],
        signal => ({
            ...context(signal),
            async objects(type, prefix) {
                if (type === 'instance' && prefix === 'system.adapter.samplelamp.') {
                    return [
                        {
                            _id: `${prefix}0`,
                            type: 'instance',
                            common: { enabled: true },
                            native: { primaryState: 'alias.0.profile', disabledTarget: '0_userdata.0.disabled' },
                        } as unknown as ioBroker.Object,
                    ];
                }
                return type === 'state' ? targets.filter(object => object._id.startsWith(prefix)) : [];
            },
            async object(id) {
                return id === 'system.adapter.samplelamp.0'
                    ? ({
                          _id: id,
                          type: 'instance',
                          common: { enabled: true },
                          native: { primaryState: 'alias.0.profile', disabledTarget: '0_userdata.0.disabled' },
                      } as unknown as ioBroker.Object)
                    : null;
            },
        }),
        async () => undefined,
        async () => [profileSource(automatic)],
    );
    await request(service, 'importProfile', { profile: manual });
    await request(service, 'setProfile', { id: manual.id, enabled: true });
    await request(service, 'importProfile', { profile: disabled });

    const result = (await request(service, 'targetUsage')) as {
        coverage: string;
        items: { targetId: string; status: string; references: { sourceId: string }[] }[];
    };
    assert.equal(result.coverage, 'complete');
    assert.deepEqual(
        result.items.map(item => [item.targetId, item.status]),
        [
            ['0_userdata.0.direct', 'used'],
            ['0_userdata.0.disabled', 'not-referenced'],
            ['alias.0.direct', 'used'],
            ['alias.0.profile', 'used'],
        ],
    );
    assert.deepEqual(
        result.items.find(item => item.targetId === 'alias.0.profile')?.references.map(reference => reference.sourceId),
        ['profile:sample-lamp-automatic', 'profile:sample-lamp-manual'],
    );
    assert.equal(store.current.report, undefined);
    await service.stop();
});

void test('uses and clears context timers for scans and target-usage requests', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-service-timers-'));
    const targetId = 'alias.0.target';
    const target = { _id: targetId, type: 'state' } as unknown as ioBroker.Object;
    let scheduled = 0;
    let cleared = 0;
    const source: Source = {
        id: 'fixture',
        async *collect() {
            yield { instanceId: 'fixture.0', coverage: 'complete', candidates: [], diagnostics: [] };
        },
    };
    const service = new ScanService(
        new Storage(directory),
        [source],
        signal => ({
            ...context(signal),
            timeout() {
                scheduled++;
                return () => {
                    cleared++;
                };
            },
            async objects(type, prefix) {
                return type === 'state' && targetId.startsWith(prefix) ? [target] : [];
            },
            async object(id) {
                return id === targetId ? target : null;
            },
        }),
        async () => undefined,
    );
    t.after(async () => {
        await service.stop();
        await rm(directory, { recursive: true, force: true });
    });

    await request(service, 'targetUsage');
    await request(service, 'targetUsageReferences', { targetId });
    service.start();
    await complete(service);

    assert.equal(scheduled, 3);
    assert.equal(cleared, scheduled);
});

void test('serves every exact target reference in bounded pages and preserves reference counts', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-target-references-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const targetId = 'alias.0.selected';
    const unusedId = '0_userdata.0.unused';
    const targets = [targetId, unusedId].map(id => ({ _id: id, type: 'state' }) as unknown as ioBroker.Object);
    const source: Source = {
        id: 'fixture',
        async *collect() {
            yield {
                instanceId: 'fixture.0',
                coverage: 'complete',
                candidates: [
                    usageCandidate(targetId, 10),
                    usageCandidate(targetId, 11),
                    usageCandidate(targetId, 12),
                    usageCandidate('alias.0.selected.child', 13),
                ],
                diagnostics: [],
            };
        },
    };
    const service = new ScanService(
        new Storage(directory),
        [source],
        signal => ({
            ...context(signal),
            async objects(type, prefix) {
                return type === 'state' ? targets.filter(target => target._id.startsWith(prefix)) : [];
            },
            async object(id) {
                return targets.find(target => target._id === id) ?? null;
            },
        }),
        async () => undefined,
    );

    const summary = (await request(service, 'targetUsage')) as {
        items: { targetId: string; referenceCount: number; references: unknown[] }[];
    };
    const selected = summary.items.find(item => item.targetId === targetId)!;
    assert.equal(selected.referenceCount, 3);
    assert.equal(selected.references.length, 2);

    const firstPage = (await request(service, 'targetUsageReferences', { targetId, offset: 0, limit: 2 })) as {
        coverage: string;
        referenceCount: number;
        references: { sourceId: string; instanceId: string; location: { line?: number } }[];
    };
    assert.equal(firstPage.coverage, 'complete');
    assert.equal(firstPage.referenceCount, 3);
    assert.deepEqual(
        firstPage.references.map(reference => [reference.sourceId, reference.instanceId, reference.location.line]),
        [
            ['fixture', 'fixture.0', 10],
            ['fixture', 'fixture.0', 11],
        ],
    );

    const lastPage = (await request(service, 'targetUsageReferences', { targetId, offset: 2, limit: 2 })) as {
        referenceCount: number;
        references: { location: { line?: number } }[];
    };
    assert.equal(lastPage.referenceCount, 3);
    assert.deepEqual(
        lastPage.references.map(reference => reference.location.line),
        [12],
    );

    const noReferences = (await request(service, 'targetUsageReferences', { targetId: unusedId })) as {
        coverage: string;
        referenceCount: number;
        references: unknown[];
    };
    assert.equal(noReferences.coverage, 'complete');
    assert.equal(noReferences.referenceCount, 0);
    assert.deepEqual(noReferences.references, []);
    await service.stop();
});

void test('target reference details validate IDs and pagination and expose partial coverage', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-target-references-partial-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const targetId = '0_userdata.0.selected';
    const target = { _id: targetId, type: 'state' } as unknown as ioBroker.Object;
    const source: Source = {
        id: 'fixture',
        async *collect() {
            yield {
                instanceId: 'fixture.0',
                coverage: 'partial',
                candidates: [usageCandidate(targetId, 5)],
                diagnostics: [{ code: 'fixture-incomplete' }],
            };
        },
    };
    const store = new Storage(directory);
    const service = new ScanService(
        store,
        [source],
        signal => ({
            ...context(signal),
            async object(id) {
                return id === targetId ? target : null;
            },
        }),
        async () => undefined,
    );

    await assert.rejects(request(service, 'targetUsageReferences', { targetId: 'alias.1.target' }), RequestError);
    await assert.rejects(request(service, 'targetUsageReferences', { targetId: 'alias.0.pattern*' }), RequestError);
    await assert.rejects(request(service, 'targetUsageReferences', { targetId, offset: -1 }), RequestError);
    await assert.rejects(request(service, 'targetUsageReferences', { targetId, offset: 200_001 }), RequestError);
    await assert.rejects(request(service, 'targetUsageReferences', { targetId, limit: 101 }), RequestError);
    await assert.rejects(request(service, 'targetUsageReferences', { targetId: 'alias.0.missing' }), RequestError);

    const result = (await request(service, 'targetUsageReferences', { targetId })) as {
        coverage: string;
        referenceCount: number;
        references: unknown[];
        sources: { coverage: string; diagnostics: string[] }[];
        diagnostics: string[];
    };
    assert.equal(result.coverage, 'partial');
    assert.equal(result.referenceCount, 1);
    assert.equal(result.references.length, 1);
    assert.equal(result.sources[0].coverage, 'partial');
    assert.ok(result.diagnostics.includes('source-coverage-incomplete'));
    assert.equal(store.current.report, undefined);
    await service.stop();
});

void test('does not overlap a detailed reference scan with another details request or saved scan', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-target-references-exclusive-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const targetId = 'alias.0.selected';
    const target = { _id: targetId, type: 'state' } as unknown as ioBroker.Object;
    let beginCollection!: () => void;
    let finishCollection!: () => void;
    let collectionCount = 0;
    const collectionStarted = new Promise<void>(resolve => {
        beginCollection = resolve;
    });
    const collectionGate = new Promise<void>(resolve => {
        finishCollection = resolve;
    });
    const source: Source = {
        id: 'fixture',
        async *collect() {
            collectionCount++;
            if (collectionCount === 1) {
                beginCollection();
                await collectionGate;
            }
            yield { instanceId: 'fixture.0', coverage: 'complete', candidates: [], diagnostics: [] };
        },
    };
    const service = new ScanService(
        new Storage(directory),
        [source],
        signal => ({
            ...context(signal),
            async object(id) {
                return id === targetId ? target : null;
            },
        }),
        async () => undefined,
    );
    const details = request(service, 'targetUsageReferences', { targetId });
    await collectionStarted;
    await assert.rejects(request(service, 'targetUsageReferences', { targetId }), RequestError);
    const queued = service.start();
    assert.equal(queued.alreadyRunning, false);
    finishCollection();
    await details;
    await complete(service);
    assert.equal(collectionCount, 2);
    await service.stop();
});

void test('queues a saved scan until the target-usage check completes', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-target-usage-exclusive-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    let beginCollection!: () => void;
    let finishCollection!: () => void;
    let collectionCount = 0;
    const collectionStarted = new Promise<void>(resolve => {
        beginCollection = resolve;
    });
    const collectionGate = new Promise<void>(resolve => {
        finishCollection = resolve;
    });
    const source: Source = {
        id: 'fixture',
        async *collect() {
            collectionCount++;
            if (collectionCount === 1) {
                beginCollection();
                await collectionGate;
            }
            yield { instanceId: 'fixture.0', coverage: 'complete', candidates: [], diagnostics: [] };
        },
    };
    let scanStatePublished = false;
    const service = new ScanService(new Storage(directory), [source], context, async () => {
        scanStatePublished = true;
    });
    const usageCheck = request(service, 'targetUsage');
    await collectionStarted;
    const queued = service.start();
    assert.deepEqual(service.start(), { ...queued, alreadyRunning: true });
    assert.equal(scanStatePublished, true);
    await wait(0);
    assert.equal(collectionCount, 1);
    finishCollection();
    await usageCheck;
    await complete(service);
    assert.equal(collectionCount, 2);
    assert.ok((service.status() as { report?: unknown }).report);
    await service.stop();
});

void test('targetless dynamic candidates make coverage incomplete without hiding unmatched IDs', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-target-usage-empty-dynamic-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const source: Source = {
        id: 'vis-2',
        async *collect() {
            yield {
                instanceId: 'vis-2.0',
                coverage: 'complete',
                candidates: [
                    {
                        sourceId: 'vis-2',
                        instanceId: 'vis-2.0',
                        targetId: '',
                        expected: ['state'],
                        usage: 'read',
                        kind: 'dynamic',
                        location: { objectId: 'vis-2.0.config' },
                        uncertain: true,
                    },
                ],
                diagnostics: [],
            };
        },
    };
    const target = { _id: '0_userdata.0.target', type: 'state' } as unknown as ioBroker.Object;
    const service = new ScanService(
        new Storage(directory),
        [source],
        signal => ({
            ...context(signal),
            async objects(type, prefix) {
                return type === 'state' && target._id.startsWith(prefix) ? [target] : [];
            },
        }),
        async () => undefined,
    );

    const result = (await request(service, 'targetUsage')) as {
        coverage: string;
        sources: { sourceId: string; coverage: string }[];
        items: { targetId: string; status: string }[];
    };
    assert.equal(result.coverage, 'partial');
    assert.equal(result.sources.find(entry => entry.sourceId === 'vis-2')?.coverage, 'partial');
    assert.deepEqual(
        result.items.map(item => [item.targetId, item.status]),
        [['0_userdata.0.target', 'not-referenced']],
    );
    await service.stop();
});

void test('target usage reports exact object configuration and enum references in lists and details', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-target-usage-object-references-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const targets = ['0_userdata.0.direct', 'alias.0.room', '0_userdata.0.unused'].map(
        id => ({ _id: id, type: 'state' }) as unknown as ioBroker.Object,
    );
    const objects = [
        ...targets,
        {
            _id: 'enum.rooms.living',
            type: 'enum',
            common: { members: ['alias.0.room'] },
        },
        {
            _id: 'mqtt.0.devices.lamp',
            type: 'state',
            common: { linked: '0_userdata.0.direct' },
            native: { alias: 'alias.0.room', longer: '0_userdata.0.unused.child' },
        },
    ] as unknown as ioBroker.Object[];
    const source: Source = {
        id: 'fixture',
        async *collect() {
            yield { instanceId: 'fixture.0', coverage: 'complete', candidates: [], diagnostics: [] };
        },
    };
    const scanContext = (signal: AbortSignal): ScanContext => ({
        ...context(signal),
        async allObjects() {
            return { objects, complete: true };
        },
        async objects(type, prefix) {
            return type === 'state' ? targets.filter(target => target._id.startsWith(prefix)) : [];
        },
        async object(id) {
            return targets.find(target => target._id === id) ?? null;
        },
    });
    const service = new ScanService(new Storage(directory), [source], scanContext, async () => undefined);

    const result = (await request(service, 'targetUsage')) as {
        coverage: string;
        items: { targetId: string; status: string; references: { sourceId: string }[] }[];
    };
    assert.equal(result.coverage, 'complete');
    const items = new Map(result.items.map(item => [item.targetId, item]));
    assert.equal(items.get('0_userdata.0.direct')?.status, 'used');
    assert.equal(items.get('0_userdata.0.direct')?.references[0]?.sourceId, 'object-configuration');
    assert.equal(items.get('alias.0.room')?.status, 'used');
    assert.equal(items.get('alias.0.room')?.references[0]?.sourceId, 'enum-reference');
    assert.equal(items.get('0_userdata.0.unused')?.status, 'not-referenced');

    const detail = (await request(service, 'targetUsageReferences', { targetId: 'alias.0.room' })) as {
        coverage: string;
        references: { sourceId: string; location: { objectId?: string; path?: (string | number)[] } }[];
    };
    assert.equal(detail.coverage, 'complete');
    assert.deepEqual(detail.references[0], {
        sourceId: 'enum-reference',
        instanceId: '',
        location: { objectId: 'enum.rooms.living', path: ['common', 'members', 0] },
    });
    await service.stop();
});

void test('incomplete object configuration scans report no found reference without claiming unused', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-target-usage-object-partial-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const target = { _id: '0_userdata.0.target', type: 'state' } as unknown as ioBroker.Object;
    const source: Source = {
        id: 'fixture',
        async *collect() {
            yield { instanceId: 'fixture.0', coverage: 'complete', candidates: [], diagnostics: [] };
        },
    };
    const scanContext = (signal: AbortSignal): ScanContext => ({
        ...context(signal),
        async allObjects() {
            return { objects: [], complete: false };
        },
        async objects(type, prefix) {
            return type === 'state' && target._id.startsWith(prefix) ? [target] : [];
        },
        async object(id) {
            return id === target._id ? target : null;
        },
    });
    const service = new ScanService(new Storage(directory), [source], scanContext, async () => undefined);

    const result = (await request(service, 'targetUsage')) as {
        items: { targetId: string; status: string }[];
        sources: { sourceId: string; coverage: string }[];
        diagnostics: string[];
    };
    assert.equal(result.items[0]?.status, 'not-referenced');
    assert.equal(result.sources.find(entry => entry.sourceId === 'object-configuration')?.coverage, 'partial');
    assert.ok(result.diagnostics.includes('object-scan-incomplete'));

    const detail = (await request(service, 'targetUsageReferences', { targetId: target._id })) as {
        coverage: string;
        diagnostics: string[];
    };
    assert.equal(detail.coverage, 'partial');
    assert.ok(detail.diagnostics.includes('object-scan-incomplete'));
    await service.stop();
});

void test('target usage finds exact IDs listed anywhere in JavaScript without creating normal findings', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-target-usage-listed-text-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const instance = {
        _id: 'system.adapter.javascript.0',
        type: 'instance',
        common: { enabled: true },
        native: {},
    } as unknown as ioBroker.Object;
    const script = {
        _id: 'script.js.listed-targets',
        type: 'script',
        common: {
            source: [
                'const assigned = "0_userdata.0.assigned";',
                '// alias.0.in-comment',
                'const longer = "0_userdata.0.longer.child";',
            ].join('\n'),
            engine: 'system.adapter.javascript.0',
            enabled: true,
        },
        native: {},
    } as unknown as ioBroker.Object;
    const blocklyScript = {
        _id: 'script.js.listed-blockly-target',
        type: 'script',
        common: {
            source: 'const generated = true;\n// alias.0.in-blockly-comment',
            engine: 'system.adapter.javascript.0',
            engineType: 'Blockly',
            enabled: true,
        },
        native: {},
    } as unknown as ioBroker.Object;
    const targets = [
        '0_userdata.0.assigned',
        'alias.0.in-comment',
        'alias.0.in-blockly-comment',
        '0_userdata.0.longer',
        '0_userdata.0.longer.child',
    ].map(id => ({ _id: id, type: 'state' }) as unknown as ioBroker.Object);
    const scanContext = (signal: AbortSignal): ScanContext => ({
        ...context(signal),
        async objects(type, prefix) {
            if (type === 'instance' && prefix === 'system.adapter.javascript.') {
                return [instance];
            }
            if (type === 'script' && prefix === 'script.js.') {
                return [script, blocklyScript];
            }
            return type === 'state' ? targets.filter(target => target._id.startsWith(prefix)) : [];
        },
    });

    const ordinaryReport = await scan(scanContext(new AbortController().signal), [javascriptSource]);
    assert.deepEqual(ordinaryReport.findings, []);

    const service = new ScanService(new Storage(directory), [javascriptSource], scanContext, async () => undefined);
    const result = (await request(service, 'targetUsage')) as {
        coverage: string;
        items: {
            targetId: string;
            status: string;
            references: { location: { objectId?: string; line?: number } }[];
        }[];
    };
    assert.equal(result.coverage, 'complete');
    const items = new Map(result.items.map(item => [item.targetId, item]));
    assert.equal(items.get('0_userdata.0.assigned')?.status, 'used');
    assert.equal(items.get('0_userdata.0.assigned')?.references[0]?.location.line, 1);
    assert.equal(items.get('alias.0.in-comment')?.status, 'used');
    assert.equal(items.get('alias.0.in-comment')?.references[0]?.location.line, 2);
    assert.equal(items.get('alias.0.in-blockly-comment')?.status, 'used');
    assert.deepEqual(items.get('alias.0.in-blockly-comment')?.references[0]?.location, {
        objectId: 'script.js.listed-blockly-target',
        line: 2,
        column: 4,
        label: 'generated Blockly code',
    });
    assert.equal(items.get('0_userdata.0.longer.child')?.status, 'used');
    assert.equal(items.get('0_userdata.0.longer')?.status, 'not-referenced');
    await service.stop();
});

void test('JavaScript foreign state usage reports no exact match alongside dynamic coverage warnings', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-target-usage-javascript-dynamic-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const instance = {
        _id: 'system.adapter.javascript.0',
        type: 'instance',
        common: { enabled: true },
        native: {},
    } as unknown as ioBroker.Object;
    const script = {
        _id: 'script.js.dynamic-target',
        type: 'script',
        common: {
            source: "getForeignState('alias.0.live'); const prefix = 'alias.0.'; const name = 'target'; getForeignState(prefix + name);",
            engine: 'system.adapter.javascript.0',
            enabled: true,
        },
        native: {},
    } as unknown as ioBroker.Object;
    const targets = ['alias.0.live', 'alias.0.target'].map(
        id => ({ _id: id, type: 'state' }) as unknown as ioBroker.Object,
    );
    const service = new ScanService(
        new Storage(directory),
        [javascriptSource],
        signal => ({
            ...context(signal),
            async objects(type, prefix) {
                if (type === 'instance' && prefix === 'system.adapter.javascript.') {
                    return [instance];
                }
                if (type === 'script' && prefix === 'script.js.') {
                    return [script];
                }
                return type === 'state' ? targets.filter(target => target._id.startsWith(prefix)) : [];
            },
        }),
        async () => undefined,
    );

    const result = (await request(service, 'targetUsage')) as {
        coverage: string;
        sources: { sourceId: string; coverage: string; diagnostics: string[] }[];
        items: { targetId: string; status: string; references: { sourceId: string }[] }[];
    };
    assert.equal(result.coverage, 'partial');
    assert.deepEqual(
        result.sources.find(source => source.sourceId === 'javascript'),
        {
            sourceId: 'javascript',
            instanceId: 'javascript.0',
            coverage: 'partial',
            diagnostics: ['dynamic-target-usage'],
        },
    );
    assert.deepEqual(
        result.items.map(item => [item.targetId, item.status]),
        [
            ['alias.0.live', 'used'],
            ['alias.0.target', 'not-referenced'],
        ],
    );
    assert.deepEqual(
        result.items.find(item => item.targetId === 'alias.0.live')?.references.map(reference => reference.sourceId),
        ['javascript'],
    );
    await service.stop();
});

void test('target usage reports no found reference for unmatched objects when source coverage is partial', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-target-usage-partial-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const partialSource: Source = {
        id: 'fixture',
        async *collect() {
            yield {
                instanceId: 'fixture.0',
                coverage: 'partial',
                candidates: [usageCandidate('alias.0.found', 5)],
                diagnostics: [{ code: 'fixture-limit' }],
            };
        },
    };
    const target = { _id: 'alias.0.target', type: 'state' } as unknown as ioBroker.Object;
    const foundTarget = { _id: 'alias.0.found', type: 'state' } as unknown as ioBroker.Object;
    const service = new ScanService(
        new Storage(directory),
        [partialSource],
        signal => ({
            ...context(signal),
            async objects(type, prefix) {
                const targets = [target, foundTarget];
                return type === 'state' ? targets.filter(item => item._id.startsWith(prefix)) : [];
            },
        }),
        async () => undefined,
    );

    const result = (await request(service, 'targetUsage')) as {
        coverage: string;
        diagnostics: string[];
        items: { targetId: string; status: string }[];
    };
    assert.equal(result.coverage, 'partial');
    assert.ok(result.diagnostics.includes('source-coverage-incomplete'));
    assert.deepEqual(result.items, [
        {
            targetId: 'alias.0.found',
            family: 'alias',
            status: 'used',
            references: [
                { sourceId: 'fixture', instanceId: 'fixture.0', location: { objectId: 'script.js.fixture', line: 5 } },
            ],
            referenceCount: 1,
        },
        { targetId: 'alias.0.target', family: 'alias', status: 'not-referenced', references: [], referenceCount: 0 },
    ]);
    await service.stop();
});

void test('target usage includes more than the former per-family state limit', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-target-usage-expanded-limit-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const source: Source = {
        id: 'fixture',
        async *collect() {
            yield { instanceId: 'fixture.0', coverage: 'complete', candidates: [], diagnostics: [] };
        },
    };
    const targets = Array.from(
        { length: 695 },
        (_, index) => ({ _id: `alias.0.target${index}`, type: 'state' }) as unknown as ioBroker.Object,
    );
    const service = new ScanService(
        new Storage(directory),
        [source],
        signal => ({
            ...context(signal),
            async objects(type, prefix) {
                return type === 'state' && prefix === 'alias.0.' ? targets : [];
            },
        }),
        async () => undefined,
    );

    const result = (await request(service, 'targetUsage')) as {
        coverage: string;
        families: { alias: { coverage: string; diagnostics: string[] } };
        items: { status: string }[];
    };
    assert.equal(result.coverage, 'complete');
    assert.equal(result.families.alias.coverage, 'complete');
    assert.deepEqual(result.families.alias.diagnostics, []);
    assert.equal(result.items.length, 695);
    assert.ok(result.items.every(item => item.status === 'not-referenced'));
    await service.stop();
});

void test('target usage keeps returned states checkable and isolates per-family list limits', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-target-usage-limit-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const source: Source = {
        id: 'fixture',
        async *collect() {
            yield { instanceId: 'fixture.0', coverage: 'complete', candidates: [], diagnostics: [] };
        },
    };
    const targets = [
        ...Array.from(
            { length: 2001 },
            (_, index) => ({ _id: `alias.0.target${index}`, type: 'state' }) as unknown as ioBroker.Object,
        ),
        { _id: '0_userdata.0.independent', type: 'state' } as unknown as ioBroker.Object,
    ];
    const service = new ScanService(
        new Storage(directory),
        [source],
        signal => ({
            ...context(signal),
            async objects(type, prefix) {
                return type === 'state' ? targets.filter(target => target._id.startsWith(prefix)) : [];
            },
        }),
        async () => undefined,
    );

    const result = (await request(service, 'targetUsage')) as {
        coverage: string;
        families: { alias: { coverage: string }; 'user-data': { coverage: string } };
        items: { targetId: string; status: string }[];
    };
    assert.equal(result.coverage, 'partial');
    assert.equal(result.families.alias.coverage, 'partial');
    assert.equal(result.families['user-data'].coverage, 'complete');
    assert.equal(result.items.length, 2001);
    assert.ok(result.items.every(item => item.status === 'not-referenced'));
    assert.ok(result.items.some(item => item.targetId === '0_userdata.0.independent'));
    await service.stop();
});

void test('exposes found object types and keeps saved reports backward-compatible', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-type-conflict-'));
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
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-sort-'));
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
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-outcome-filter-'));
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
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-source-line-'));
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
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-alias-repair-'));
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
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-unconfigured-alias-'));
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
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-stop-'));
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
