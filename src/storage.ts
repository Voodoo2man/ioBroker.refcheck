import { execFile } from 'node:child_process';
import { renameSync } from 'node:fs';
import { chmod, link, lstat, mkdir, open, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { aliasObjectFingerprint, isDeletableAliasId } from './alias-deletion';
import type { Finding, FindingKind, Report, SourceReport } from './model';
import { scanScopeValidationError, validScanScope, type ScanScope } from './scan-scope';
const maxBytes = 48 * 1024 * 1024;
export const ignoreLimit = 2000;
export const historyLimit = 20;

export interface HistoryFinding {
    key: string;
    sourceId: string;
    instanceId: string;
    targetId?: string;
    outcome: FindingKind;
}

export const historyFindingLimit = 1000;
const aliasDeletionBackupDirectory = 'alias-deletion-backups';
const aliasDeletionBackupIdPattern =
    /^(?:[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}|\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}(?:-[1-9]\d*)?)$/u;
const aliasDeletionBackupPattern =
    /^alias-deletion-(?:[a-f0-9-]{36}|\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}(?:-[1-9]\d*)?)\.json$/u;
const aliasDeletionBackupObjectLimit = 25;
const aliasDeletionBackupFileLimit = 32;
const aliasDeletionBackupByteLimit = 1024 * 1024;
const isWindows = process.platform === 'win32';

