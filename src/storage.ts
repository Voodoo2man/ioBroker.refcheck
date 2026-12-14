import { execFile } from 'node:child_process';
import { constants as fsConstants, realpathSync, renameSync } from 'node:fs';
import { chmod, link, lstat, mkdir, open, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import { join, resolve } from 'node:path';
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
const windowsSidPattern = /\bS-\d-\d+(?:-\d+){1,14}\b/gu;

// Keep the successful identity lookup for this process; Windows process tokens do not change.
interface WindowsBackupIdentity {
    sid: string;
    sddlAlias?: string;
}

let windowsUser: WindowsBackupIdentity | undefined;

type WindowsBackupOperation = 'prepare' | 'publish' | 'verify';
type WindowsBackupStep =
    'initialization' | 'directory-acl-set' | 'directory-acl-verify' | 'file-acl-set' | 'file-acl-verify' | 'file-flush';
type WindowsProcessError = Error & {
    code?: number | string | null;
    signal?: string | null;
    killed?: boolean;
};

function windowsBackupFailure(
    operation: WindowsBackupOperation,
    step: WindowsBackupStep,
    error?: WindowsProcessError,
    exitOverride?: number,
    win32 = 'unavailable',
): Error {
    const code = exitOverride ?? (typeof error?.code === 'number' ? error.code : 'unavailable');
    const signal = typeof error?.signal === 'string' && /^SIG[A-Z0-9]+$/u.test(error.signal) ? error.signal : 'none';
    // Child-process errors do not distinguish a timeout from other termination causes.
    const timeout = error?.killed ? 'possible' : 'unknown';
    const failure = new Error(
        `Windows alias backup security or durability operation failed: operation=${operation}, exit=${code}, signal=${signal}, timeout=${timeout}, step=${step}, win32=${win32}`,
    );
    failure.name = 'WindowsBackupOperationError';
    return failure;
}

let windowsSystemDirectory: string | undefined;

function windowsToolPath(name: 'whoami.exe' | 'icacls.exe', operation: WindowsBackupOperation): string {
    if (!windowsSystemDirectory) {
        try {
            // Resolve the operating system's own namespace, not a process variable or PATH.
            const directory = realpathSync.native('\\\\?\\GLOBALROOT\\SystemRoot\\System32');
            if (/^[A-Za-z]:\\/u.test(directory)) {
                windowsSystemDirectory = directory;
            }
        } catch {
            // Refuse to continue if Windows cannot resolve the trusted system directory.
        }
    }
    if (!windowsSystemDirectory) {
        throw windowsBackupFailure(operation, 'initialization', undefined, 1, '-1');
    }
    return join(windowsSystemDirectory, name);
}

function runWindowsTool(
    operation: WindowsBackupOperation,
    step: WindowsBackupStep,
    executable: string,
    args: string[],
): Promise<string> {
    return new Promise((resolve, reject) => {
        execFile(executable, args, { windowsHide: true, timeout: 15_000, maxBuffer: 16 * 1024 }, (error, stdout) => {
            if (error) {
                reject(windowsBackupFailure(operation, step, error));
            } else {
                resolve(stdout);
            }
        });
    });
}

// SDDL can abbreviate the built-in local Administrator even when its account was renamed.
export function windowsBackupIdentity(sid: string, account: string, computer: string): WindowsBackupIdentity {
    const localAdministrator =
        /^S-1-5-21-\d+-\d+-\d+-500$/u.test(sid) &&
        account.split('\\')[0]?.toLowerCase() === computer.toLowerCase() &&
        account.includes('\\');
    const sddlAlias = localAdministrator
        ? 'LA'
        : (
              {
                  'S-1-5-18': 'SY',
                  'S-1-5-19': 'LS',
                  'S-1-5-20': 'NS',
              } as Record<string, string>
          )[sid];
    return { sid, sddlAlias };
}

async function currentWindowsUser(operation: WindowsBackupOperation): Promise<WindowsBackupIdentity> {
    if (windowsUser) {
        return windowsUser;
    }
    const output = await runWindowsTool(operation, 'initialization', windowsToolPath('whoami.exe', operation), [
        '/user',
        '/fo',
        'csv',
        '/nh',
    ]);
    const matches = [...output.matchAll(windowsSidPattern)].map(match => match[0]);
    if (matches.length !== 1) {
        throw windowsBackupFailure(operation, 'initialization', undefined, 1, '-1');
    }
    const account = /^\s*"([^"\r\n]+)"\s*,/u.exec(output)?.[1] ?? '';
    windowsUser = windowsBackupIdentity(matches[0], account, hostname());
    return windowsUser;
}

function decodeWindowsAclFile(contents: Buffer): string {
    if (contents[0] === 0xff && contents[1] === 0xfe) {
        return contents.subarray(2).toString('utf16le');
    }
    if (contents[0] === 0xfe && contents[1] === 0xff) {
        return Buffer.from(contents.subarray(2)).swap16().toString('utf16le');
    }
    if (contents.length >= 4 && contents[1] === 0 && contents[3] === 0) {
        return contents.toString('utf16le');
    }
    return contents.toString('utf8');
}

