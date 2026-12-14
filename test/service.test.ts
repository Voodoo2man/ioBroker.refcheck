import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import type { Candidate, Finding, ScanContext, Source } from '../src/model';
import { aliasSource } from '../src/sources/alias';
import { javascriptSource } from '../src/sources/javascript';
import { scenesSource } from '../src/sources/scenes';
import { scan } from '../src/scan';
import { platformContext } from '../src/scan-context';
import { EnumMemberChangedError, removeEnumMemberSafely } from '../src/enum-members';
import { validHistoryReasons } from '../src/history-diagnostics';
import { counts, RequestError, ScanService } from '../src/service';
import { Storage, type HistoryItem, type Snapshot } from '../src/storage';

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

void test('setScanScope persists excluded instances and JavaScript branch rules', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-scan-scope-service-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const storage = new Storage(directory);
    const service = new ScanService(storage, [], context, async () => undefined);
    const scope = {
        excludedInstances: ['javascript.0'],
        excludedScripts: { 'javascript.0': ['script.js.global'] },
        includedScripts: {
            'javascript.0': ['script.js.global.shared'],
            'alias.0': [],
            'alexa2.0': [],
        },
    };

    assert.deepEqual(await request(service, 'setScanScope', { scope }), scope);
    const loaded = (await request(service, 'scanScope')) as { scope: unknown };
    assert.deepEqual(loaded.scope, scope);
    await service.stop();
});

void test('ignored findings do not contribute to active issue or hint totals', () => {
    const finding = (key: string, outcome: Finding['outcome']): Finding => ({
        sourceId: 'fixture',
        instanceId: 'fixture.0',
        targetId: outcome === 'dynamic' ? '' : 'state.0.missing',
        expected: ['state'],
        usage: 'read',
        kind: outcome,
        location: {},
        key,
        outcome,
    });
    const report = {
        id: 'report',
        startedAt: 1,
        finishedAt: 2,
        coverage: 'complete',
        sources: [],
        findings: [
            finding('ignored-issue', 'missing'),
            finding('ignored-hint', 'dynamic'),
            finding('active-issue', 'missing'),
            { ...finding('stale-issue', 'missing'), stale: true },
            { ...finding('stale-hint', 'dynamic'), stale: true },
        ],
    } satisfies NonNullable<Snapshot['report']>;

    assert.deepEqual(counts({ version: 1, report, history: [], ignored: ['ignored-issue', 'ignored-hint'] }), {
        findings: 1,
        hints: 0,
    });
});

async function complete(service: ScanService): Promise<void> {
    for (let attempts = 0; attempts < 200 && service.state === 'running'; attempts++) {
        await wait(5);
    }
    assert.notEqual(service.state, 'running');
}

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

type BatchAliasInput = {
    aliasId: string;
    targetId: string;
    aliasIdValue?: unknown;
    enabled?: boolean;
    unconfigured?: boolean;
};

function batchAliasDeletionFixture(
    directory: string,
    options: {
        aliases?: BatchAliasInput[];
        lookupFailure?: boolean;
        deleteFailureAt?: number;
        referenceAfterFirstDelete?: string;
        targetAppearsOnCheck?: number;
        crossReference?: boolean;
        pauseSecondReferenceCheck?: () => Promise<void>;
    } = {},
): {
    service: ScanService;
    storage: Storage;
    aliases: Map<string, ioBroker.Object | null>;
    targets: Map<string, ioBroker.Object>;
    deleteAttempts: number;
    referenceChecks: number;
    addReference: (aliasId: string) => void;
} {
    const inputs = options.aliases ?? [{ aliasId: 'alias.0.room.lamp', targetId: 'device.0.missing' }];
    const aliases = new Map<string, ioBroker.Object | null>();
    const targets = new Map<string, ioBroker.Object>();
    for (const input of inputs) {
        aliases.set(input.aliasId, {
            _id: input.aliasId,
            type: 'state',
            common: {
                name: input.aliasId,
                enabled: input.enabled ?? true,
                custom: { 'refcheck.0': { enabled: true, note: 'preserve custom metadata' } },
                ...(input.unconfigured ? {} : { alias: { id: input.aliasIdValue ?? input.targetId } }),
            },
            native: { retained: true },
        } as unknown as ioBroker.Object);
    }
    let deleteAttempts = 0;
    let referenceChecks = 0;
    const extraReferences: string[] = [];
    const aliasIds = new Set(inputs.map(input => input.aliasId));
    const storage = new Storage(directory);
    const scanContext = (signal: AbortSignal): ScanContext => ({
        ...context(signal),
        async objects(type, prefix) {
            return type === 'state' && prefix === 'alias.0.'
                ? [...aliases.values()].filter((object): object is ioBroker.Object => !!object)
                : [];
        },
        async allObjects() {
            referenceChecks++;
            if (referenceChecks === 2 && options.pauseSecondReferenceCheck) {
                await options.pauseSecondReferenceCheck();
            }
            if (referenceChecks === options.targetAppearsOnCheck) {
                targets.set(inputs[0].targetId, {
                    _id: inputs[0].targetId,
                    type: 'state',
                    common: {},
                    native: {},
                } as ioBroker.Object);
            }
            return {
                complete: true,
                objects: [
                    ...[...inputs.map(input => input.aliasId), ...extraReferences].map((aliasId, index) => ({
                        _id: `script.js.fixture.${index}`,
                        type: 'script',
                        common: { refs: [aliasId] },
                        native: {},
                    })),
                    ...(options.crossReference && aliases.get(inputs[0].aliasId)
                        ? [{ _id: inputs[0].aliasId, type: 'state', common: { refs: [inputs[1].aliasId] }, native: {} }]
                        : []),
                ] as unknown as ioBroker.Object[],
            };
        },
        async object(id) {
            return aliases.get(id) ?? targets.get(id) ?? null;
        },
    });
    const referenceSource: Source = {
        id: 'fixture-reference',
        async *collect() {
            yield {
                instanceId: 'fixture-reference.0',
                coverage: 'complete',
                candidates: inputs.map((input, index) => ({
                    sourceId: 'fixture-reference',
                    instanceId: 'fixture-reference.0',
                    targetId: input.aliasId,
                    expected: ['state'] as const,
                    usage: 'read' as const,
                    kind: 'literal',
                    location: { objectId: `script.js.consumer.${index}`, line: index + 1 },
                })),
                diagnostics: [],
            };
        },
    };
    const service = new ScanService(
        storage,
        [aliasSource, referenceSource],
        scanContext,
        async () => undefined,
        undefined,
        undefined,
        {
            instanceId: 'refcheck.0',
            getObject: async (id, user) => {
                assert.equal(user, 'system.user.admin');
                if (options.lookupFailure) {
                    throw new Error('ACL denied');
                }
                return aliases.get(id) ?? targets.get(id) ?? null;
            },
            deleteObject: async (id, user) => {
                assert.equal(user, 'system.user.admin');
                assert.equal(aliasIds.has(id), true, 'only a selected alias ID may be deleted');
                deleteAttempts++;
                if (options.deleteFailureAt === deleteAttempts) {
                    throw new Error('delete failed');
                }
                aliases.set(id, null);
                if (deleteAttempts === 1 && options.referenceAfterFirstDelete) {
                    extraReferences.push(options.referenceAfterFirstDelete);
                }
            },
        },
    );
    return {
        service,
        storage,
        aliases,
        targets,
        addReference: aliasId => extraReferences.push(aliasId),
        get deleteAttempts() {
            return deleteAttempts;
        },
        get referenceChecks() {
            return referenceChecks;
        },
    };
}

const batchAuthorization = { user: 'system.user.admin', instanceId: 'refcheck.0' };

void test('deletes selected simple missing aliases only after a private Admin-importable backup and reports inbound references', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-alias-batch-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const fixture = batchAliasDeletionFixture(directory);
    fixture.service.start();
    await complete(fixture.service);
    const reportId = (fixture.service.status() as { report: { id: string } }).report.id;
    const finding = ((await request(fixture.service, 'findings')) as { items: { key: string }[] }).items[0];
    assert.ok(finding);
    const prepared = (await fixture.service.request(
        { version: 1, action: 'prepareAliasDeletion', reportId, keys: [finding.key] },
        batchAuthorization,
    )) as {
        preparationId: string;
        inboundCoverage: string;
        items: { aliasId: string; targetId: string; inbound: { count: number } }[];
        backup: { backupId: string; fileName: string; byteLength: number; ready: boolean };
    };
    assert.equal(prepared.inboundCoverage, 'partial');
    assert.equal(prepared.items[0].aliasId, 'alias.0.room.lamp');
    assert.equal(prepared.items[0].targetId, 'device.0.missing');
    assert.ok(prepared.items[0].inbound.count >= 2);
    assert.equal(prepared.backup.ready, true);
    assert.equal(fixture.deleteAttempts, 0);
    const backup = (await fixture.service.request(
        { version: 1, action: 'downloadAliasDeletionBackup', backupId: prepared.backup.backupId },
        batchAuthorization,
    )) as { contents: string; byteLength: number };
    assert.equal(backup.byteLength, prepared.backup.byteLength);
    const imported = JSON.parse(backup.contents) as Record<string, ioBroker.Object>;
    assert.deepEqual(Object.keys(imported), ['alias.0.room.lamp']);
    assert.equal(imported['alias.0.room.lamp'].common.name, 'alias.0.room.lamp');
    assert.deepEqual(imported['alias.0.room.lamp'].common.custom, {
        'refcheck.0': { enabled: true, note: 'preserve custom metadata' },
    });
    assert.equal(imported['alias.0.room.lamp'].native?.retained, true);

    const result = (await fixture.service.request(
        {
            version: 1,
            action: 'confirmAliasDeletion',
            preparationId: prepared.preparationId,
            confirmedCount: 1,
            riskAcknowledged: true,
        },
        batchAuthorization,
    )) as { outcomes: { aliasId: string; targetId: string; status: string }[]; followUpScan?: { scanId: string } };
    assert.deepEqual(result.outcomes, [
        { aliasId: 'alias.0.room.lamp', targetId: 'device.0.missing', status: 'deleted', reason: undefined },
    ]);
    assert.ok(result.followUpScan?.scanId);
    await complete(fixture.service);
    assert.equal(fixture.aliases.get('alias.0.room.lamp'), null);
    assert.equal(fixture.targets.has('device.0.missing'), false);
    assert.equal(fixture.deleteAttempts, 1);
    await fixture.service.stop();
});

