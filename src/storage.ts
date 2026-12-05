import { renameSync } from 'node:fs';
import { chmod, lstat, mkdir, open, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { aliasObjectFingerprint, isDeletableAliasId } from './alias-deletion';
import type { FindingKind, Report, SourceReport } from './model';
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
const aliasDeletionBackupPattern = /^alias-deletion-([a-f0-9-]{36})\.json$/u;
const aliasDeletionBackupObjectLimit = 25;
const aliasDeletionBackupFileLimit = 32;
const aliasDeletionBackupByteLimit = 1024 * 1024;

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

function decode(text: string): Snapshot {
    const value: unknown = JSON.parse(text);
    if (
        !record(value) ||
        value.version !== 1 ||
        !Array.isArray(value.history) ||
        value.history.length > historyLimit ||
        !value.history.every(
            item =>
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
                (item.findingSummariesTruncated === undefined || typeof item.findingSummariesTruncated === 'boolean'),
        ) ||
        !Array.isArray(value.ignored) ||
        value.ignored.length > ignoreLimit ||
        !value.ignored.every(key => typeof key === 'string' && key.length <= 128)
    ) {
        throw new Error('Unsupported instance data');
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
        history: value.history as HistoryItem[],
        ignored: value.ignored as string[],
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
        this.state = decode(await readFile(this.path, 'utf8'));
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
        await chmod(this.directory, 0o700);
        await mkdir(directory, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
            if (error.code !== 'EEXIST') {
                throw error;
            }
        });
        const directoryInfo = await lstat(directory);
        if (!directoryInfo.isDirectory() || directoryInfo.isSymbolicLink()) {
            throw new Error('Alias backup directory is not private storage');
        }
        await chmod(directory, 0o700);
        const existing = (await readdir(directory)).filter(name => aliasDeletionBackupPattern.test(name));
        if (existing.length >= aliasDeletionBackupFileLimit) {
            throw new Error('Alias backup retention limit reached');
        }

        const backupId = randomUUID();
        const fileName = `alias-deletion-${backupId}.json`;
        const filePath = join(directory, fileName);
        const tempPath = join(directory, `.${fileName}.tmp`);
        let finalCreated = false;
        try {
            const handle = await open(tempPath, 'wx', 0o600);
            try {
                await handle.writeFile(contents, 'utf8');
                await handle.sync();
            } finally {
                await handle.close();
            }
            await chmod(tempPath, 0o600);
            await rename(tempPath, filePath);
            finalCreated = true;
            const directoryHandle = await open(directory, 'r');
            try {
                await directoryHandle.sync();
            } finally {
                await directoryHandle.close();
            }
            const info = await lstat(filePath);
            if (!info.isFile() || info.isSymbolicLink() || info.size !== byteLength || (info.mode & 0o077) !== 0) {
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
        if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u.test(backupId)) {
            throw new Error('Invalid alias backup identifier');
        }
        const fileName = `alias-deletion-${backupId}.json`;
        const filePath = join(this.directory, aliasDeletionBackupDirectory, fileName);
        const info = await lstat(filePath);
        if (
            !info.isFile() ||
            info.isSymbolicLink() ||
            info.size < 2 ||
            info.size > aliasDeletionBackupByteLimit ||
            (info.mode & 0o077) !== 0
        ) {
            throw new Error('Alias backup is unavailable or not private');
        }
        const contents = await readFile(filePath, 'utf8');
        if (Buffer.byteLength(contents) !== info.size) {
            throw new Error('Alias backup size changed');
        }
        validateAliasDeletionBackup(JSON.parse(contents) as unknown);
        return { backupId, fileName, byteLength: info.size, contents };
    }
}