async function setWindowsBackupAcl(
    operation: WindowsBackupOperation,
    path: string,
    isDirectory: boolean,
    sid: string,
): Promise<void> {
    const executable = windowsToolPath('icacls.exe', operation);
    const step = isDirectory ? 'directory-acl-set' : 'file-acl-set';
    await runWindowsTool(operation, step, executable, [path, '/setowner', `*${sid}`]);
    await runWindowsTool(operation, step, executable, [path, '/reset']);
    await runWindowsTool(operation, step, executable, [path, '/inheritance:r']);
    const permission = isDirectory ? `*${sid}:(OI)(CI)F` : `*${sid}:F`;
    await runWindowsTool(operation, step, executable, [path, '/grant:r', permission]);
}

// Accept equivalent SDDL spellings, not broader permissions or an inherited ACE.
export function privateWindowsBackupAcl(
    contents: Buffer,
    isDirectory: boolean,
    identity: WindowsBackupIdentity,
): 'valid' | 'syntax' | 'protection' | 'inheritance' | 'rights' | 'identity' {
    const dacl = decodeWindowsAclFile(contents)
        .split(/\r\n|[\r\n]/u)
        .map(line => {
            const trimmed = line.trim();
            const aclOffset = trimmed.lastIndexOf(' D:');
            return aclOffset >= 0 ? trimmed.slice(aclOffset + 1) : trimmed;
        })
        .filter(line => line.startsWith('D:'));
    const rule =
        dacl.length === 1 && /^D:((?:AI|AR|P)*)\(A;((?:OI|CI)*);(FA|0x[0-9a-f]{1,8});;;([A-Z0-9-]+)\)$/iu.exec(dacl[0]);
    if (!rule) {
        return 'syntax';
    }
    const protection: string[] = rule[1].match(/AI|AR|P/giu) ?? [];
    if (!protection.includes('P') || new Set(protection).size !== protection.length) {
        return 'protection';
    }
    if (isDirectory ? rule[2] !== 'OICI' && rule[2] !== 'CIOI' : rule[2] !== '') {
        return 'inheritance';
    }
    if (rule[3] !== 'FA' && Number(rule[3]) !== 0x1f01ff) {
        return 'rights';
    }
    return rule[4] === identity.sid || rule[4] === identity.sddlAlias ? 'valid' : 'identity';
}

// icacls /save exposes the DACL only; ownership is set when each backup path is created.
async function verifyWindowsBackupAcl(
    operation: WindowsBackupOperation,
    path: string,
    directory: string,
    isDirectory: boolean,
    identity: WindowsBackupIdentity,
): Promise<void> {
    const step = isDirectory ? 'directory-acl-verify' : 'file-acl-verify';
    const executable = windowsToolPath('icacls.exe', operation);
    const aclPath = join(directory, `.alias-deletion-acl-${randomUUID()}.tmp`);
    try {
        await runWindowsTool(operation, step, executable, [path, '/save', aclPath, '/q']);
        const result = privateWindowsBackupAcl(await readFile(aclPath), isDirectory, identity);
        if (result !== 'valid') {
            throw Object.assign(windowsBackupFailure(operation, step, undefined, 1, '-1'), { aclCheck: result });
        }
    } catch (error) {
        if (error instanceof Error && error.name === 'WindowsBackupOperationError') {
            throw error;
        }
        throw windowsBackupFailure(operation, step, error as WindowsProcessError);
    } finally {
        await rm(aclPath, { force: true }).catch(() => undefined);
    }
}

async function runWindowsBackupOperation(
    operation: WindowsBackupOperation,
    directory: string,
    filePath?: string,
): Promise<void> {
    if (!isWindows) {
        return;
    }
    const identity = await currentWindowsUser(operation);
    if (operation === 'prepare') {
        await setWindowsBackupAcl(operation, directory, true, identity.sid);
        await verifyWindowsBackupAcl(operation, directory, directory, true, identity);
        return;
    }
    if (operation === 'publish') {
        if (!filePath) {
            throw windowsBackupFailure(operation, 'initialization', undefined, 1, '-1');
        }
        await setWindowsBackupAcl(operation, filePath, false, identity.sid);
        await verifyWindowsBackupAcl(operation, filePath, directory, false, identity);
        try {
            const handle = await open(filePath, fsConstants.O_RDWR | fsConstants.O_SYNC);
            try {
                await handle.sync();
            } finally {
                await handle.close();
            }
        } catch (error) {
            throw windowsBackupFailure(operation, 'file-flush', error as WindowsProcessError);
        }
        return;
    }
    await verifyWindowsBackupAcl(operation, directory, directory, true, identity);
    if (filePath) {
        await verifyWindowsBackupAcl(operation, filePath, directory, false, identity);
    }
}