void test('requires a new preparation when incoming alias references change', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-alias-inbound-change-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const fixture = batchAliasDeletionFixture(directory);
    fixture.service.start();
    await complete(fixture.service);
    const reportId = (fixture.service.status() as { report: { id: string } }).report.id;
    const finding = ((await request(fixture.service, 'findings')) as { items: { key: string }[] }).items[0];
    const prepared = (await fixture.service.request(
        { version: 1, action: 'prepareAliasDeletion', reportId, keys: [finding.key] },
        batchAuthorization,
    )) as { preparationId: string };
    fixture.addReference('alias.0.room.lamp');
    const result = (await fixture.service.request(
        {
            version: 1,
            action: 'confirmAliasDeletion',
            preparationId: prepared.preparationId,
            confirmedCount: 1,
            riskAcknowledged: true,
        },
        batchAuthorization,
    )) as { outcomes: { status: string; reason?: string }[]; followUpScan?: unknown };
    assert.equal(result.outcomes[0].reason, 'inbound-references-changed');
    assert.equal(result.outcomes[0].status, 'skipped');
    assert.equal(result.followUpScan, undefined);
    assert.equal(fixture.deleteAttempts, 0);
    assert.ok(fixture.aliases.get('alias.0.room.lamp'));
    await fixture.service.stop();
});

void test('checks all incoming references before each batch deletion', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-alias-batch-recheck-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const aliases = [
        { aliasId: 'alias.0.room.lamp1', targetId: 'device.0.missing1' },
        { aliasId: 'alias.0.room.lamp2', targetId: 'device.0.missing2' },
    ];
    const fixture = batchAliasDeletionFixture(directory, { aliases });
    fixture.service.start();
    await complete(fixture.service);
    const reportId = (fixture.service.status() as { report: { id: string } }).report.id;
    const findings = ((await request(fixture.service, 'findings')) as { items: { key: string }[] }).items;
    const prepare = async (): Promise<{ preparationId: string }> =>
        (await fixture.service.request(
            { version: 1, action: 'prepareAliasDeletion', reportId, keys: findings.map(item => item.key) },
            batchAuthorization,
        )) as { preparationId: string };
    const confirm = async (preparationId: string): Promise<{ outcomes: { reason?: string }[] }> =>
        (await fixture.service.request(
            { version: 1, action: 'confirmAliasDeletion', preparationId, confirmedCount: 2, riskAcknowledged: true },
            batchAuthorization,
        )) as { outcomes: { reason?: string }[] };
    const first = await prepare();
    fixture.addReference(aliases[1].aliasId);
    const changed = await confirm(first.preparationId);
    assert.equal(fixture.deleteAttempts, 0);
    assert.equal(changed.outcomes[0].reason, 'batch-stopped-after-reference-change');
    assert.equal(changed.outcomes[1].reason, 'inbound-references-changed');
    const second = await prepare();
    const before = fixture.referenceChecks;
    await confirm(second.preparationId);
    assert.equal(fixture.deleteAttempts, 2);
    assert.equal(fixture.referenceChecks - before, 2);
    await fixture.service.stop();
});

void test('stops a batch when a reference appears after an earlier deletion', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-alias-batch-race-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const aliases = [
        { aliasId: 'alias.0.room.lamp1', targetId: 'device.0.missing1' },
        { aliasId: 'alias.0.room.lamp2', targetId: 'device.0.missing2' },
    ];
    const fixture = batchAliasDeletionFixture(directory, { aliases, referenceAfterFirstDelete: aliases[1].aliasId });
    fixture.service.start();
    await complete(fixture.service);
    const reportId = (fixture.service.status() as { report: { id: string } }).report.id;
    const findings = ((await request(fixture.service, 'findings')) as { items: { key: string }[] }).items;
    const prepared = (await fixture.service.request(
        { version: 1, action: 'prepareAliasDeletion', reportId, keys: findings.map(item => item.key) },
        batchAuthorization,
    )) as { preparationId: string };
    const result = (await fixture.service.request(
        {
            version: 1,
            action: 'confirmAliasDeletion',
            preparationId: prepared.preparationId,
            confirmedCount: 2,
            riskAcknowledged: true,
        },
        batchAuthorization,
    )) as { outcomes: { status: string; reason?: string }[] };
    assert.equal(fixture.deleteAttempts, 1);
    assert.equal(result.outcomes[0].status, 'deleted');
    assert.equal(result.outcomes[1].reason, 'inbound-references-changed');
    assert.ok(fixture.aliases.get(aliases[1].aliasId));
    await fixture.service.stop();
});

void test('continues a batch when an earlier deleted alias was its own source of a reference', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-alias-cross-reference-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const aliases = [
        { aliasId: 'alias.0.room.lamp1', targetId: 'device.0.missing1' },
        { aliasId: 'alias.0.room.lamp2', targetId: 'device.0.missing2' },
    ];
    const fixture = batchAliasDeletionFixture(directory, { aliases, crossReference: true });
    fixture.service.start();
    await complete(fixture.service);
    const reportId = (fixture.service.status() as { report: { id: string } }).report.id;
    const findings = ((await request(fixture.service, 'findings')) as { items: { key: string }[] }).items;
    const prepared = (await fixture.service.request(
        { version: 1, action: 'prepareAliasDeletion', reportId, keys: findings.map(item => item.key) },
        batchAuthorization,
    )) as { preparationId: string };
    const result = (await fixture.service.request(
        {
            version: 1,
            action: 'confirmAliasDeletion',
            preparationId: prepared.preparationId,
            confirmedCount: 2,
            riskAcknowledged: true,
        },
        batchAuthorization,
    )) as { outcomes: { status: string }[] };
    assert.deepEqual(
        result.outcomes.map(item => item.status),
        ['deleted', 'deleted'],
    );
    await fixture.service.stop();
});

void test('rejects ignore changes while an alias deletion is being verified', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-alias-ignore-race-'));
    let entered!: () => void;
    const checkStarted = new Promise<void>(resolve => {
        entered = resolve;
    });
    let release!: () => void;
    const pending = new Promise<void>(resolve => {
        release = resolve;
    });
    const fixture = batchAliasDeletionFixture(directory, {
        pauseSecondReferenceCheck: () => {
            entered();
            return pending;
        },
    });
    t.after(async () => {
        // Confirmation can enqueue a scan. Drain that scan before removing its storage.
        await fixture.service.stop();
        await rm(directory, { recursive: true, force: true });
    });
    fixture.service.start();
    await complete(fixture.service);
    const reportId = (fixture.service.status() as { report: { id: string } }).report.id;
    const finding = ((await request(fixture.service, 'findings')) as { items: { key: string }[] }).items[0];
    const prepared = (await fixture.service.request(
        { version: 1, action: 'prepareAliasDeletion', reportId, keys: [finding.key] },
        batchAuthorization,
    )) as { preparationId: string };
    const confirming = fixture.service.request(
        {
            version: 1,
            action: 'confirmAliasDeletion',
            preparationId: prepared.preparationId,
            confirmedCount: 1,
            riskAcknowledged: true,
        },
        batchAuthorization,
    );
    try {
        await Promise.race([
            checkStarted,
            confirming.then(() => assert.fail('Alias confirmation finished before the reference check paused')),
        ]);
        await assert.rejects(
            request(fixture.service, 'ignore', { key: finding.key, ignored: true }),
            /alias deletion is running/i,
        );
    } finally {
        release();
        await confirming;
    }
    assert.equal(fixture.deleteAttempts, 1);
    await complete(fixture.service);
});

void test('does not delete an alias when its target appears during the reference check', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-alias-target-race-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const fixture = batchAliasDeletionFixture(directory, { targetAppearsOnCheck: 2 });
    fixture.service.start();
    await complete(fixture.service);
    const reportId = (fixture.service.status() as { report: { id: string } }).report.id;
    const finding = ((await request(fixture.service, 'findings')) as { items: { key: string }[] }).items[0];
    const prepared = (await fixture.service.request(
        { version: 1, action: 'prepareAliasDeletion', reportId, keys: [finding.key] },
        batchAuthorization,
    )) as { preparationId: string };
    const result = (await fixture.service.request(
        {
            version: 1,
            action: 'confirmAliasDeletion',
            preparationId: prepared.preparationId,
            confirmedCount: 1,
            riskAcknowledged: true,
        },
        batchAuthorization,
    )) as { outcomes: { reason?: string }[] };
    assert.equal(result.outcomes[0].reason, 'target-present');
    assert.equal(fixture.deleteAttempts, 0);
    await fixture.service.stop();
});

void test('refuses batch deletion when the recovery backup is no longer private and verified', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-alias-batch-backup-changed-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const fixture = batchAliasDeletionFixture(directory);
    fixture.service.start();
    await complete(fixture.service);
    const reportId = (fixture.service.status() as { report: { id: string } }).report.id;
    const finding = ((await request(fixture.service, 'findings')) as { items: { key: string }[] }).items[0];
    assert.ok(finding);
    const prepared = (await fixture.service.request(
        { version: 1, action: 'prepareAliasDeletion', reportId, keys: [finding.key] },
        batchAuthorization,
    )) as { preparationId: string };
    fixture.storage.readAliasDeletionBackup = async () => {
        throw new Error('Backup ACL or contents changed');
    };

    const result = (await fixture.service.request(
        {
            version: 1,
            action: 'confirmAliasDeletion',
            preparationId: prepared.preparationId,
            confirmedCount: 1,
            riskAcknowledged: true,
        },
        batchAuthorization,
    )) as { outcomes: { status: string; reason?: string }[]; followUpScan?: unknown };

    assert.deepEqual(result.outcomes, [
        {
            aliasId: 'alias.0.room.lamp',
            targetId: 'device.0.missing',
            status: 'failed',
            reason: 'backup-not-verified',
        },
    ]);
    assert.equal(result.followUpScan, undefined);
    assert.equal(fixture.deleteAttempts, 0);
    assert.notEqual(fixture.aliases.get('alias.0.room.lamp'), null);
    await fixture.service.stop();
});

void test('batch deletion accepts safe alias IDs with internal ASCII spaces through preparation and confirmation', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-alias-batch-spaces-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const aliasId = 'alias.0.Sensoren.Bewegungsmelder.Katzenklo Bewegungsmelder.occupancy_timeout';
    const fixture = batchAliasDeletionFixture(directory, {
        aliases: [{ aliasId, targetId: 'device.0.missing' }],
    });
    fixture.service.start();
    await complete(fixture.service);
    const report = fixture.storage.current.report;
    assert.ok(report);
    const finding = report.findings.find(item => item.location.objectId === aliasId);
    assert.ok(finding);

    const candidates = (await request(fixture.service, 'aliasDeletionCandidates', { reportId: report.id })) as {
        eligibleCount: number;
        eligibleKeys: string[];
    };
    assert.equal(candidates.eligibleCount, 1);
    assert.deepEqual(candidates.eligibleKeys, [finding.key]);

    const prepared = (await fixture.service.request(
        { version: 1, action: 'prepareAliasDeletion', reportId: report.id, keys: [finding.key] },
        batchAuthorization,
    )) as { preparationId: string; count: number; items: { aliasId: string }[]; backup: { ready: boolean } };
    assert.equal(prepared.count, 1);
    assert.deepEqual(
        prepared.items.map(item => item.aliasId),
        [aliasId],
    );
    assert.equal(prepared.backup.ready, true);

    const result = (await fixture.service.request(
        {
            version: 1,
            action: 'confirmAliasDeletion',
            preparationId: prepared.preparationId,
            confirmedCount: 1,
            riskAcknowledged: true,
        },
        batchAuthorization,
    )) as { outcomes: { aliasId: string; status: string }[] };
    assert.deepEqual(result.outcomes, [
        { aliasId, targetId: 'device.0.missing', status: 'deleted', reason: undefined },
    ]);
    await complete(fixture.service);
    assert.equal(fixture.aliases.get(aliasId), null);
    assert.equal(fixture.deleteAttempts, 1);
    await fixture.service.stop();
});

