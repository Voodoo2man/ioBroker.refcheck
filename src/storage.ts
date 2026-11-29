import { renameSync } from 'node:fs';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Report, SourceReport } from './model';
import { type Profile, validateProfile } from './profiles';

const maxBytes = 48 * 1024 * 1024;
export const profileLimit = 32;
export const ignoreLimit = 2000;
export const historyLimit = 20;

export interface HistoryItem extends Omit<Report, 'findings' | 'sources'> {
    sources: Omit<SourceReport, 'diagnostics'>[];
    count: number;
    newCount?: number;
    resolvedCount?: number;
}

export interface Snapshot {
    version: 1;
    report?: Report;
    history: HistoryItem[];
    custom: { profile: Profile; enabled: boolean }[];
    ignored: string[];
}

function empty(): Snapshot {
    return { version: 1, history: [], custom: [], ignored: [] };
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
        !value.history.every(item => isReportHeader(item) && Number.isFinite(item.count)) ||
        !Array.isArray(value.custom) ||
        value.custom.length > profileLimit ||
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
    const custom = value.custom.map((entry: unknown) => {
        if (!record(entry) || typeof entry.enabled !== 'boolean') {
            throw new Error('Invalid saved profile');
        }
        return { profile: validateProfile(entry.profile), enabled: entry.enabled };
    });
    return { ...(value as unknown as Snapshot), custom };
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
}