// Windows PowerShell applies and verifies a single-user DACL, then uses MOVEFILE_WRITE_THROUGH for the final rename.
const windowsBackupSecurityScript = String.raw`$ErrorActionPreference = 'Stop'
$moveFileExSource = @'
using System.Runtime.InteropServices;
public static class RefcheckWindowsMoveFile {
    public const int MoveFileWriteThrough = 0x8;
    [DllImport("kernel32.dll", EntryPoint = "MoveFileExW", CharSet = CharSet.Unicode, ExactSpelling = true, SetLastError = true)]
    public static extern bool MoveFileEx(string existingFileName, string newFileName, int flags);
}
'@

function Assert-PrivateDacl {
    param($security, $sid, [bool]$isDirectory)

    if ($security.GetOwner([System.Security.Principal.SecurityIdentifier]).Value -ne $sid.Value) {
        throw 'Backup ACL owner mismatch'
    }
    $rules = @($security.GetAccessRules($true, $true, [System.Security.Principal.SecurityIdentifier]))
    if ($rules.Count -ne 1) {
        throw 'Unexpected backup ACL entries'
    }
    $rule = $rules[0]
    if (
        $rule.IdentityReference.Value -ne $sid.Value -or
        $rule.AccessControlType -ne [System.Security.AccessControl.AccessControlType]::Allow -or
        $rule.FileSystemRights -ne $expectedRights -or
        $rule.PropagationFlags -ne [System.Security.AccessControl.PropagationFlags]::None
    ) {
        throw 'Unexpected backup ACL rule'
    }
    if ($isDirectory) {
        if (
            -not $security.AreAccessRulesProtected -or
            $rule.IsInherited -or
            $rule.InheritanceFlags -ne $directoryInheritance
        ) {
            throw 'Backup directory ACL is not explicitly private'
        }
    } elseif (
        -not $security.AreAccessRulesProtected -or
        $rule.IsInherited -or
        $rule.InheritanceFlags -ne [System.Security.AccessControl.InheritanceFlags]::None
    ) {
        throw 'Backup file ACL is not explicitly private'
    }
}

$stage = 'initialization'
try {
    $operation = $env:IOBROKER_REFCHECK_BACKUP_OPERATION
    $directoryPath = $env:IOBROKER_REFCHECK_BACKUP_DIRECTORY
    $temporaryPath = $env:IOBROKER_REFCHECK_BACKUP_TEMPORARY
    $filePath = $env:IOBROKER_REFCHECK_BACKUP_FILE
    $identity = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
    $expectedRights = [System.Security.AccessControl.FileSystemRights]::FullControl
    $directoryInheritance = [System.Security.AccessControl.InheritanceFlags]::ContainerInherit -bor [System.Security.AccessControl.InheritanceFlags]::ObjectInherit
    $ownerAndAccessSections = [System.Security.AccessControl.AccessControlSections]::Owner -bor [System.Security.AccessControl.AccessControlSections]::Access
    if (
        $null -eq $identity -or
        [string]::IsNullOrWhiteSpace($directoryPath)
    ) {
        throw 'Windows backup identity or directory is unavailable'
    }

    if ($operation -eq 'prepare') {
        $directoryAcl = [System.Security.AccessControl.DirectorySecurity]::new()
        $directoryAcl.SetAccessRuleProtection($true, $false)
        $directoryAcl.SetOwner($identity)
        $directoryRule = [System.Security.AccessControl.FileSystemAccessRule]::new(
            $identity,
            $expectedRights,
            $directoryInheritance,
            [System.Security.AccessControl.PropagationFlags]::None,
            [System.Security.AccessControl.AccessControlType]::Allow
        )
        [void]$directoryAcl.AddAccessRule($directoryRule)
        $stage = 'directory-acl-set'
        [System.IO.Directory]::SetAccessControl($directoryPath, $directoryAcl)
    } elseif ($operation -eq 'rename') {
        if ([string]::IsNullOrWhiteSpace($temporaryPath) -or [string]::IsNullOrWhiteSpace($filePath)) {
            throw 'Windows backup rename paths are unavailable'
        }
        $fileAcl = [System.Security.AccessControl.FileSecurity]::new()
        $fileAcl.SetAccessRuleProtection($true, $false)
        $fileAcl.SetOwner($identity)
        $fileRule = [System.Security.AccessControl.FileSystemAccessRule]::new(
            $identity,
            $expectedRights,
            [System.Security.AccessControl.InheritanceFlags]::None,
            [System.Security.AccessControl.PropagationFlags]::None,
            [System.Security.AccessControl.AccessControlType]::Allow
        )
        [void]$fileAcl.AddAccessRule($fileRule)
        $stage = 'file-acl-set'
        [System.IO.File]::SetAccessControl($temporaryPath, $fileAcl)
        $stage = 'file-acl-verify'
        Assert-PrivateDacl $fileAcl $identity $false
        $stage = 'file-flush'
        $fileStream = [System.IO.File]::Open(
            $temporaryPath,
            [System.IO.FileMode]::Open,
            [System.IO.FileAccess]::ReadWrite,
            [System.IO.FileShare]::Read
        )
        try {
            $fileStream.Flush($true)
        } finally {
            $fileStream.Dispose()
        }
        $stage = 'file-rename'
        [void](Add-Type -TypeDefinition $moveFileExSource -ErrorAction Stop)
        if (
            -not [RefcheckWindowsMoveFile]::MoveFileEx(
                $temporaryPath,
                $filePath,
                [RefcheckWindowsMoveFile]::MoveFileWriteThrough
            )
        ) {
            $win32Error = [Runtime.InteropServices.Marshal]::GetLastWin32Error()
            throw [System.ComponentModel.Win32Exception]::new($win32Error)
        }
    } elseif ($operation -ne 'verify') {
        throw 'Invalid Windows backup operation'
    }

    if ($operation -eq 'prepare' -or $operation -eq 'verify') {
        $stage = 'directory-acl-verify'
        $directoryAcl = [System.IO.Directory]::GetAccessControl($directoryPath, $ownerAndAccessSections)
        Assert-PrivateDacl $directoryAcl $identity $true
        if ($operation -eq 'verify') {
            if ([string]::IsNullOrWhiteSpace($filePath)) {
                throw 'Windows backup file path is unavailable'
            }
            $stage = 'file-acl-verify'
            $fileAcl = [System.IO.File]::GetAccessControl($filePath, $ownerAndAccessSections)
            Assert-PrivateDacl $fileAcl $identity $false
        }
    }
    exit 0
} catch {
    $exception = $_.Exception
    $win32Code = -1
    while ($null -ne $exception) {
        if ($exception -is [System.ComponentModel.Win32Exception]) {
            $win32Code = $exception.NativeErrorCode
            break
        }
        $exception = $exception.InnerException
    }
    [Console]::Out.WriteLine("REFCHECK_DIAG:$($stage):$($win32Code)")
    exit 1
}`;

type WindowsBackupOperation = 'prepare' | 'rename' | 'verify';