void test('batch deletion prepares and deletes an individually deletable unconfigured alias', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-alias-batch-unconfigured-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const aliasId = 'alias.0.unconfigured';
    const fixture = batchAliasDeletionFixture(directory, {
        aliases: [{ aliasId, targetId: '', unconfigured: true }],
    });
    fixture.service.start();
    await complete(fixture.service);
    const report = fixture.storage.current.report;
    assert.ok(report);
    const finding = report.findings.find(item => item.location.objectId === aliasId);
    assert.ok(finding);
    assert.equal(finding.kind, 'alias-target-unconfigured');
    assert.equal(finding.outcome, 'invalid');
    assert.equal(finding.targetId, '');

    const candidates = (await request(fixture.service, 'aliasDeletionCandidates', { reportId: report.id })) as {
        eligibleCount: number;
        eligibleKeys: string[];
    };
    assert.equal(candidates.eligibleCount, 1);
    assert.deepEqual(candidates.eligibleKeys, [finding.key]);
    const prepared = (await fixture.service.request(
        { version: 1, action: 'prepareAliasDeletion', reportId: report.id, keys: [finding.key] },
        batchAuthorization,
    )) as { preparationId: string; count: number; backup: { backupId: string; ready: boolean } };
    assert.equal(prepared.count, 1);
    assert.equal(prepared.backup.ready, true);
    const backup = (await fixture.service.request(
        { version: 1, action: 'downloadAliasDeletionBackup', backupId: prepared.backup.backupId },
        batchAuthorization,
    )) as { contents: string };
    assert.deepEqual(Object.keys(JSON.parse(backup.contents)), [aliasId]);
    assert.equal(fixture.deleteAttempts, 0);

    const result = (await fixture.service.request(
        {
            version: 1,
            action: 'confirmAliasDeletion',
            preparationId: prepared.preparationId,
            confirmedCount: 1,
            riskAcknowledged: true,
        },
        batchAuthorization,
    )) as { outcomes: { aliasId: string; targetId: string; status: string }[]; followUpScan?: { scanId: string } };
    assert.deepEqual(result.outcomes, [{ aliasId, targetId: '', status: 'deleted', reason: undefined }]);
    assert.ok(result.followUpScan?.scanId);
    await complete(fixture.service);
    assert.equal(fixture.aliases.get(aliasId), null);
    assert.equal(fixture.deleteAttempts, 1);
    await fixture.service.stop();
});

void test('deduplicates duplicate findings for one alias and rejects conflicting target evidence', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-alias-batch-deduplicate-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const fixture = batchAliasDeletionFixture(directory);
    fixture.service.start();
    await complete(fixture.service);
    const report = fixture.storage.current.report;
    assert.ok(report);
    const finding = report.findings[0];
    assert.ok(finding);
    const duplicate = { ...finding, key: 'f'.repeat(64) };
    report.findings.push(duplicate);

    const candidates = (await request(fixture.service, 'aliasDeletionCandidates', { reportId: report.id })) as {
        eligibleCount: number;
        eligibleKeys: string[];
    };
    assert.equal(candidates.eligibleCount, 1);
    assert.deepEqual(candidates.eligibleKeys, [finding.key]);
    const prepared = (await fixture.service.request(
        { version: 1, action: 'prepareAliasDeletion', reportId: report.id, keys: [finding.key, duplicate.key] },
        batchAuthorization,
    )) as { preparationId: string; count: number };
    assert.equal(prepared.count, 1);
    const result = (await fixture.service.request(
        {
            version: 1,
            action: 'confirmAliasDeletion',
            preparationId: prepared.preparationId,
            confirmedCount: 1,
            riskAcknowledged: true,
        },
        batchAuthorization,
    )) as { outcomes: { aliasId: string; status: string }[] };
    assert.deepEqual(
        result.outcomes.map(outcome => [outcome.aliasId, outcome.status]),
        [['alias.0.room.lamp', 'deleted']],
    );
    assert.equal(fixture.deleteAttempts, 1);
    await complete(fixture.service);
    await fixture.service.stop();

    const conflictDirectory = await mkdtemp(join(testTempRoot, 'refcheck-alias-batch-conflicting-'));
    t.after(() => rm(conflictDirectory, { recursive: true, force: true }));
    const conflictFixture = batchAliasDeletionFixture(conflictDirectory);
    conflictFixture.service.start();
    await complete(conflictFixture.service);
    const conflictReport = conflictFixture.storage.current.report;
    assert.ok(conflictReport);
    const original = conflictReport.findings[0];
    assert.ok(original);
    const conflicting = { ...original, key: 'e'.repeat(64), targetId: 'device.0.other-missing' };
    conflictReport.findings.push(conflicting);

    const conflictingCandidates = (await request(conflictFixture.service, 'aliasDeletionCandidates', {
        reportId: conflictReport.id,
    })) as { eligibleCount: number };
    assert.equal(conflictingCandidates.eligibleCount, 0);
    await assert.rejects(
        conflictFixture.service.request(
            {
                version: 1,
                action: 'prepareAliasDeletion',
                reportId: conflictReport.id,
                keys: [original.key, conflicting.key],
            },
            batchAuthorization,
        ),
        RequestError,
    );
    assert.equal(conflictFixture.deleteAttempts, 0);
    await conflictFixture.service.stop();
});

void test('select-all candidate lookup covers filtered findings beyond the current findings page and enforces the batch bound', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-alias-batch-pages-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const aliases = Array.from({ length: 26 }, (_, index) => ({
        aliasId: `alias.0.room.lamp${index}`,
        targetId: `device.0.missing${index}`,
    }));
    const fixture = batchAliasDeletionFixture(directory, { aliases });
    fixture.service.start();
    await complete(fixture.service);
    const reportId = (fixture.service.status() as { report: { id: string } }).report.id;
    const candidates = (await request(fixture.service, 'aliasDeletionCandidates', {
        reportId,
        offset: 0,
        limit: 1,
        sourceId: 'alias',
        status: 'active',
        outcomes: ['missing'],
    })) as { eligibleCount: number; eligibleKeys: string[]; selectAllAcrossFilter: boolean };
    assert.equal(candidates.eligibleCount, 26);
    assert.equal(candidates.eligibleKeys.length, 25);
    assert.equal(candidates.selectAllAcrossFilter, false);
    const findings = (await request(fixture.service, 'findings', {
        reportId,
        sourceId: 'alias',
        status: 'active',
        outcomes: ['missing'],
        limit: 100,
    })) as { items: { key: string }[] };
    assert.deepEqual(
        candidates.eligibleKeys,
        findings.items.slice(0, 25).map(finding => finding.key),
    );
    await fixture.service.stop();
});

void test('fails closed on ineligible findings, manipulated keys, invalid counts, and lookup or backup failures', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-alias-batch-deny-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const cases: BatchAliasInput[] = [
        {
            aliasId: 'alias.0.directional',
            targetId: 'device.0.missing-read',
            aliasIdValue: { read: 'device.0.missing-read', write: 'device.0.present' },
        },
        { aliasId: 'alias.0.cycle', targetId: 'alias.0.other' },
        { aliasId: 'alias.0.inactive', targetId: 'device.0.missing-inactive', enabled: false },
    ];
    const fixture = batchAliasDeletionFixture(directory, { aliases: cases });
    fixture.targets.set('device.0.present', {
        _id: 'device.0.present',
        type: 'state',
        common: {},
        native: {},
    } as unknown as ioBroker.Object);
    fixture.service.start();
    await complete(fixture.service);
    const reportId = (fixture.service.status() as { report: { id: string } }).report.id;
    const findings = ((await request(fixture.service, 'findings')) as { items: { key: string; targetId: string }[] })
        .items;
    assert.ok(findings.length >= 3);
    const candidateKeys = (await request(fixture.service, 'aliasDeletionCandidates', { reportId })) as {
        eligibleKeys: string[];
        eligibleCount: number;
    };
    assert.equal(candidateKeys.eligibleCount, 2);
    await assert.rejects(
        fixture.service.request(
            { version: 1, action: 'prepareAliasDeletion', reportId, keys: ['a'.repeat(64)] },
            batchAuthorization,
        ),
        RequestError,
    );
    await assert.rejects(
        fixture.service.request({ version: 1, action: 'prepareAliasDeletion', reportId, keys: [] }, batchAuthorization),
        RequestError,
    );
    const validDirectory = await mkdtemp(join(testTempRoot, 'refcheck-alias-batch-lookup-fail-'));
    t.after(() => rm(validDirectory, { recursive: true, force: true }));
    const lookupFailure = batchAliasDeletionFixture(validDirectory, { lookupFailure: true });
    lookupFailure.service.start();
    await complete(lookupFailure.service);
    const lookupReportId = (lookupFailure.service.status() as { report: { id: string } }).report.id;
    const validFinding = ((await request(lookupFailure.service, 'findings')) as { items: { key: string }[] }).items[0];
    await assert.rejects(
        lookupFailure.service.request(
            { version: 1, action: 'prepareAliasDeletion', reportId: lookupReportId, keys: [validFinding.key] },
            batchAuthorization,
        ),
        RequestError,
    );
    assert.equal(lookupFailure.deleteAttempts, 0);
    await lookupFailure.service.stop();

    const backupFailureDirectory = await mkdtemp(join(testTempRoot, 'refcheck-alias-batch-backup-fail-'));
    t.after(() => rm(backupFailureDirectory, { recursive: true, force: true }));
    const backupFailure = batchAliasDeletionFixture(backupFailureDirectory);
    backupFailure.service.start();
    await complete(backupFailure.service);
    const backupFailureReportId = (backupFailure.service.status() as { report: { id: string } }).report.id;
    const backupFailureFinding = ((await request(backupFailure.service, 'findings')) as { items: { key: string }[] })
        .items[0];
    backupFailure.storage.saveAliasDeletionBackup = async () => {
        throw new Error('disk full');
    };
    await assert.rejects(
        backupFailure.service.request(
            {
                version: 1,
                action: 'prepareAliasDeletion',
                reportId: backupFailureReportId,
                keys: [backupFailureFinding.key],
            },
            batchAuthorization,
        ),
        RequestError,
    );
    assert.equal(backupFailure.deleteAttempts, 0);
    await backupFailure.service.stop();
    await fixture.service.stop();
});

