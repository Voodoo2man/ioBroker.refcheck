import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import type { Finding, Report } from '../src/model';
import { scriptExcluded, validScanScope } from '../src/scan-scope';
import { privateWindowsBackupAcl, Storage, windowsBackupIdentity, type Snapshot } from '../src/storage';

const testTempRoot = join(process.cwd(), '.test-build');

void test('Windows ACL verification accepts localized local administrator SDDL without admitting other trustees', () => {
    const sid = 'S-1-5-21-1234-5678-9012-500';
    const local = windowsBackupIdentity(sid, 'RUNNER\\runneradmin', 'runner');
    const domain = windowsBackupIdentity(sid, 'DOMAIN\\administrator', 'runner');
    const ordinary = windowsBackupIdentity('S-1-5-21-1234-5678-9012-1001', 'RUNNER\\runner', 'runner');
    assert.equal(local.sddlAlias, 'LA');
    assert.equal(domain.sddlAlias, undefined);
    assert.equal(ordinary.sddlAlias, undefined);

    const encoded = (sddl: string): Buffer => Buffer.from(`\uFEFFalias-deletion-backups\r\n${sddl}\r\n`, 'utf16le');
    assert.equal(privateWindowsBackupAcl(encoded('D:PAI(A;OICI;FA;;;LA)'), true, local), 'valid');
    assert.equal(privateWindowsBackupAcl(encoded('D:PAI(A;OICI;FA;;;LA)'), true, domain), 'identity');
    assert.equal(privateWindowsBackupAcl(encoded('D:PAI(A;OICI;FA;;;LA)'), true, ordinary), 'identity');
    assert.equal(privateWindowsBackupAcl(encoded(`D:PARAI(A;CIOI;0x1f01ff;;;${sid})`), true, local), 'valid');
    assert.equal(privateWindowsBackupAcl(encoded('D:P(A;;FA;;;LA)'), false, local), 'valid');
    assert.equal(privateWindowsBackupAcl(encoded('D:AI(A;OICI;FA;;;LA)'), true, local), 'protection');
    assert.equal(privateWindowsBackupAcl(encoded('D:P(A;OICIID;FA;;;LA)'), true, local), 'syntax');
    assert.equal(privateWindowsBackupAcl(encoded('D:P(A;OICI;FR;;;LA)'), true, local), 'syntax');
    assert.equal(privateWindowsBackupAcl(encoded('D:P(A;OICI;0x1f01fe;;;LA)'), true, local), 'rights');
    assert.equal(privateWindowsBackupAcl(encoded('D:P(A;OICI;FA;;;BA)'), true, local), 'identity');
    assert.equal(privateWindowsBackupAcl(encoded('D:P(A;OICI;FA;;;LA)(A;OICI;FA;;;WD)'), true, local), 'syntax');
});

function legacyAuraFinding(usage: 'read' | 'write', overrides: Partial<Omit<Finding, 'key' | 'usage'>> = {}): Finding {
    const fields = {
        sourceId: 'aura',
        instanceId: 'aura.0',
        targetId: 'device.0.missing',
        expected: ['state'] as const,
        usage,
        kind: 'aura-widget-datapoint',
        location: {
            objectId: 'aura.0.config.dashboard',
            path: ['layouts', 0, 'widgets', 1, 'datapoint'],
            label: 'Switch',
        },
        outcome: 'missing' as const,
        ...overrides,
    };
    const { sourceId, instanceId, targetId, expected, kind, location } = fields;
    const key = createHash('sha256')
        .update(JSON.stringify([sourceId, instanceId, targetId, expected, usage, kind, location]))
        .digest('hex');
    return { ...fields, key };
}

function legacyReport(findings: Finding[]): Report {
    return { id: 'legacy-aura-report', startedAt: 1, finishedAt: 2, coverage: 'partial', sources: [], findings };
}

