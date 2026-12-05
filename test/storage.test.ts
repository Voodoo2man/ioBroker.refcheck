import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { lstat, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { Storage } from '../src/storage';

const testTempRoot = join(process.cwd(), '.test-build');

void test('creates and verifies alias deletion backups with platform-supported privacy checks', async t => {
    const directory = await mkdtemp(join(testTempRoot, 'refcheck-alias-backup-'));
    t.after(() => rm(directory, { recursive: true, force: true }));

    const alias = {
        _id: 'alias.0.room.lamp',
        type: 'state',
        common: { name: 'Lamp', alias: { id: 'device.0.lamp' } },
        native: { retained: true },
    } as unknown as ioBroker.Object;
    const storage = new Storage(directory);
    const backup = await storage.saveAliasDeletionBackup([alias]);
    const backupPath = join(directory, 'alias-deletion-backups', backup.fileName);
    const instanceDirectoryInfo = await lstat(directory);
    const backupDirectoryInfo = await lstat(join(directory, 'alias-deletion-backups'));
    const backupInfo = await lstat(backupPath);

    assert.equal(backup.fileName, `alias-deletion-${backup.backupId}.json`);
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
        await assert.rejects(storage.readAliasDeletionBackup(backup.backupId));

        const secondBackup = await storage.saveAliasDeletionBackup([alias]);
        const secondBackupPath = join(backupDirectory, secondBackup.fileName);
        execFileSync(icacls, [secondBackupPath, '/grant', '*S-1-1-0:(F)'], {
            stdio: 'ignore',
            windowsHide: true,
        });
        await assert.rejects(storage.readAliasDeletionBackup(secondBackup.backupId));
    }
});