void test('does not delete changed aliases or repaired targets and consumes expired or replayed preparations', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-alias-batch-changed-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const fixture = batchAliasDeletionFixture(directory, {
        aliases: [
            { aliasId: 'alias.0.room.lamp', targetId: 'device.0.missing' },
            { aliasId: 'alias.0.room.fan', targetId: 'device.0.missing-fan' },
        ],
    });
    fixture.service.start();
    await complete(fixture.service);
    const reportId = (fixture.service.status() as { report: { id: string } }).report.id;
    const findings = ((await request(fixture.service, 'findings')) as { items: { key: string }[] }).items;
    const prepared = (await fixture.service.request(
        { version: 1, action: 'prepareAliasDeletion', reportId, keys: findings.map(item => item.key) },
        batchAuthorization,
    )) as { preparationId: string };
    const alias = fixture.aliases.get('alias.0.room.lamp')!;
    (alias.common as Record<string, unknown>).alias = { id: 'device.0.changed' };
    fixture.targets.set('device.0.missing-fan', {
        _id: 'device.0.missing-fan',
        type: 'state',
        common: {},
        native: {},
    } as unknown as ioBroker.Object);
    const result = (await fixture.service.request(
        {
            version: 1,
            action: 'confirmAliasDeletion',
            preparationId: prepared.preparationId,
            confirmedCount: 2,
            riskAcknowledged: true,
        },
        batchAuthorization,
    )) as { outcomes: { status: string; reason?: string }[]; followUpScan?: unknown };
    assert.deepEqual(
        result.outcomes.map(item => item.status),
        ['skipped', 'skipped'],
    );
    assert.equal(fixture.deleteAttempts, 0);
    assert.equal(result.followUpScan, undefined);
    await assert.rejects(
        fixture.service.request(
            {
                version: 1,
                action: 'confirmAliasDeletion',
                preparationId: prepared.preparationId,
                confirmedCount: 2,
                riskAcknowledged: true,
            },
            batchAuthorization,
        ),
        RequestError,
    );
    await fixture.service.stop();
});

void test('returns per-alias partial failures, enqueues one follow-up scan, and rejects concurrent confirmations', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-alias-batch-partial-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const aliases = [
        { aliasId: 'alias.0.room.lamp1', targetId: 'device.0.missing1' },
        { aliasId: 'alias.0.room.lamp2', targetId: 'device.0.missing2' },
    ];
    const fixture = batchAliasDeletionFixture(directory, { aliases, deleteFailureAt: 2 });
    fixture.service.start();
    await complete(fixture.service);
    const reportId = (fixture.service.status() as { report: { id: string } }).report.id;
    const findings = ((await request(fixture.service, 'findings')) as { items: { key: string }[] }).items;
    const prepared = (await fixture.service.request(
        { version: 1, action: 'prepareAliasDeletion', reportId, keys: findings.map(item => item.key) },
        batchAuthorization,
    )) as { preparationId: string };
    const outcomes = await Promise.allSettled([
        fixture.service.request(
            {
                version: 1,
                action: 'confirmAliasDeletion',
                preparationId: prepared.preparationId,
                confirmedCount: 2,
                riskAcknowledged: true,
            },
            batchAuthorization,
        ),
        fixture.service.request(
            {
                version: 1,
                action: 'confirmAliasDeletion',
                preparationId: prepared.preparationId,
                confirmedCount: 2,
                riskAcknowledged: true,
            },
            batchAuthorization,
        ),
    ]);
    const fulfilled = outcomes.find(item => item.status === 'fulfilled');
    assert.ok(fulfilled && fulfilled.status === 'fulfilled');
    const result = fulfilled.value as { outcomes: { status: string }[]; followUpScan?: { scanId: string } };
    assert.deepEqual(
        result.outcomes.map(item => item.status),
        ['deleted', 'failed'],
    );
    assert.ok(result.followUpScan?.scanId);
    assert.equal(outcomes.filter(item => item.status === 'rejected').length, 1);
    assert.equal(fixture.deleteAttempts, 2);
    await complete(fixture.service);
    await fixture.service.stop();
});

void test('expires preparations, rejects instance or user mismatches, and fails closed on concurrent scans', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-alias-batch-expiry-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const fixture = batchAliasDeletionFixture(directory);
    fixture.service.start();
    await complete(fixture.service);
    const reportId = (fixture.service.status() as { report: { id: string } }).report.id;
    const finding = ((await request(fixture.service, 'findings')) as { items: { key: string }[] }).items[0];
    const prepared = (await fixture.service.request(
        { version: 1, action: 'prepareAliasDeletion', reportId, keys: [finding.key] },
        batchAuthorization,
    )) as { preparationId: string };
    await assert.rejects(
        fixture.service.request(
            {
                version: 1,
                action: 'confirmAliasDeletion',
                preparationId: prepared.preparationId,
                confirmedCount: 1,
                riskAcknowledged: true,
            },
            { user: 'system.user.other', instanceId: 'refcheck.0' },
        ),
        RequestError,
    );
    await assert.rejects(
        fixture.service.request(
            {
                version: 1,
                action: 'confirmAliasDeletion',
                preparationId: prepared.preparationId,
                confirmedCount: 1,
                riskAcknowledged: true,
            },
            { user: 'system.user.admin', instanceId: 'refcheck.1' },
        ),
        RequestError,
    );
    const internal = fixture.service as unknown as {
        aliasDeletionPreparations: Map<string, { expiresAt: number }>;
    };
    internal.aliasDeletionPreparations.get(prepared.preparationId)!.expiresAt = Date.now() - 1;
    await assert.rejects(
        fixture.service.request(
            {
                version: 1,
                action: 'confirmAliasDeletion',
                preparationId: prepared.preparationId,
                confirmedCount: 1,
                riskAcknowledged: true,
            },
            batchAuthorization,
        ),
        RequestError,
    );
    assert.equal(fixture.deleteAttempts, 0);

    const fresh = (await fixture.service.request(
        { version: 1, action: 'prepareAliasDeletion', reportId, keys: [finding.key] },
        batchAuthorization,
    )) as { preparationId: string };
    fixture.service.start();
    await assert.rejects(
        fixture.service.request(
            {
                version: 1,
                action: 'confirmAliasDeletion',
                preparationId: fresh.preparationId,
                confirmedCount: 1,
                riskAcknowledged: true,
            },
            batchAuthorization,
        ),
        RequestError,
    );
    assert.equal(fixture.deleteAttempts, 0);
    await complete(fixture.service);
    await fixture.service.stop();
});

void test('fails closed when an authorized client uses the legacy individual alias deletion action', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-alias-delete-legacy-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const fixture = batchAliasDeletionFixture(directory);
    fixture.service.start();
    await complete(fixture.service);
    const reportId = (fixture.service.status() as { report: { id: string } }).report.id;
    const finding = ((await request(fixture.service, 'findings')) as { items: { key: string }[] }).items[0];
    assert.ok(finding);

    await assert.rejects(
        fixture.service.request({ version: 1, action: 'removeAlias', key: finding.key, reportId }, batchAuthorization),
        (error: Error) => {
            assert.ok(error instanceof RequestError);
            assert.match(error.message, /verified preparation and confirmation/u);
            return true;
        },
    );
    assert.equal(fixture.deleteAttempts, 0);
    assert.notEqual(fixture.aliases.get('alias.0.room.lamp'), null);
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

void test('ignores legacy custom profiles and rejects profile API requests', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-legacy-profiles-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    await writeFile(
        join(directory, 'refcheck-v1.json'),
        JSON.stringify({
            version: 1,
            history: [],
            custom: [{ profile: { id: 'legacy', adapter: 'samplelamp' }, enabled: true }],
            ignored: [],
        }),
    );
    const store = new Storage(directory);
    await store.load();
    assert.deepEqual(store.current, { version: 1, history: [], ignored: [] });

    const service = new ScanService(store, [], context, async () => undefined);
    for (const action of ['profiles', 'importProfile', 'setProfile', 'removeProfile']) {
        await assert.rejects(request(service, action), RequestError);
    }
    await service.stop();
});

void test('persists ignore decisions and reports across restart without profile imports', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-service-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const store = new Storage(directory);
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
                        targetId: 'samplelamp.0.missing',
                        expected: ['state'],
                        usage: 'read',
                        kind: 'literal',
                        location: { objectId: 'fixture.0.config', path: ['native', 'primaryState'] },
                    },
                ],
                diagnostics: [],
            };
        },
    };
    const service = new ScanService(store, [builtIn], context, async () => undefined);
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

void test('logs exclusions and other partial reasons at appropriate levels after saving', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-scan-log-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    let diagnostics = [{ code: 'scripts-excluded' }];
    const source: Source = {
        id: 'fixture',
        async *collect() {
            yield {
                instanceId: 'fixture.0',
                coverage: diagnostics.length ? 'partial' : 'complete',
                candidates: [],
                diagnostics,
            };
        },
    };
    const store = new Storage(directory);
    const warnings: string[] = [];
    const infos: string[] = [];
    const service = new ScanService(
        store,
        [source],
        context,
        async () => undefined,
        undefined,
        undefined,
        undefined,
        message => {
            assert.equal(store.current.report?.coverage, 'partial');
            warnings.push(message);
        },
        message => {
            assert.equal(store.current.report?.coverage, 'partial');
            infos.push(message);
        },
    );
    service.start();
    await complete(service);
    assert.equal(warnings.length, 0);
    assert.match(infos[0], /fixture\.0.*scripts-excluded/);
    diagnostics = [{ code: 'scripts-excluded' }, { code: 'source-read-failed' }];
    service.start();
    await complete(service);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /source-read-failed/);
    assert.doesNotMatch(warnings[0], /scripts-excluded/);
    assert.equal(infos.length, 2);
    diagnostics = [];
    service.start();
    await complete(service);
    assert.equal(store.current.report?.coverage, 'complete');
    assert.equal(warnings.length, 1);
    assert.equal(infos.length, 2);
    await service.stop();
});