async function runWindowsBackupOperation(
    operation: WindowsBackupOperation,
    directory: string,
    temporaryPath?: string,
    filePath?: string,
): Promise<void> {
    if (!isWindows) {
        return;
    }
    const systemRoot = process.env.SystemRoot;
    if (!systemRoot) {
        throw new Error('Windows system directory is unavailable');
    }
    const powershellPath = join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    await new Promise<void>((resolve, reject) => {
        let timedOut = false;
        const child = execFile(
            powershellPath,
            ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', windowsBackupSecurityScript],
            {
                windowsHide: true,
                maxBuffer: 16 * 1024,
                env: {
                    ...process.env,
                    IOBROKER_REFCHECK_BACKUP_OPERATION: operation,
                    IOBROKER_REFCHECK_BACKUP_DIRECTORY: directory,
                    IOBROKER_REFCHECK_BACKUP_TEMPORARY: temporaryPath ?? '',
                    IOBROKER_REFCHECK_BACKUP_FILE: filePath ?? '',
                },
            },
            (error, stdout) => {
                // The execFile callback runs asynchronously, after the timer is initialized.
                // eslint-disable-next-line @typescript-eslint/no-use-before-define
                clearTimeout(timer);
                if (error) {
                    const diagnostic =
                        /^REFCHECK_DIAG:(initialization|directory-acl-set|directory-acl-verify|file-acl-set|file-acl-verify|file-flush|file-rename):(-?\d{1,10})\s*$/u.exec(
                            stdout,
                        );
                    const code = typeof error.code === 'number' ? String(error.code) : 'unavailable';
                    const signal =
                        typeof error.signal === 'string' && /^SIG[A-Z0-9]+$/u.test(error.signal)
                            ? error.signal
                            : 'none';
                    reject(
                        new Error(
                            `Windows alias backup security or durability operation failed: operation=${operation}, exit=${code}, signal=${signal}, timeout=${timedOut}, step=${diagnostic?.[1] ?? 'unavailable'}, win32=${diagnostic?.[2] ?? 'unavailable'}`,
                        ),
                    );
                } else {
                    resolve();
                }
            },
        );
        const timer = setTimeout(() => {
            timedOut = true;
            child.kill();
        }, 15_000);
    });
}

export interface AliasDeletionBackup {
    backupId: string;
    fileName: string;
    byteLength: number;
}