void test('normalizes a stored Aura pair without rewriting the report or history on load', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-aura-legacy-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const path = join(directory, 'refcheck-v1.json');
    const read = legacyAuraFinding('read');
    const write = legacyAuraFinding('write', { location: { ...read.location, label: 'Previous switch name' } });
    const standalone = legacyAuraFinding('write', {
        location: { ...read.location, path: ['layouts', 0, 'widgets', 2, 'datapoint'] },
    });
    const report = legacyReport([write, standalone, read]);
    const { findings, ...header } = report;
    const history = [
        {
            ...header,
            count: findings.length,
            findingSummaries: findings.map(({ key, sourceId, instanceId, targetId, outcome }) => ({
                key,
                sourceId,
                instanceId,
                targetId,
                outcome,
            })),
        },
    ];
    const snapshot: Snapshot = { version: 1, report, history, ignored: [] };
    const persistedData = JSON.stringify(snapshot);
    await writeFile(path, persistedData);

    const storage = new Storage(directory);
    await storage.load();
    const normalized = {
        ...snapshot,
        report: { ...report, findings: [standalone, { ...read, usage: 'read/write' }] },
    };
    assert.deepEqual(storage.current, normalized);
    assert.equal(await readFile(path, 'utf8'), persistedData);

    await storage.update(current => ({ ...current }));
    assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), normalized);
    const restored = new Storage(directory);
    await restored.load();
    assert.deepEqual(restored.current, normalized);
});

void test('leaves stored Aura findings separate when their identity or semantics differ', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-aura-distinct-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const { location } = legacyAuraFinding('read');
    const differences: Partial<Finding>[] = [
        { targetId: 'device.0.other' },
        { instanceId: 'aura.1' },
        { location: { ...location, objectId: 'aura.0.config.other' } },
        { location: { ...location, path: ['layouts', 0, 'widgets', 2, 'datapoint'] } },
        { location: { ...location, path: ['layouts', 0, 'widgets', '1', 'datapoint'] } },
        { expected: ['channel'] },
        { outcome: 'type-conflict', actualType: 'channel' },
        { stale: true },
        { inactive: true },
    ];
    const findings = differences.flatMap((difference, index) => {
        const targetId = `device.0.test${index}`;
        return [legacyAuraFinding('read', { targetId }), legacyAuraFinding('write', { targetId, ...difference })];
    });
    for (const fields of [{ sourceId: 'other' }, { kind: 'aura-widget-action' }]) {
        findings.push(legacyAuraFinding('read', fields), legacyAuraFinding('write', fields));
    }
    const report = legacyReport(findings);
    const snapshot: Snapshot = { version: 1, report, history: [], ignored: [] };
    await writeFile(join(directory, 'refcheck-v1.json'), JSON.stringify(snapshot));

    const storage = new Storage(directory);
    await storage.load();
    assert.deepEqual(storage.current.report, report);
});

void test('keeps collapsed Aura findings visible unless both legacy keys were ignored', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-aura-ignored-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const pairs = ['visible', 'readIgnored', 'writeIgnored', 'bothIgnored'].map(name => {
        const fields = { targetId: `device.0.${name}` };
        return [legacyAuraFinding('read', fields), legacyAuraFinding('write', fields)] as const;
    });
    const ignored = ['unrelated-key', pairs[1][0].key, pairs[2][1].key, pairs[3][0].key, pairs[3][1].key];
    const snapshot: Snapshot = { version: 1, report: legacyReport(pairs.flat()), history: [], ignored };
    await writeFile(join(directory, 'refcheck-v1.json'), JSON.stringify(snapshot));

    const storage = new Storage(directory);
    await storage.load();
    assert.deepEqual(
        storage.current.report?.findings,
        pairs.map(([read]) => ({ ...read, usage: 'read/write' })),
    );
    assert.deepEqual(storage.current.ignored, ['unrelated-key', pairs[3][0].key]);
});

void test('persists included script branches and accepts legacy scopes without them', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-scan-scope-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const scope = {
        excludedInstances: [],
        excludedScripts: { 'javascript.0': ['script.js.global'] },
        includedScripts: {
            'javascript.0': ['script.js.global.shared'],
            'alias.0': [],
            'alexa2.0': [],
        },
    };
    assert.equal(
        validScanScope({
            ...scope,
            includedScripts: { 'alias.0': ['script.js.global.shared'] },
        }),
        false,
    );
    const storage = new Storage(directory);
    await storage.update(current => ({ ...current, scanScope: scope }));
    const restored = new Storage(directory);
    await restored.load();
    assert.deepEqual(restored.current.scanScope, scope);
    assert.equal(validScanScope(restored.current.scanScope), true);

    const legacyDirectory = await mkdtemp(join(testTempRoot, 'refcheck-scan-scope-legacy-'));
    t.after(() => rm(legacyDirectory, { recursive: true, force: true }));
    const legacyScope = {
        excludedInstances: [],
        excludedScripts: { 'javascript.0': ['script.js.old'] },
    };
    await writeFile(
        join(legacyDirectory, 'refcheck-v1.json'),
        JSON.stringify({ version: 1, history: [], ignored: [], scanScope: legacyScope }),
    );
    const legacy = new Storage(legacyDirectory);
    await legacy.load();
    assert.deepEqual(legacy.current.scanScope, legacyScope);
    assert.equal(validScanScope(legacy.current.scanScope), true);
});