void test('preserves ignored JavaScript findings across comment-only line shifts', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-ignore-lines-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    let line = 1;
    const source: Source = {
        id: 'javascript',
        async *collect() {
            yield {
                instanceId: 'javascript.0',
                coverage: 'complete',
                diagnostics: [],
                candidates: [
                    {
                        sourceId: 'javascript',
                        instanceId: 'javascript.0',
                        targetId: 'missing.0.value',
                        expected: ['state'],
                        usage: 'read',
                        kind: 'getState',
                        location: { objectId: 'script.js.test', line, column: 1 },
                        identityContext: 'a'.repeat(64),
                    },
                ],
            };
        },
    };
    const store = new Storage(directory);
    const service = new ScanService(store, [source], context, async () => undefined);
    t.after(() => service.stop());
    service.start();
    await complete(service);
    const key = store.current.report!.findings[0].key;
    await request(service, 'ignore', { key, ignored: true });
    line++;
    service.start();
    await complete(service);
    assert.equal(store.current.report!.findings[0].key, key);
    assert.ok(store.current.ignored.includes(key));
    assert.equal(store.current.history[0].newCount, 0);
    assert.equal(store.current.history[0].resolvedCount, 0);
});

void test('migrates an ignored v0.0.7 finding when only another JavaScript script has incomplete coverage', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-ignore-partial-upgrade-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const store = new Storage(directory);
    const targetId = '0_userdata.0.missing';
    const scriptId = 'script.js.checked';
    const code = `getStateAsync("${targetId}");`;
    let scriptText = code;
    let otherScript = { source: '', protected: true };
    const instanceId = 'javascript.0';
    const script = (id: string, source: string, protectedScript: boolean): ioBroker.Object =>
        ({
            _id: id,
            type: 'script',
            common: { engine: `system.adapter.${instanceId}`, enabled: true, source, engineType: 'Javascript/js' },
            native: { protected: protectedScript },
        }) as unknown as ioBroker.Object;
    const instance = {
        _id: `system.adapter.${instanceId}`,
        type: 'instance',
        common: { enabled: true },
    } as unknown as ioBroker.Object;
    const makeContext = (signal: AbortSignal, partial = true): ScanContext => ({
        ...context(signal),
        objects: async type =>
            type === 'instance'
                ? [instance]
                : [
                      script(scriptId, scriptText, false),
                      ...(partial ? [script('script.js.other', otherScript.source, otherScript.protected)] : []),
                  ],
    });

    const baseline = await scan(makeContext(new AbortController().signal, false), [javascriptSource]);
    const finding = baseline.findings[0];
    const { identityContext: _identityContext, ...legacyFinding } = finding;
    const { sourceId, expected, usage, kind, location } = legacyFinding;
    // v0.0.7 hashed positions, and did not store an identity context or retained references.
    legacyFinding.key = createHash('sha256')
        .update(JSON.stringify([sourceId, instanceId, targetId, expected, usage, kind, location]))
        .digest('hex');
    const key = legacyFinding.key;

    const service = new ScanService(store, [javascriptSource], makeContext, async () => undefined);
    t.after(() => service.stop());
    for (const sample of [
        { source: '', protected: true },
        { source: 'getHistory("history.0", options, callback);', protected: false },
    ]) {
        otherScript = sample;
        await store.update(current => ({
            ...current,
            report: { ...baseline, findings: [legacyFinding] },
            ignored: [key],
        }));
        for (const [index, text] of [code, `// comment\n${code}`].entries()) {
            scriptText = text;
            service.start();
            await complete(service);
            assert.equal(store.current.report?.coverage, 'partial');
            assert.equal(store.current.report?.findings.length, 1, JSON.stringify(sample));
            assert.equal(store.current.report?.findings[0].key, key);
            assert.equal(store.current.report?.findings[0].location.line, index + 1);
            assert.equal(counts(store.current).findings, 0);
            const ignored = (await request(service, 'findings', { status: 'ignored' })) as { total: number };
            assert.equal(ignored.total, 1);
        }
    }
});

void test('retains the previous report when ignored JavaScript identities exceed the safe limit', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-ignore-overflow-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    let targetExists = false;
    const source: Source = {
        id: 'javascript',
        async *collect() {
            yield {
                instanceId: 'javascript.0',
                coverage: 'complete',
                diagnostics: [],
                candidates: Array.from({ length: 2001 }, (_, index) => ({
                    sourceId: 'javascript',
                    instanceId: 'javascript.0',
                    targetId: 'missing.0.value',
                    expected: ['state'] as const,
                    usage: 'read' as const,
                    kind: 'getState',
                    location: { objectId: 'script.js.test', line: index + 1, column: 1 },
                    identityContext: 'a'.repeat(64),
                })),
            };
        },
    };
    const store = new Storage(directory);
    const errors: string[] = [];
    const service = new ScanService(
        store,
        [source],
        signal => ({
            ...context(signal),
            object: async () => (targetExists ? ({ type: 'state' } as ioBroker.Object) : null),
        }),
        async () => undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        message => errors.push(message),
    );
    t.after(() => service.stop());
    service.start();
    await complete(service);
    const previous = store.current.report!;
    const key = previous.findings[0].key;
    await request(service, 'ignore', { key, ignored: true });
    targetExists = true;
    service.start();
    await complete(service);
    assert.equal(service.state, 'error');
    assert.equal(store.current.report?.id, previous.id);
    assert.ok(store.current.ignored.includes(key));
    assert.match(errors[0], /2000-reference limit/);
    targetExists = false;
    service.start();
    await complete(service);
    assert.equal(store.current.report?.id, previous.id);
    assert.ok(store.current.report?.findings.some(item => item.key === key));
    assert.ok(store.current.ignored.includes(key));
});

void test('rejects ignore changes while a scan is running', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-ignore-running-'));
    let release!: () => void;
    let pause = false;
    const pending = new Promise<void>(resolve => {
        release = resolve;
    });
    const source: Source = {
        id: 'fixture',
        async *collect() {
            if (pause) {
                await pending;
            }
            yield {
                instanceId: 'fixture.0',
                coverage: 'complete',
                diagnostics: [],
                candidates: [
                    {
                        sourceId: 'fixture',
                        instanceId: 'fixture.0',
                        targetId: 'missing.id',
                        expected: ['state'],
                        usage: 'read',
                        kind: 'literal',
                        location: {},
                    },
                ],
            };
        },
    };
    const storage = new Storage(directory);
    const service = new ScanService(storage, [source], context, async () => undefined);
    t.after(async () => {
        release();
        await service.stop();
        await rm(directory, { recursive: true, force: true });
    });
    service.start();
    await complete(service);
    const key = storage.current.report!.findings[0].key;
    pause = true;
    service.start();
    await assert.rejects(request(service, 'ignore', { key, ignored: true }), /scan or alias deletion is running/i);
    release();
    await complete(service);
    await request(service, 'ignore', { key, ignored: true });
    assert.ok(storage.current.ignored.includes(key));
});