const windowsBackupQueues = new Map<string, Promise<unknown>>();

function withWindowsBackupLock<T>(directory: string, operation: () => Promise<T>): Promise<T> {
    if (!isWindows) {
        return operation();
    }
    // A concurrent icacls reset can invalidate another operation's ACL check or its write.
    const key = resolve(directory).toLowerCase();
    const previous = windowsBackupQueues.get(key);
    const pending = previous ? previous.catch(() => undefined).then(operation) : operation();
    windowsBackupQueues.set(key, pending);
    return pending.finally(() => {
        if (windowsBackupQueues.get(key) === pending) {
            windowsBackupQueues.delete(key);
        }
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
    sources: (Omit<SourceReport, 'diagnostics'> & {
        diagnostics?: SourceReport['diagnostics'];
        historyReasons?: string[];
    })[];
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
    let report = value.report as Report | undefined;
    if (report?.javascriptReferences !== undefined) {
        const references: unknown = report.javascriptReferences;
        if (
            !Array.isArray(references) ||
            references.length > ignoreLimit ||
            !references.every(
                reference =>
                    record(reference) &&
                    reference.sourceId === 'javascript' &&
                    typeof reference.key === 'string' &&
                    /^[a-f0-9]{64}$/u.test(reference.key) &&
                    typeof reference.instanceId === 'string' &&
                    typeof reference.targetId === 'string' &&
                    typeof reference.kind === 'string' &&
                    typeof reference.usage === 'string' &&
                    Array.isArray(reference.expected) &&
                    reference.expected.every(item => typeof item === 'string') &&
                    record(reference.location) &&
                    (reference.identityContext === undefined || typeof reference.identityContext === 'string'),
            )
        ) {
            const { javascriptReferences: _invalid, ...rest } = report;
            report = rest;
        }
    }
    return {
        version: 1,
        ...(report === undefined ? {} : { report }),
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
        return withWindowsBackupLock(this.directory, () => this.writeAliasDeletionBackup(objects));
    }

    private async writeAliasDeletionBackup(objects: readonly ioBroker.Object[]): Promise<AliasDeletionBackup> {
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
        const tempPath = isWindows ? undefined : join(directory, `.alias-deletion-${randomUUID()}.tmp`);
        let finalCreated = false;
        try {
            if (isWindows) {
                for (let suffix = 0; ; suffix++) {
                    backupId = suffix ? `${timestamp}-${suffix}` : timestamp;
                    fileName = `alias-deletion-${backupId}.json`;
                    filePath = join(directory, fileName);
                    // O_EXCL prevents collisions from replacing backups; Windows maps O_SYNC to write-through I/O.
                    let handle: Awaited<ReturnType<typeof open>>;
                    try {
                        handle = await open(
                            filePath,
                            fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_SYNC,
                            0o600,
                        );
                    } catch (error) {
                        if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
                            continue;
                        }
                        throw error;
                    }
                    finalCreated = true;
                    try {
                        await handle.writeFile(contents, 'utf8');
                        await handle.sync();
                    } finally {
                        await handle.close();
                    }
                    await runWindowsBackupOperation('publish', directory, filePath);
                    break;
                }
            } else {
                const handle = await open(tempPath!, 'wx', 0o600);
                try {
                    await handle.writeFile(contents, 'utf8');
                    await handle.sync();
                } finally {
                    await handle.close();
                }
                await chmod(tempPath!, 0o600);
                for (let suffix = 0; ; suffix++) {
                    backupId = suffix ? `${timestamp}-${suffix}` : timestamp;
                    fileName = `alias-deletion-${backupId}.json`;
                    filePath = join(directory, fileName);
                    try {
                        await link(tempPath!, filePath);
                        finalCreated = true;
                        break;
                    } catch (error) {
                        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
                            throw error;
                        }
                    }
                }
                await rm(tempPath!);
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
            if (tempPath) {
                await rm(tempPath, { force: true }).catch(() => undefined);
            }
            if (finalCreated) {
                await rm(filePath, { force: true }).catch(() => undefined);
            }
            throw error;
        }
    }

    async readAliasDeletionBackup(backupId: string): Promise<AliasDeletionBackupDownload> {
        return withWindowsBackupLock(this.directory, () => this.loadAliasDeletionBackup(backupId));
    }

    private async loadAliasDeletionBackup(backupId: string): Promise<AliasDeletionBackupDownload> {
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
            await runWindowsBackupOperation('verify', backupDirectory, filePath);
        }
        const contents = await readFile(filePath, 'utf8');
        if (Buffer.byteLength(contents) !== info.size) {
            throw new Error('Alias backup size changed');
        }
        validateAliasDeletionBackup(JSON.parse(contents) as unknown);
        return { backupId, fileName, byteLength: info.size, contents };
    }
}