void test('rejects invalid persisted script inclusion rules', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-scan-scope-invalid-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const dataPath = join(directory, 'refcheck-v1.json');
    const persistedData = JSON.stringify({
        version: 1,
        history: [],
        ignored: [],
        scanScope: {
            excludedInstances: [],
            excludedScripts: {},
            includedScripts: { 'javascript.0': ['script.js.valid', 'invalid'] },
        },
    });
    await writeFile(dataPath, persistedData);
    await assert.rejects(new Storage(directory).load(), {
        message: 'Unsupported instance data: scanScope.includedScripts',
    });
    assert.equal(await readFile(dataPath, 'utf8'), persistedData);
});

void test('loads legacy scopes without excludedScripts without changing saved reports or rules', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-scan-scope-legacy-rules-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const dataPath = join(directory, 'refcheck-v1.json');
    const legacyScope = {
        excludedInstances: ['javascript.0'],
        includedScripts: { 'javascript.0': ['script.js.global.shared'] },
    };
    const report = {
        id: 'legacy-report',
        startedAt: 1,
        finishedAt: 2,
        coverage: 'complete',
        sources: [],
        findings: [],
    };
    const history = [
        { id: 'legacy-history', startedAt: 1, finishedAt: 2, coverage: 'complete', sources: [], count: 0 },
    ];
    const persistedData = JSON.stringify({
        version: 1,
        report,
        history,
        ignored: ['preserved-ignore'],
        scanScope: legacyScope,
    });
    await writeFile(dataPath, persistedData);

    assert.equal(validScanScope(legacyScope), false);
    const storage = new Storage(directory);
    await storage.load();

    assert.deepEqual(storage.current.scanScope, { ...legacyScope, excludedScripts: {} });
    const restoredScope = storage.current.scanScope;
    assert.ok(restoredScope && validScanScope(restoredScope));
    assert.equal(scriptExcluded(restoredScope, 'javascript.0', 'script.js.global.shared'), false);
    assert.equal(scriptExcluded(restoredScope, 'javascript.0', 'script.js.global.sibling'), true);
    assert.deepEqual(storage.current.report, report);
    assert.deepEqual(storage.current.history, history);
    assert.deepEqual(storage.current.ignored, ['preserved-ignore']);
    assert.equal(await readFile(dataPath, 'utf8'), persistedData);
});

void test('reports the invalid history index without exposing persisted values', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-history-invalid-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const dataPath = join(directory, 'refcheck-v1.json');
    const persistedData = JSON.stringify({
        version: 1,
        history: [
            { id: 'valid-entry', startedAt: 1, finishedAt: 2, coverage: 'complete', sources: [], count: 0 },
            { id: 'sensitive-persisted-id' },
        ],
        ignored: [],
    });
    await writeFile(dataPath, persistedData);
    await assert.rejects(new Storage(directory).load(), {
        message: 'Unsupported instance data: history[1]',
    });
    assert.equal(await readFile(dataPath, 'utf8'), persistedData);
});

void test('reports invalid ignored data without exposing persisted values', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-ignored-invalid-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const dataPath = join(directory, 'refcheck-v1.json');
    const persistedData = JSON.stringify({
        version: 1,
        history: [],
        ignored: ['valid-key', { id: 'sensitive-persisted-id' }],
    });
    await writeFile(dataPath, persistedData);
    await assert.rejects(new Storage(directory).load(), {
        message: 'Unsupported instance data: ignored[1]',
    });
    assert.equal(await readFile(dataPath, 'utf8'), persistedData);
});