export interface AliasDeletionBackupDownload extends AliasDeletionBackup {
    contents: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validateAliasDeletionBackup(value: unknown): Record<string, ioBroker.Object> {
    if (!isRecord(value)) {
        throw new Error('Invalid alias backup format');
    }
    const ids = Object.keys(value);
    if (!ids.length || ids.length > aliasDeletionBackupObjectLimit || ids.some(id => !isDeletableAliasId(id))) {
        throw new Error('Invalid alias backup object count');
    }
    const objects: Record<string, ioBroker.Object> = Object.create(null) as Record<string, ioBroker.Object>;
    for (const id of ids) {
        const object = value[id];
        if (
            !isRecord(object) ||
            object._id !== id ||
            object.type !== 'state' ||
            !isRecord(object.common) ||
            !isRecord(object.native)
        ) {
            throw new Error('Invalid alias backup object definition');
        }
        objects[id] = object as unknown as ioBroker.Object;
    }
    return objects;
}

export interface HistoryItem extends Omit<Report, 'findings' | 'sources'> {
    sources: Omit<SourceReport, 'diagnostics'>[];
    count: number;
    newCount?: number;
    resolvedCount?: number;
    findingSummaries?: HistoryFinding[];
    findingSummariesTruncated?: boolean;
}

export interface Snapshot {
    version: 1;
    report?: Report;
    history: HistoryItem[];
    ignored: string[];
    scanScope?: ScanScope;
}

function empty(): Snapshot {
    return { version: 1, history: [], ignored: [] };
}

function record(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isReportHeader(value: unknown): value is Record<string, unknown> {
    return (
        record(value) &&
        typeof value.id === 'string' &&
        Number.isFinite(value.startedAt) &&
        Number.isFinite(value.finishedAt) &&
        typeof value.coverage === 'string' &&
        Array.isArray(value.sources) &&
        value.sources.every(
            s =>
                record(s) &&
                typeof s.sourceId === 'string' &&
                typeof s.instanceId === 'string' &&
                typeof s.coverage === 'string' &&
                Number.isFinite(s.checked),
        )
    );
}

function isHistoryItem(item: unknown): boolean {
    return (
        isReportHeader(item) &&
        Number.isFinite(item.count) &&
        (item.findingSummaries === undefined ||
            (Array.isArray(item.findingSummaries) &&
                item.findingSummaries.length <= historyFindingLimit &&
                item.findingSummaries.every(
                    summary =>
                        record(summary) &&
                        typeof summary.key === 'string' &&
                        /^[a-f0-9]{64}$/u.test(summary.key) &&
                        typeof summary.sourceId === 'string' &&
                        summary.sourceId.length <= 128 &&
                        typeof summary.instanceId === 'string' &&
                        summary.instanceId.length <= 160 &&
                        (summary.targetId === undefined ||
                            (typeof summary.targetId === 'string' && summary.targetId.length <= 256)) &&
                        ['missing', 'type-conflict', 'invalid'].includes(String(summary.outcome)),
                ))) &&
        (item.findingSummariesTruncated === undefined || typeof item.findingSummariesTruncated === 'boolean')
    );
}

function decodePersistedScanScope(value: unknown): ScanScope {
    const candidate = record(value) && value.excludedScripts === undefined ? { ...value, excludedScripts: {} } : value;
    if (validScanScope(candidate)) {
        return candidate;
    }
    throw new Error(`Unsupported instance data: ${scanScopeValidationError(candidate) ?? 'scanScope'}`);
}

function normalizeLegacyAuraFindings(snapshot: Snapshot): Snapshot {
    const { report } = snapshot;
    if (!report) {
        return snapshot;
    }

    const pairs = new Map<string, { read?: Finding; write?: Finding }>();
    for (const finding of report.findings) {
        const { usage, location } = finding;
        if (
            finding.sourceId !== 'aura' ||
            finding.kind !== 'aura-widget-datapoint' ||
            (usage !== 'read' && usage !== 'write') ||
            typeof location.objectId !== 'string' ||
            !Array.isArray(location.path)
        ) {
            continue;
        }
        const identity = JSON.stringify([
            finding.instanceId,
            finding.targetId,
            finding.expected,
            location.objectId,
            location.path,
            finding.outcome,
            finding.actualType,
            finding.stale,
            finding.inactive,
            finding.uncertain,
            finding.alternativeIds,
            finding.invalid,
        ]);
        const pair = pairs.get(identity) ?? {};
        pair[usage] = finding;
        pairs.set(identity, pair);
    }

    const replacements = new Map<Finding, Finding | null>();
    const ignored = new Set(snapshot.ignored);
    const removedIgnores = new Set<string>();
    for (const { read, write } of pairs.values()) {
        if (!read || !write) {
            continue;
        }
        replacements.set(read, { ...read, usage: 'read/write' });
        replacements.set(write, null);
        // The surviving read key stays ignored only if neither finding was visible.
        if (!ignored.has(write.key)) {
            removedIgnores.add(read.key);
        }
        if (write.key !== read.key) {
            removedIgnores.add(write.key);
        }
    }
    if (!replacements.size) {
        return snapshot;
    }
    const findings = report.findings.flatMap(finding => {
        const replacement = replacements.get(finding);
        return replacement === null ? [] : [replacement ?? finding];
    });
    return {
        ...snapshot,
        report: { ...report, findings },
        ignored: snapshot.ignored.filter(key => !removedIgnores.has(key)),
    };
}

function decode(text: string): Snapshot {
    const value: unknown = JSON.parse(text);
    if (!record(value)) {
        throw new Error('Unsupported instance data: root');
    }
    if (value.version !== 1) {
        throw new Error('Unsupported instance data: version');
    }
    const history = value.history;
    if (!Array.isArray(history) || history.length > historyLimit) {
        throw new Error('Unsupported instance data: history');
    }
    const invalidHistoryIndex = history.findIndex(item => !isHistoryItem(item));
    if (invalidHistoryIndex !== -1) {
        throw new Error(`Unsupported instance data: history[${invalidHistoryIndex}]`);
    }
    const scanScope = value.scanScope === undefined ? undefined : decodePersistedScanScope(value.scanScope);
    const ignored = value.ignored;
    if (!Array.isArray(ignored) || ignored.length > ignoreLimit) {
        throw new Error('Unsupported instance data: ignored');
    }
    const invalidIgnoredIndex = ignored.findIndex(key => typeof key !== 'string' || key.length > 128);
    if (invalidIgnoredIndex !== -1) {
        throw new Error(`Unsupported instance data: ignored[${invalidIgnoredIndex}]`);
    }
    if (
        value.report !== undefined &&
        (!isReportHeader(value.report) ||
            !Array.isArray(value.report.findings) ||
            !value.report.findings.every(
                f =>
                    record(f) &&
                    typeof f.key === 'string' &&
                    typeof f.outcome === 'string' &&
                    typeof f.targetId === 'string' &&
                    typeof f.sourceId === 'string' &&
                    typeof f.instanceId === 'string' &&
                    record(f.location) &&
                    Array.isArray(f.expected),
            ))
    ) {
        throw new Error('Invalid saved report');
    }
    return {
        version: 1,
        ...(value.report === undefined ? {} : { report: value.report as unknown as Report }),
        history: history as HistoryItem[],
        ignored: ignored as string[],
        ...(scanScope === undefined ? {} : { scanScope }),
    };
}

export class Storage {
    private state = empty();
    private queue = Promise.resolve();
    private readonly path: string;

    constructor(private readonly directory: string) {
        this.path = join(directory, 'refcheck-v1.json');
    }

    get current(): Readonly<Snapshot> {
        return this.state;
    }

    async load(): Promise<void> {
        const info = await stat(this.path).catch((error: NodeJS.ErrnoException) => {
            if (error.code !== 'ENOENT') {
                throw error;
            }
        });
        if (!info) {
            return;
        }
        if (!info.isFile() || info.size > maxBytes) {
            throw new Error('Invalid instance data size');
        }
        this.state = normalizeLegacyAuraFindings(decode(await readFile(this.path, 'utf8')));
    }

    update(fn: (current: Readonly<Snapshot>) => Snapshot, signal?: AbortSignal): Promise<void> {
        const run = this.queue.then(async () => {
            signal?.throwIfAborted();
            const next = fn(this.state);
            const data = JSON.stringify(next);
            if (Buffer.byteLength(data) > maxBytes) {
                throw new Error('Instance data size limit');
            }
            await mkdir(this.directory, { recursive: true, mode: 0o700 });
            const temp = `${this.path}.tmp`;
            try {
                await writeFile(temp, data, { mode: 0o600, flush: true });
                signal?.throwIfAborted();
                // Keep the abort check and the atomic commit in the same event-loop turn.
                renameSync(temp, this.path);
                this.state = next;
            } finally {
                await rm(temp, { force: true }).catch(() => undefined);
            }
        });
        this.queue = run.catch(() => undefined);
        return run;
    }

    async drained(): Promise<void> {
        await this.queue;
    }

    async saveAliasDeletionBackup(objects: readonly ioBroker.Object[]): Promise<AliasDeletionBackup> {
        if (!Array.isArray(objects) || !objects.length || objects.length > aliasDeletionBackupObjectLimit) {
            throw new Error('Invalid alias backup object count');
        }
        const objectMap: Record<string, ioBroker.Object> = Object.create(null) as Record<string, ioBroker.Object>;
        for (const object of objects) {
            const objectId = object?._id;
            if (
                !object ||
                !isDeletableAliasId(objectId) ||
                object.type !== 'state' ||
                !isRecord(object.common) ||
                !isRecord(object.native) ||
                Object.hasOwn(objectMap, objectId)
            ) {
                throw new Error('Invalid alias backup object definition');
            }
            const json = JSON.stringify(object);
            if (!json) {
                throw new Error('Alias object is not JSON serializable');
            }
            objectMap[objectId] = JSON.parse(json) as ioBroker.Object;
        }
        const contents = JSON.stringify(objectMap, null, 2);
        const byteLength = Buffer.byteLength(contents);
        if (byteLength > aliasDeletionBackupByteLimit) {
            throw new Error('Alias backup size limit exceeded');
        }
        const directory = join(this.directory, aliasDeletionBackupDirectory);
        await mkdir(this.directory, { recursive: true, mode: 0o700 });
        const instanceDirectoryInfo = await lstat(this.directory);
        if (!instanceDirectoryInfo.isDirectory() || instanceDirectoryInfo.isSymbolicLink()) {
            throw new Error('Instance data directory is not private storage');
        }
        if (!isWindows) {
            await chmod(this.directory, 0o700);
        }
        await mkdir(directory, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
            if (error.code !== 'EEXIST') {
                throw error;
            }
        });
        const directoryInfo = await lstat(directory);
        if (!directoryInfo.isDirectory() || directoryInfo.isSymbolicLink()) {
            throw new Error('Alias backup directory is not private storage');
        }
        if (isWindows) {
            await runWindowsBackupOperation('prepare', directory);
        } else {
            await chmod(directory, 0o700);
        }
        const existing = (await readdir(directory)).filter(name => aliasDeletionBackupPattern.test(name));
        if (existing.length >= aliasDeletionBackupFileLimit) {
            throw new Error('Alias backup retention limit reached');
        }

        const timestamp = new Date().toISOString().slice(0, 19).replace('T', '_').replaceAll(':', '-');
        let backupId = timestamp;
        let fileName = `alias-deletion-${backupId}.json`;
        let filePath = join(directory, fileName);
        const tempPath = join(directory, `.alias-deletion-${randomUUID()}.tmp`);
        let finalCreated = false;
        try {
            const handle = await open(tempPath, 'wx', 0o600);
            try {
                await handle.writeFile(contents, 'utf8');
                await handle.sync();
            } finally {
                await handle.close();
            }
            if (!isWindows) {
                await chmod(tempPath, 0o600);
            }
            for (let suffix = 0; ; suffix++) {
                backupId = suffix ? `${timestamp}-${suffix}` : timestamp;
                fileName = `alias-deletion-${backupId}.json`;
                filePath = join(directory, fileName);
                try {
                    if (isWindows) {
                        await runWindowsBackupOperation('rename', directory, tempPath, filePath);
                    } else {
                        await link(tempPath, filePath);
                    }
                    finalCreated = true;
                    break;
                } catch (error) {
                    if (
                        isWindows
                            ? await lstat(filePath).then(
                                  () => true,
                                  () => false,
                              )
                            : (error as NodeJS.ErrnoException).code === 'EEXIST'
                    ) {
                        continue;
                    }
                    throw error;
                }
            }
            if (isWindows) {
                await runWindowsBackupOperation('verify', directory, undefined, filePath);
            } else {
                await rm(tempPath);
                const directoryHandle = await open(directory, 'r');
                try {
                    await directoryHandle.sync();
                } finally {
                    await directoryHandle.close();
                }
            }
            const info = await lstat(filePath);
            if (
                !info.isFile() ||
                info.isSymbolicLink() ||
                info.size !== byteLength ||
                (!isWindows && (info.mode & 0o077) !== 0)
            ) {
                throw new Error('Alias backup permissions or size could not be verified');
            }
            const readBack = await readFile(filePath, 'utf8');
            if (Buffer.byteLength(readBack) !== byteLength) {
                throw new Error('Alias backup read-back size mismatch');
            }
            const verified = validateAliasDeletionBackup(JSON.parse(readBack) as unknown);
            if (aliasObjectFingerprint(verified) !== aliasObjectFingerprint(objectMap)) {
                throw new Error('Alias backup read-back validation failed');
            }
            return { backupId, fileName, byteLength };
        } catch (error) {
            await rm(tempPath, { force: true }).catch(() => undefined);
            if (finalCreated) {
                await rm(filePath, { force: true }).catch(() => undefined);
            }
            throw error;
        }
    }

    async readAliasDeletionBackup(backupId: string): Promise<AliasDeletionBackupDownload> {
        if (!aliasDeletionBackupIdPattern.test(backupId)) {
            throw new Error('Invalid alias backup identifier');
        }
        const fileName = `alias-deletion-${backupId}.json`;
        const backupDirectory = join(this.directory, aliasDeletionBackupDirectory);
        const filePath = join(backupDirectory, fileName);
        const info = await lstat(filePath);
        if (
            !info.isFile() ||
            info.isSymbolicLink() ||
            info.size < 2 ||
            info.size > aliasDeletionBackupByteLimit ||
            (!isWindows && (info.mode & 0o077) !== 0)
        ) {
            throw new Error('Alias backup is unavailable or not private');
        }
        if (isWindows) {
            await runWindowsBackupOperation('verify', backupDirectory, undefined, filePath);
        }
        const contents = await readFile(filePath, 'utf8');
        if (Buffer.byteLength(contents) !== info.size) {
            throw new Error('Alias backup size changed');
        }
        validateAliasDeletionBackup(JSON.parse(contents) as unknown);
        return { backupId, fileName, byteLength: info.size, contents };
    }
}