void test('on-demand target usage includes built-in sources without persisting scan data', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-target-usage-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const targets = ['alias.0.direct', 'alias.0.unused', '0_userdata.0.direct', '0_userdata.0.unused'].map(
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
    const store = new Storage(directory);
    const service = new ScanService(
        store,
        [builtIn],
        signal => ({
            ...context(signal),
            async objects(type, prefix) {
                return type === 'state' ? targets.filter(object => object._id.startsWith(prefix)) : [];
            },
        }),
        async () => undefined,
    );

    const result = (await request(service, 'targetUsage')) as {
        coverage: string;
        items: { targetId: string; status: string; references: { sourceId: string }[] }[];
    };
    assert.equal(result.coverage, 'complete');
    assert.deepEqual(
        result.items.map(item => [item.targetId, item.status]),
        [
            ['0_userdata.0.direct', 'used'],
            ['0_userdata.0.unused', 'not-referenced'],
            ['alias.0.direct', 'used'],
            ['alias.0.unused', 'not-referenced'],
        ],
    );
    assert.deepEqual(
        result.items.find(item => item.targetId === 'alias.0.direct')?.references.map(reference => reference.sourceId),
        ['fixture'],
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
    let collectionCount = 0;
    let sourceCandidates = [
        usageCandidate(targetId, 10),
        usageCandidate(targetId, 11),
        usageCandidate(targetId, 12),
        usageCandidate('alias.0.selected.child', 13),
    ];
    const source: Source = {
        id: 'fixture',
        async *collect() {
            collectionCount++;
            yield {
                instanceId: 'fixture.0',
                coverage: 'complete',
                candidates: sourceCandidates,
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
        reportId: string;
        items: { targetId: string; referenceCount: number; references: unknown[] }[];
    };
    const selected = summary.items.find(item => item.targetId === targetId)!;
    assert.equal(selected.referenceCount, 3);
    assert.equal(selected.references.length, 2);

    const firstPage = (await request(service, 'targetUsageReferences', {
        reportId: summary.reportId,
        targetId,
        offset: 0,
        limit: 2,
    })) as {
        reportId: string;
        maxOffset: number;
        coverage: string;
        referenceCount: number;
        references: { sourceId: string; instanceId: string; location: { line?: number } }[];
    };
    assert.equal(firstPage.reportId, summary.reportId);
    assert.equal(firstPage.maxOffset, 200_000);
    assert.equal(firstPage.coverage, 'complete');
    assert.equal(firstPage.referenceCount, 3);
    assert.deepEqual(
        firstPage.references.map(reference => [reference.sourceId, reference.instanceId, reference.location.line]),
        [
            ['fixture', 'fixture.0', 10],
            ['fixture', 'fixture.0', 11],
        ],
    );

    sourceCandidates = [usageCandidate(targetId, 99)];
    const lastPage = (await request(service, 'targetUsageReferences', {
        reportId: summary.reportId,
        targetId,
        offset: 2,
        limit: 2,
    })) as {
        referenceCount: number;
        references: { location: { line?: number } }[];
    };
    assert.equal(lastPage.referenceCount, 3);
    assert.deepEqual(
        lastPage.references.map(reference => reference.location.line),
        [12],
    );
    assert.equal(collectionCount, 2, 'later pages reuse the page-zero snapshot');

    const noReferences = (await request(service, 'targetUsageReferences', {
        reportId: summary.reportId,
        targetId: unusedId,
    })) as {
        coverage: string;
        referenceCount: number;
        references: unknown[];
    };
    assert.equal(noReferences.coverage, 'complete');
    assert.equal(noReferences.referenceCount, 0);
    assert.deepEqual(noReferences.references, []);
    assert.equal(collectionCount, 3);
    await assert.rejects(
        request(service, 'targetUsageReferences', { reportId: 'stale-report', targetId }),
        RequestError,
    );
    const refreshedSummary = (await request(service, 'targetUsage')) as { reportId: string };
    assert.notEqual(refreshedSummary.reportId, summary.reportId);
    await assert.rejects(
        request(service, 'targetUsageReferences', { reportId: summary.reportId, targetId }),
        RequestError,
    );
    await service.stop();
});

void test('expires cached target reference snapshots and requires a fresh first page', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-target-reference-expiry-'));
    let now = Date.now();
    t.mock.method(Date, 'now', () => now);
    const targetId = 'alias.0.target';
    const target = { _id: targetId, type: 'state' } as unknown as ioBroker.Object;
    let collectionCount = 0;
    const source: Source = {
        id: 'fixture',
        async *collect() {
            collectionCount++;
            yield {
                instanceId: 'fixture.0',
                coverage: 'complete',
                candidates: [usageCandidate(targetId, collectionCount)],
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

    const summary = (await request(service, 'targetUsage')) as { reportId: string };
    const firstPage = (await request(service, 'targetUsageReferences', {
        reportId: summary.reportId,
        targetId,
    })) as { referenceCount: number };
    assert.equal(firstPage.referenceCount, 1);
    assert.equal(collectionCount, 2);
    now += 120_001;
    await assert.rejects(
        request(service, 'targetUsageReferences', { reportId: summary.reportId, targetId, offset: 1 }),
        RequestError,
    );
    const freshPage = (await request(service, 'targetUsageReferences', {
        reportId: summary.reportId,
        targetId,
    })) as { references: { location: { line?: number } }[] };
    assert.equal(collectionCount, 3);
    assert.equal(freshPage.references[0]?.location.line, 3);
});

void test('bounds target reference snapshots across targets in one report', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-target-reference-cache-bound-'));
    const targetIds = Array.from({ length: 5 }, (_, index) => `alias.0.target${index}`);
    const targets = targetIds.map(id => ({ _id: id, type: 'state' }) as unknown as ioBroker.Object);
    const source: Source = {
        id: 'fixture',
        async *collect() {
            yield {
                instanceId: 'fixture.0',
                coverage: 'complete',
                candidates: targetIds.flatMap((id, index) => [
                    usageCandidate(id, index * 2 + 1),
                    usageCandidate(id, index * 2 + 2),
                ]),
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
    t.after(async () => {
        await service.stop();
        await rm(directory, { recursive: true, force: true });
    });

    const summary = (await request(service, 'targetUsage')) as { reportId: string };
    for (const targetId of targetIds) {
        await request(service, 'targetUsageReferences', { reportId: summary.reportId, targetId, limit: 1 });
    }
    await assert.rejects(
        request(service, 'targetUsageReferences', {
            reportId: summary.reportId,
            targetId: targetIds[0],
            offset: 1,
            limit: 1,
        }),
        RequestError,
    );
    const retainedPage = (await request(service, 'targetUsageReferences', {
        reportId: summary.reportId,
        targetId: targetIds.at(-1),
        offset: 1,
        limit: 1,
    })) as { references: { location: { line?: number } }[] };
    assert.equal(retainedPage.references[0]?.location.line, 10);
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
    const summary = (await request(service, 'targetUsage')) as { reportId: string };

    await assert.rejects(
        request(service, 'targetUsageReferences', { reportId: summary.reportId, targetId: 'alias.1.target' }),
        RequestError,
    );
    await assert.rejects(
        request(service, 'targetUsageReferences', { reportId: summary.reportId, targetId: 'alias.0.pattern*' }),
        RequestError,
    );
    await assert.rejects(
        request(service, 'targetUsageReferences', { reportId: summary.reportId, targetId, offset: -1 }),
        RequestError,
    );
    await assert.rejects(
        request(service, 'targetUsageReferences', { reportId: summary.reportId, targetId, offset: 200_001 }),
        RequestError,
    );
    await assert.rejects(
        request(service, 'targetUsageReferences', { reportId: summary.reportId, targetId, limit: 101 }),
        RequestError,
    );
    await assert.rejects(
        request(service, 'targetUsageReferences', { reportId: summary.reportId, targetId: 'alias.0.missing' }),
        RequestError,
    );

    const result = (await request(service, 'targetUsageReferences', { reportId: summary.reportId, targetId })) as {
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
            if (collectionCount === 2) {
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
    const summary = (await request(service, 'targetUsage')) as { reportId: string };
    const details = request(service, 'targetUsageReferences', { reportId: summary.reportId, targetId });
    await collectionStarted;
    await assert.rejects(
        request(service, 'targetUsageReferences', { reportId: summary.reportId, targetId }),
        RequestError,
    );
    const queued = service.start();
    assert.equal(queued.alreadyRunning, false);
    finishCollection();
    await details;
    await complete(service);
    assert.equal(collectionCount, 3);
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

void test('targetless dynamic candidates mark unmatched IDs unknown when coverage is incomplete', async t => {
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
        reportId: string;
        coverage: string;
        sources: { sourceId: string; coverage: string }[];
        items: { targetId: string; status: string }[];
    };
    assert.equal(result.coverage, 'partial');
    assert.equal(result.sources.find(entry => entry.sourceId === 'vis-2')?.coverage, 'partial');
    assert.deepEqual(
        result.items.map(item => [item.targetId, item.status]),
        [['0_userdata.0.target', 'unknown']],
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
        reportId: string;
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

    const detail = (await request(service, 'targetUsageReferences', {
        reportId: result.reportId,
        targetId: 'alias.0.room',
    })) as {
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

void test('includes manually created States across namespaces and validates custom-target details', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-target-usage-manual-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const target = {
        _id: 'javascript.0.manuallyCreated',
        type: 'state',
        common: { desc: 'Manually created' },
    } as unknown as ioBroker.Object;
    const ordinaryState = { _id: 'javascript.0.ordinary', type: 'state', common: {}, native: {} } as ioBroker.Object;
    const scene = {
        _id: 'scene.0.manual-target',
        type: 'state',
        common: { engine: 'system.adapter.scenes.0', enabled: true },
        native: { members: [{ id: target._id }] },
    } as unknown as ioBroker.Object;
    const sceneInstance = {
        _id: 'system.adapter.scenes.0',
        type: 'instance',
        common: { enabled: true },
        native: {},
    } as unknown as ioBroker.Object;
    const scanContext = (signal: AbortSignal): ScanContext => ({
        ...context(signal),
        async allObjects() {
            return { objects: [target, ordinaryState, scene, sceneInstance], complete: true };
        },
        async objects(type, prefix) {
            if (type === 'instance' && prefix === 'system.adapter.scenes.') {
                return [sceneInstance];
            }
            if (type === 'state' && prefix === 'scene.0.') {
                return [scene];
            }
            return [];
        },
        async object(id) {
            return [target, ordinaryState, scene, sceneInstance].find(object => object._id === id) ?? null;
        },
    });
    const service = new ScanService(new Storage(directory), [scenesSource], scanContext, async () => undefined);

    const result = (await request(service, 'targetUsage')) as {
        reportId: string;
        coverage: string;
        families: { 'custom-data': { coverage: string } };
        items: {
            targetId: string;
            family: string;
            status: string;
            references: { sourceId: string; location: { objectId?: string } }[];
        }[];
    };
    assert.equal(result.coverage, 'complete');
    assert.equal(result.families['custom-data'].coverage, 'complete');
    assert.deepEqual(
        result.items.map(item => [item.targetId, item.family, item.status]),
        [['javascript.0.manuallyCreated', 'custom-data', 'used']],
    );
    assert.equal(result.items[0].references[0].sourceId, 'object-configuration');
    assert.equal(result.items[0].references[0].location.objectId, scene._id);

    await assert.rejects(
        request(service, 'targetUsageReferences', { reportId: result.reportId, targetId: ordinaryState._id }),
        RequestError,
    );
    const detail = (await request(service, 'targetUsageReferences', {
        reportId: result.reportId,
        targetId: target._id,
    })) as {
        references: { sourceId: string }[];
    };
    assert.equal(detail.references[0].sourceId, 'object-configuration');
    await service.stop();
});

void test('custom data point object scans find references beyond 20,000 objects without partial coverage', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-target-usage-over-20000-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const targetId = 'javascript.0.manuallyCreatedAfterTwentyThousand';
    const reference = {
        _id: 'scene.0.manual-target',
        type: 'state',
        common: { linked: targetId },
        native: {},
    } as unknown as ioBroker.Object;
    const target = {
        _id: targetId,
        type: 'state',
        common: { desc: 'Manually created' },
        native: {},
    } as unknown as ioBroker.Object;
    const objects = [
        ...Array.from({ length: 20_000 }, (_, index) => ({ _id: `fixture.${index}`, type: 'state' })),
        reference,
        target,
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
        async object(id) {
            return id === targetId ? target : null;
        },
    });
    const service = new ScanService(new Storage(directory), [source], scanContext, async () => undefined);

    const result = (await request(service, 'targetUsage')) as {
        coverage: string;
        families: { 'custom-data': { coverage: string } };
        sources: { sourceId: string; coverage: string }[];
        items: {
            targetId: string;
            status: string;
            references: { sourceId: string; location: { objectId?: string; path?: (string | number)[] } }[];
        }[];
    };
    assert.equal(objects[20_000]._id, reference._id);
    assert.equal(objects[20_001]._id, targetId);
    assert.equal(result.coverage, 'complete');
    assert.equal(result.families['custom-data'].coverage, 'complete');
    assert.equal(result.sources.find(entry => entry.sourceId === 'object-configuration')?.coverage, 'complete');
    assert.deepEqual(
        result.items.map(item => [item.targetId, item.status]),
        [[targetId, 'used']],
    );
    assert.deepEqual(result.items[0].references[0], {
        sourceId: 'object-configuration',
        instanceId: '',
        location: { objectId: reference._id, path: ['common', 'linked'] },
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
        reportId: string;
        items: { targetId: string; status: string }[];
        sources: { sourceId: string; coverage: string }[];
        diagnostics: string[];
    };
    assert.equal(result.items[0]?.status, 'unknown');
    assert.equal(result.sources.find(entry => entry.sourceId === 'object-configuration')?.coverage, 'partial');
    assert.ok(result.diagnostics.includes('object-scan-incomplete'));

    const detail = (await request(service, 'targetUsageReferences', {
        reportId: result.reportId,
        targetId: target._id,
    })) as {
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
            ['alias.0.target', 'unknown'],
        ],
    );
    assert.deepEqual(
        result.items.find(item => item.targetId === 'alias.0.live')?.references.map(reference => reference.sourceId),
        ['javascript'],
    );
    await service.stop();
});

void test('target usage marks unmatched objects unknown when source coverage is partial', async t => {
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
        { targetId: 'alias.0.target', family: 'alias', status: 'unknown', references: [], referenceCount: 0 },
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
        { length: 2001 },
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

    const result = (await request(service, 'targetUsage', { limit: 50 })) as {
        reportId: string;
        coverage: string;
        total: number;
        matchedTotal: number;
        counts: { used: number; notReferenced: number; unknown: number };
        families: { alias: { coverage: string; diagnostics: string[] } };
        items: { status: string }[];
    };
    assert.equal(result.coverage, 'complete');
    assert.equal(result.families.alias.coverage, 'complete');
    assert.deepEqual(result.families.alias.diagnostics, []);
    assert.equal(result.total, 2001);
    assert.equal(result.matchedTotal, 2001);
    assert.equal(result.items.length, 50);
    assert.deepEqual(result.counts, { used: 0, notReferenced: 2001, unknown: 0 });
    const lastPage = (await request(service, 'targetUsagePage', {
        reportId: result.reportId,
        offset: 2000,
        limit: 50,
    })) as { items: { status: string }[] };
    assert.equal(lastPage.items.length, 1);
    assert.ok(lastPage.items.every(item => item.status === 'not-referenced'));
    await service.stop();
});

void test('target usage pages filter the cached report without rescanning and expire after a new scan', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-target-usage-pages-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    let collectCalls = 0;
    const source: Source = {
        id: 'fixture',
        async *collect() {
            collectCalls++;
            yield {
                instanceId: 'fixture.0',
                coverage: 'complete',
                candidates: [usageCandidate('alias.0.target-1', 5)],
                diagnostics: [],
            };
        },
    };
    const targets = ['alias.0.target-1', 'alias.0.target-2', 'alias.0.target-3'].map(
        id => ({ _id: id, type: 'state' }) as unknown as ioBroker.Object,
    );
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

    const first = (await request(service, 'targetUsage', {
        query: 'line 5',
        status: 'used',
        lineLabel: 'Line',
        limit: 1,
    })) as {
        reportId: string;
        total: number;
        matchedTotal: number;
        counts: { used: number; notReferenced: number; unknown: number };
        items: { targetId: string }[];
    };
    assert.equal(first.total, 3);
    assert.equal(first.matchedTotal, 1);
    assert.deepEqual(first.counts, { used: 1, notReferenced: 2, unknown: 0 });
    assert.deepEqual(
        first.items.map(item => item.targetId),
        ['alias.0.target-1'],
    );
    assert.equal(collectCalls, 1);

    const filteredPage = (await request(service, 'targetUsagePage', {
        reportId: first.reportId,
        query: 'target',
        status: 'review',
        offset: 1,
        limit: 1,
    })) as { reportId: string; matchedTotal: number; counts: { used: number }; items: { targetId: string }[] };
    assert.equal(filteredPage.reportId, first.reportId);
    assert.equal(filteredPage.matchedTotal, 2);
    assert.equal(filteredPage.counts.used, 1);
    assert.deepEqual(
        filteredPage.items.map(item => item.targetId),
        ['alias.0.target-3'],
    );
    assert.equal(collectCalls, 1);

    const refreshed = (await request(service, 'targetUsage', { limit: 1 })) as { reportId: string };
    assert.notEqual(refreshed.reportId, first.reportId);
    assert.equal(collectCalls, 2);
    await assert.rejects(
        request(service, 'targetUsagePage', { reportId: first.reportId }),
        error => error instanceof RequestError && /Target usage report expired/u.test(error.message),
    );
    service.start();
    await complete(service);
    await assert.rejects(
        request(service, 'targetUsagePage', { reportId: refreshed.reportId }),
        error => error instanceof RequestError && /Target usage report expired/u.test(error.message),
    );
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
    const aliasRows = Array.from({ length: 100_001 }, (_, index) => {
        const id = `alias.0.target${String(index).padStart(6, '0')}`;
        return { id, value: { _id: id, type: 'state' } };
    });
    const userData = {
        id: '0_userdata.0.independent',
        value: { _id: '0_userdata.0.independent', type: 'state' },
    };
    const adapter = {
        setTimeout,
        clearTimeout,
        async getObjectViewAsync(_design: string, _type: string, params: ioBroker.GetObjectListParams) {
            return {
                rows:
                    params.startkey === 'alias.0.' ? aliasRows : params.startkey === '0_userdata.0.' ? [userData] : [],
            };
        },
        async getObjectListAsync() {
            return { rows: [] };
        },
    } as unknown as ioBroker.Adapter;
    const service = new ScanService(
        new Storage(directory),
        [source],
        signal => platformContext(adapter, signal),
        async () => undefined,
    );

    const result = (await request(service, 'targetUsage')) as {
        reportId: string;
        coverage: string;
        total: number;
        matchedTotal: number;
        counts: { used: number; notReferenced: number; unknown: number };
        families: { alias: { coverage: string }; 'user-data': { coverage: string } };
        items: { targetId: string; status: string }[];
    };
    assert.equal(result.coverage, 'partial');
    assert.equal(result.families.alias.coverage, 'partial');
    assert.equal(result.families['user-data'].coverage, 'complete');
    assert.equal(result.total, 100_001);
    assert.equal(result.matchedTotal, 100_001);
    assert.equal(result.items.length, 50);
    assert.deepEqual(result.counts, { used: 0, notReferenced: 100_001, unknown: 0 });
    const lastPage = (await request(service, 'targetUsagePage', {
        reportId: result.reportId,
        offset: 100_000,
        limit: 50,
    })) as { items: { targetId: string; status: string }[] };
    assert.deepEqual(lastPage.items, [
        {
            targetId: 'alias.0.target099999',
            family: 'alias',
            status: 'not-referenced',
            references: [],
            referenceCount: 0,
        },
    ]);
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

void test('logs scan failures safely and preserves the previous report', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-failure-log-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const store = new Storage(directory);
    let mode: 'ok' | 'source' | 'wait' = 'ok';
    const source: Source = {
        id: 'fixture',
        async *collect() {
            if (mode === 'source') {
                throw new Error('secret source credentials');
            }
            if (mode === 'wait') {
                await new Promise<void>(() => undefined);
            }
            yield { instanceId: 'fixture.0', coverage: 'complete', candidates: [], diagnostics: [] };
        },
    };
    const errors: string[] = [];
    let timeout = false;
    const service = new ScanService(
        store,
        [source],
        signal => ({
            ...context(signal),
            timeout(callback, milliseconds) {
                const timer = setTimeout(callback, timeout ? 5 : milliseconds);
                return () => clearTimeout(timer);
            },
        }),
        async () => undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        message => errors.push(message),
    );
    const baseline = service.start();
    await complete(service);
    mode = 'source';
    service.start();
    await complete(service);
    const sourceError = errors.pop()!;
    assert.match(sourceError, /fixture \(source-error\)/i);
    assert.doesNotMatch(sourceError, /secret|credentials/i);
    assert.equal((service.status() as { lastError: string }).lastError, 'source-failure');
    mode = 'wait';
    timeout = true;
    service.start();
    await complete(service);
    assert.match(errors.pop()!, /timed out/i);
    assert.equal((service.status() as { lastError: string }).lastError, 'scan-timeout');
    mode = 'ok';
    timeout = false;
    store.update = async () => {
        throw Object.assign(new Error('secret path and token'), { code: 'ENOSPC' });
    };
    service.start();
    await complete(service);
    const message = errors.pop()!;
    assert.match(message, /saved.*ENOSPC/i);
    assert.doesNotMatch(message, /secret|token/i);
    assert.equal((service.status() as { lastError: string }).lastError, 'storage-failure');
    assert.equal(store.current.report?.id, baseline.scanId);
    timeout = true;
    store.update = async (_update, signal) => {
        await new Promise<void>((_resolve, reject) =>
            signal!.addEventListener('abort', () => reject(new Error('Storage operation timed out')), { once: true }),
        );
    };
    service.start();
    await complete(service);
    assert.equal((service.status() as { lastError: string }).lastError, 'storage-failure');
    assert.match(errors.pop()!, /could not be saved/i);
    timeout = false;
    store.update = async () => {
        throw Object.assign(new Error('secret'), { code: 'secret-code' });
    };
    service.start();
    await complete(service);
    assert.doesNotMatch(errors.pop()!, /secret/);
    mode = 'wait';
    service.start();
    await wait(5);
    await service.stop();
    assert.deepEqual(errors, []);

    let generalMessage = '';
    const general = new ScanService(
        store,
        [source],
        () => {
            throw new Error('secret');
        },
        async () => undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        message => {
            generalMessage = message;
            throw new Error('logger failed');
        },
    );
    general.start();
    await complete(general);
    assert.match(generalMessage, /failed unexpectedly/);
    assert.doesNotMatch(generalMessage, /secret/);
    assert.equal(general.state, 'error');
    await general.stop();
});

void test('global reference search returns exact and uncertain hits with stable cached pagination', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-global-search-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const targetId = 'device.0.temperature';
    let collectCount = 0;
    const source: Source = {
        id: 'fixture',
        async *collect(_ctx, options) {
            collectCount++;
            assert.equal(options?.referenceSearch, true);
            yield {
                instanceId: 'fixture.0',
                coverage: 'complete',
                diagnostics: [],
                candidates: [
                    {
                        sourceId: 'javascript',
                        instanceId: 'javascript.0',
                        targetId,
                        expected: ['state'],
                        usage: 'read',
                        kind: 'javascript-api-state-id',
                        location: { objectId: 'script.js.home', line: 12, column: 8 },
                    },
                    {
                        sourceId: 'javascript',
                        instanceId: 'javascript.0',
                        targetId,
                        expected: ['state'],
                        usage: 'read',
                        kind: 'javascript-text-literal',
                        uncertain: true,
                        location: { objectId: 'script.js.home', line: 13, column: 4 },
                    },
                ],
            };
        },
    };
    let suggestionCount = 1;
    const searchContext = (signal: AbortSignal): ScanContext => ({
        ...context(signal),
        async allObjects() {
            return {
                complete: true,
                objects: [
                    {
                        _id: 'adapter.0.config',
                        type: 'instance',
                        common: {},
                        native: { monitoredId: targetId },
                    } as unknown as ioBroker.Object,
                ],
            };
        },
        async object(id) {
            return id === targetId
                ? ({ _id: targetId, type: 'state', common: {}, native: {} } as unknown as ioBroker.Object)
                : null;
        },
        async objectIds(type, prefix, limit) {
            assert.equal(type, 'state');
            return Array.from({ length: Math.min(suggestionCount, limit) }, (_, index) =>
                index === 0 ? `${prefix}temperature` : `${prefix}temperature${index}`,
            );
        },
    });
    const service = new ScanService(new Storage(directory), [source], searchContext, async () => undefined);
    t.after(() => service.stop());

    const first = (await request(service, 'searchReferences', { targetId, limit: 1 })) as {
        scanId: string;
        targetExists: boolean;
        total: number;
        references: { confidence: string; sourceId: string }[];
        nextPage?: number;
    };
    assert.equal(first.targetExists, true);
    assert.equal(first.total, 3);
    assert.equal(first.references[0].confidence, 'confirmed');
    assert.equal(first.nextPage, 1);

    const secondSearch = (await request(service, 'searchReferences', { targetId, limit: 1 })) as { scanId: string };
    assert.notEqual(secondSearch.scanId, first.scanId);
    assert.equal(collectCount, 2);

    const next = (await request(service, 'searchReferences', {
        targetId,
        scanId: first.scanId,
        offset: 1,
        limit: 1,
    })) as { references: { confidence: string }[]; nextPage?: number };
    assert.equal(next.references[0].confidence, 'uncertain');
    assert.equal(next.nextPage, 2);
    assert.equal(collectCount, 2);

    const queryFiltered = (await request(service, 'searchReferences', {
        targetId,
        scanId: first.scanId,
        query: '13',
        sort: 'location',
        limit: 1,
    })) as { total: number; references: { confidence: string }[] };
    assert.equal(queryFiltered.total, 1);
    assert.equal(queryFiltered.references[0].confidence, 'uncertain');
    assert.equal(collectCount, 2);

    const filtered = (await request(service, 'searchReferences', { targetId, sourceId: 'javascript' })) as {
        total: number;
        references: { sourceId: string }[];
    };
    assert.equal(filtered.total, 2);
    assert.ok(filtered.references.every(reference => reference.sourceId === 'javascript'));

    const suggestions = (await request(service, 'referenceSuggestions', {
        prefix: 'device.0.',
        objectType: 'state',
    })) as { available: boolean; suggestions: string[] };
    assert.equal(suggestions.available, true);
    assert.deepEqual(suggestions.suggestions, ['device.0.temperature']);
    suggestionCount = 20;
    const suggestionsTruncated = (await request(service, 'referenceSuggestions', {
        prefix: 'device.0.',
        objectType: 'state',
    })) as { truncated: boolean; suggestions: string[] };
    assert.equal(suggestionsTruncated.truncated, true);
    assert.equal(suggestionsTruncated.suggestions.length, 20);
    await assert.rejects(request(service, 'searchReferences', { targetId, sort: 'unstable' }), RequestError);
    await assert.rejects(request(service, 'searchReferences', { targetId: 'device.0.*' }), RequestError);
    await service.stop();
});

void test('reference search retains a literal Blockly target from multiple scripts', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-global-search-blockly-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const targetId = 'alias.0.Lampen.3D Drucker Licht (AC).Switch';
    const scripts = [
        {
            _id: 'script.js.livingroom.first',
            type: 'script',
            common: {
                source: `getState(${JSON.stringify(targetId)});`,
                engine: 'system.adapter.javascript.0',
                engineType: 'Blockly',
                enabled: true,
            },
            native: {},
        },
        {
            _id: 'script.js.livingroom.second',
            type: 'script',
            common: {
                source: [
                    '',
                    `getState(${JSON.stringify(targetId)});`,
                    `getState(${JSON.stringify(`${targetId}.child`)});`,
                    'getState("alias.0.Lampen.3D Drucker Licht (AC).*");',
                    'getState(prefix + "Switch");',
                ].join('\n'),
                engine: 'system.adapter.javascript.0',
                engineType: 'Blockly',
                enabled: true,
            },
            native: {},
        },
    ] as unknown as ioBroker.Object[];
    const instance = {
        _id: 'system.adapter.javascript.0',
        type: 'instance',
        common: { enabled: true },
        native: {},
    } as unknown as ioBroker.Object;
    const searchContext = (signal: AbortSignal): ScanContext => ({
        ...context(signal),
        async objects(type, prefix) {
            if (type === 'instance' && prefix === 'system.adapter.javascript.') {
                return [instance];
            }
            if (type === 'script' && prefix === 'script.js.') {
                return scripts;
            }
            return [];
        },
        async object(id) {
            return id === targetId
                ? ({ _id: targetId, type: 'state', common: {}, native: {} } as unknown as ioBroker.Object)
                : null;
        },
    });
    const service = new ScanService(new Storage(directory), [javascriptSource], searchContext, async () => undefined);
    t.after(() => service.stop());

    const result = (await request(service, 'searchReferences', { targetId })) as {
        total: number;
        coverage: string;
        diagnostics: string[];
        references: { location: { objectId?: string; line?: number; column?: number; label?: string } }[];
        graph: {
            nodes: { label: string; target: boolean }[];
            edges: { referenceCount: number; references: { location: { objectId?: string; line?: number } }[] }[];
        };
    };
    assert.equal(result.total, 2);
    assert.equal(result.coverage, 'partial');
    assert.ok(result.diagnostics.includes('dynamic-target-usage'));
    assert.deepEqual(
        result.references.map(reference => reference.location),
        [
            {
                objectId: 'script.js.livingroom.first',
                line: 1,
                column: 10,
                label: 'generated Blockly code',
            },
            {
                objectId: 'script.js.livingroom.second',
                line: 2,
                column: 10,
                label: 'generated Blockly code',
            },
        ],
    );
    assert.equal(result.graph.edges.length, 2);
    assert.ok(result.graph.edges.every(edge => edge.referenceCount === 1));
    assert.deepEqual(result.graph.edges.map(edge => edge.references[0].location.objectId).sort(), [
        'script.js.livingroom.first',
        'script.js.livingroom.second',
    ]);
    assert.deepEqual(
        result.graph.nodes
            .filter(node => !node.target)
            .map(node => node.label)
            .sort(),
        ['script.js.livingroom.first', 'script.js.livingroom.second'],
    );
    const ordinaryReport = await scan(
        {
            ...searchContext(new AbortController().signal),
            async object() {
                return null;
            },
        },
        [javascriptSource],
    );
    assert.deepEqual(ordinaryReport.findings, []);
    await service.stop();
});

void test('scan comparison orders reversed requests chronologically', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-history-order-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const store = new Storage(directory);
    const entry = (id: string, startedAt: number, finishedAt: number, key: string): HistoryItem => ({
        id,
        startedAt,
        finishedAt,
        coverage: 'complete',
        sources: [{ sourceId: 'fixture', instanceId: 'fixture.0', coverage: 'complete', checked: 1 }],
        count: 1,
        findingSummaries: [
            {
                key,
                sourceId: 'fixture',
                instanceId: 'fixture.0',
                targetId: 'device.0.missing',
                outcome: 'missing',
            },
        ],
    });
    await store.update(current => ({
        ...current,
        history: [entry('newer', 20, 30, 'b'.repeat(64)), entry('older', 10, 15, 'a'.repeat(64))],
    }));
    const service = new ScanService(store, [], context, async () => undefined);
    t.after(() => service.stop());

    const result = (await request(service, 'compareScans', { fromId: 'newer', toId: 'older' })) as {
        fromId: string;
        toId: string;
        counts: Record<string, number>;
    };
    assert.equal(result.fromId, 'older');
    assert.equal(result.toId, 'newer');
    assert.equal(result.counts.new, 1);
    assert.equal(result.counts.resolved, 1);
    await service.stop();
});

void test('history reasons reject malformed or unknown optional data', () => {
    assert.equal(validHistoryReasons(undefined), false);
    assert.equal(validHistoryReasons(null), false);
    assert.equal(validHistoryReasons('scriptsExcluded'), false);
    assert.equal(validHistoryReasons(['secret']), false);
    assert.equal(validHistoryReasons(Array(17).fill('other')), false);
    assert.equal(validHistoryReasons(['scriptsExcluded', 'scriptParse']), true);
});

void test('scan history persists bounded safe reasons without source details', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-history-reasons-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const source: Source = {
        id: 'fixture',
        async *collect() {
            yield {
                instanceId: 'fixture.0',
                coverage: 'partial',
                candidates: [],
                diagnostics: [
                    { code: 'scripts-excluded', location: { label: 'secret-location' } },
                    { code: 'script-parse-error', location: { objectId: 'secret-object' } },
                    { code: 'secret-value' },
                ],
            };
            yield { instanceId: 'fixture.1', coverage: 'partial', candidates: [], diagnostics: [] };
        },
    };
    const storage = new Storage(directory);
    const service = new ScanService(storage, [source], context, async () => undefined);
    t.after(() => service.stop());
    service.start();
    await complete(service);
    const restored = new Storage(directory);
    await restored.load();
    const item = restored.current.history[0];
    assert.deepEqual(item.sources[0].historyReasons, ['scriptsExcluded', 'scriptParse', 'other']);
    assert.deepEqual(item.sources[1].historyReasons, ['incomplete']);
    assert.equal(item.sources[0].coverage, 'partial');
    assert.doesNotMatch(JSON.stringify(item), /secret/);
});

void test('scan history comparison marks findings from changed coverage as not verifiable', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-history-compare-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    let coverage: 'complete' | 'partial' = 'complete';
    let targetId = 'device.0.old';
    const source: Source = {
        id: 'fixture',
        async *collect() {
            yield {
                instanceId: 'fixture.0',
                coverage,
                diagnostics: [],
                candidates: [
                    {
                        sourceId: 'fixture',
                        instanceId: 'fixture.0',
                        targetId,
                        expected: ['state'],
                        usage: 'read',
                        kind: 'fixture-reference',
                        location: { objectId: 'adapter.0.config', path: ['native', 'target'] },
                    },
                ],
            };
        },
    };
    const service = new ScanService(new Storage(directory), [source], context, async () => undefined);
    t.after(() => service.stop());

    service.start();
    await complete(service);
    const older = ((await request(service, 'history')) as { id: string; findingSummaries?: unknown[] }[])[0];
    assert.equal(older.findingSummaries?.length, 1);

    targetId = 'device.0.new';
    coverage = 'partial';
    service.start();
    await complete(service);
    const newer = ((await request(service, 'history')) as { id: string }[])[0];
    const comparison = (await request(service, 'compareScans', { fromId: older.id, toId: newer.id })) as {
        counts: Record<string, number>;
        coverageComparable: boolean;
    };
    assert.equal(comparison.coverageComparable, false);
    assert.equal(comparison.counts['not-verifiable'], 2);
    assert.equal(comparison.counts.resolved, 0);
    assert.equal(comparison.counts.new, 0);
    await service.stop();
});

void test('custom data point object scan handles more than 50,000 nodes without hiding real limits', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-target-usage-nodes-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const target = {
        _id: 'device.0.manual',
        type: 'state',
        common: { desc: 'Manually created' },
        native: {},
    } as unknown as ioBroker.Object;
    const objects = [
        ...Array.from({ length: 10_001 }, (_, i) => ({
            _id: `fixture.${i}`,
            type: 'state',
            common: { a: 1, b: 2, c: 3, d: 4 },
            native: {},
        })),
        target,
        { _id: 'fixture.reference', type: 'state', common: { linked: target._id }, native: {} },
    ] as ioBroker.Object[];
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
    });
    const service = new ScanService(new Storage(directory), [source], scanContext, async () => undefined);
    const result = (await request(service, 'targetUsage')) as {
        coverage: string;
        items: { targetId: string; status: string }[];
    };
    assert.equal(result.coverage, 'complete');
    assert.equal(result.items.find(item => item.targetId === target._id)?.status, 'used');
    await service.stop();
});