void test('creates and verifies alias deletion backups with platform-supported privacy checks', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-alias-backup-'));
    t.after(() => rm(directory, { recursive: true, force: true }));

    const alias = {
        _id: 'alias.0.room.lamp',
        type: 'state',
        common: {
            name: 'Lamp',
            alias: { id: 'device.0.lamp' },
            custom: { 'refcheck.0': { enabled: true, option: 'keep' } },
        },
        native: { retained: true },
    } as unknown as ioBroker.Object;
    const storage = new Storage(directory);
    const backup = await storage.saveAliasDeletionBackup([alias]);
    const backupPath = join(directory, 'alias-deletion-backups', backup.fileName);
    const instanceDirectoryInfo = await lstat(directory);
    const backupDirectoryInfo = await lstat(join(directory, 'alias-deletion-backups'));
    const backupInfo = await lstat(backupPath);

    assert.equal(backup.fileName, `alias-deletion-${backup.backupId}.json`);
    assert.match(backup.fileName, /^alias-deletion-\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}(?:-\d+)?\.json$/u);
    assert.ok(instanceDirectoryInfo.isDirectory());
    assert.ok(backupDirectoryInfo.isDirectory());
    assert.ok(backupInfo.isFile());
    if (process.platform !== 'win32') {
        assert.equal(instanceDirectoryInfo.mode & 0o077, 0);
        assert.equal(backupDirectoryInfo.mode & 0o077, 0);
        assert.equal(backupInfo.mode & 0o077, 0);
    }

    const verified = await storage.readAliasDeletionBackup(backup.backupId);
    assert.equal(verified.byteLength, backup.byteLength);
    assert.deepEqual(JSON.parse(verified.contents), { [alias._id]: alias });

    if (process.platform === 'win32') {
        const systemRoot = process.env.SystemRoot;
        assert.ok(systemRoot);
        const icacls = join(systemRoot, 'System32', 'icacls.exe');
        const backupDirectory = join(directory, 'alias-deletion-backups');
        execFileSync(icacls, [backupDirectory, '/grant', '*S-1-1-0:(F)'], {
            stdio: 'ignore',
            windowsHide: true,
        });
        await assert.rejects(storage.readAliasDeletionBackup(backup.backupId), (error: Error) => {
            assert.match(
                error.message,
                /^Windows alias backup security or durability operation failed: operation=verify, exit=1, signal=none, timeout=unknown, step=directory-acl-verify, win32=-1$/u,
            );
            assert.equal(error.cause, undefined);
            return true;
        });

        const secondBackup = await storage.saveAliasDeletionBackup([alias]);
        const secondBackupPath = join(backupDirectory, secondBackup.fileName);
        execFileSync(icacls, [secondBackupPath, '/grant', '*S-1-1-0:(F)'], {
            stdio: 'ignore',
            windowsHide: true,
        });
        await assert.rejects(storage.readAliasDeletionBackup(secondBackup.backupId));
    }
});

void test('concurrent backups and reads share private storage without collisions; legacy IDs remain readable', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-alias-concurrent-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const storage = new Storage(directory);
    const objects = Array.from(
        { length: 8 },
        (_, index) =>
            ({
                _id: `alias.0.test${index}`,
                type: 'state',
                common: { name: `Test ${index}` },
                native: {},
            }) as unknown as ioBroker.Object,
    );
    const otherStorage = new Storage(directory);
    const existing = await storage.saveAliasDeletionBackup([objects[0]]);
    const [backups, original] = await Promise.all([
        Promise.all(
            objects.map((object, index) => (index % 2 ? storage : otherStorage).saveAliasDeletionBackup([object])),
        ),
        otherStorage.readAliasDeletionBackup(existing.backupId),
    ]);
    assert.deepEqual(JSON.parse(original.contents), { [objects[0]._id]: objects[0] });
    assert.ok(backups.every(backup => backup.backupId !== existing.backupId));
    assert.equal(new Set(backups.map(backup => backup.fileName)).size, objects.length);
    for (const [index, backup] of backups.entries()) {
        const result = await storage.readAliasDeletionBackup(backup.backupId);
        assert.deepEqual(JSON.parse(result.contents), { [objects[index]._id]: objects[index] });
    }
    const legacyId = '12345678-1234-1234-1234-123456789abc';
    await rename(
        join(directory, 'alias-deletion-backups', backups[0].fileName),
        join(directory, 'alias-deletion-backups', `alias-deletion-${legacyId}.json`),
    );
    assert.deepEqual(JSON.parse((await storage.readAliasDeletionBackup(legacyId)).contents), {
        [objects[0]._id]: objects[0],
    });
});
