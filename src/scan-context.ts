import { setMaxListeners } from 'node:events';
import type { ScanContext } from './model';

const maxObjects = 100_000;
const maxFiles = 4000;
const maxFileBytes = 8 * 1024 * 1024;
const databaseTimeout = 10_000;
const systemViews = new Set(['instance', 'script', 'state', 'channel', 'device', 'folder', 'enum', 'chart']);

function isFilePath(path: string): boolean {
    return (
        path.length <= 400 &&
        path
            .split('/')
            .every(
                segment =>
                    segment.length > 0 &&
                    segment !== '.' &&
                    segment !== '..' &&
                    !/[\\:]/u.test(segment) &&
                    [...segment].every(character => character.charCodeAt(0) >= 32),
            )
    );
}

export function platformContext(adapter: ioBroker.Adapter, signal: AbortSignal): ScanContext {
    setMaxListeners(40, signal);
    async function bounded<T>(operation: () => Promise<T>): Promise<T> {
        signal.throwIfAborted();
        let timer: ioBroker.Timeout | undefined;
        let abort: () => void;
        const interruption = new Promise<never>((_, reject) => {
            abort = () => reject(new Error('Database operation aborted'));
            signal.addEventListener('abort', abort, { once: true });
            timer = adapter.setTimeout(() => reject(new Error('Database timeout')), databaseTimeout);
        });
        try {
            return await Promise.race([operation(), interruption]);
        } finally {
            adapter.clearTimeout(timer);
            signal.removeEventListener('abort', abort!);
        }
    }

    function validateNamespace(namespace: string): void {
        if (!/^[a-z][a-z0-9-]*\.(?:0|[1-9]\d*)$/u.test(namespace)) {
            throw new Error('Unsupported file namespace');
        }
    }

    const directory: ScanContext['directory'] = async (namespace, path) => {
        validateNamespace(namespace);
        if (path && !isFilePath(path)) {
            throw new Error('Invalid directory path');
        }
        const dir = await bounded(() => adapter.readDirAsync(namespace, path));
        if (dir.length > maxFiles) {
            throw new Error('Directory entry limit');
        }
        return dir.map(entry => ({ name: entry.file, directory: entry.isDir, size: entry.stats?.size }));
    };

    return {
        signal,
        timeout(callback, milliseconds) {
            const timer = adapter.setTimeout(callback, milliseconds);
            return () => adapter.clearTimeout(timer);
        },
        async objects(type, prefix) {
            if (!prefix || prefix.length > 400) {
                throw new Error('Invalid object prefix');
            }
            const params = { startkey: prefix, endkey: `${prefix}\u{10ffff}`, include_docs: true };
            const result = systemViews.has(type)
                ? await bounded(() => adapter.getObjectViewAsync('system', type, params))
                : await bounded(() => adapter.getObjectListAsync(params));
            if (result.rows.length > maxObjects) {
                throw new Error('Object collection limit');
            }
            return result.rows.flatMap(({ id, value }) =>
                id.startsWith(prefix) && value && (type === 'object' || value.type === type) ? [value] : [],
            );
        },
        async objectsBounded(type, prefix, limit) {
            if (!prefix || prefix.length > 400 || !Number.isSafeInteger(limit) || limit < 1 || limit > maxObjects) {
                throw new Error('Invalid bounded object query');
            }
            const params = { startkey: prefix, endkey: `${prefix}\u{10ffff}`, include_docs: true };
            const result = systemViews.has(type)
                ? await bounded(() => adapter.getObjectViewAsync('system', type, params))
                : await bounded(() => adapter.getObjectListAsync(params));
            return {
                objects: result.rows
                    .slice(0, limit)
                    .flatMap(({ id, value }) =>
                        id.startsWith(prefix) && value && (type === 'object' || value.type === type) ? [value] : [],
                    ),
                complete: result.rows.length <= limit,
            };
        },
        async allObjects() {
            const result = await bounded(() =>
                adapter.getObjectListAsync({
                    startkey: '',
                    endkey: '\u{10ffff}',
                    include_docs: true,
                }),
            );
            return {
                objects: result.rows.flatMap(({ value }) => (value ? [value] : [])),
                complete: true,
            };
        },
        async objectIds(type, prefix, limit) {
            if (
                !prefix ||
                prefix.length > 400 ||
                !Number.isSafeInteger(limit) ||
                limit < 1 ||
                limit > 20 ||
                !/^[a-z][a-z0-9_-]*$/u.test(type)
            ) {
                throw new Error('Invalid object ID query');
            }
            const params = {
                startkey: prefix,
                endkey: `${prefix}\u{10ffff}`,
                include_docs: false,
            };
            const result = systemViews.has(type)
                ? await bounded(() => adapter.getObjectViewAsync('system', type, params))
                : await bounded(() => adapter.getObjectListAsync(params));
            if (result.rows.length > maxObjects) {
                throw new Error('Object ID query limit');
            }
            return result.rows
                .flatMap(row => (typeof row.id === 'string' && row.id.startsWith(prefix) ? [row.id] : []))
                .slice(0, limit);
        },
        object: async id => (await bounded(() => adapter.getForeignObjectAsync(id))) ?? null,
        state: async id => (await bounded(() => adapter.getForeignStateAsync(id))) ?? null,
        directory,
        async file(namespace, path, maxBytes) {
            validateNamespace(namespace);
            if (!isFilePath(path) || !Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > maxFileBytes) {
                throw new Error('Invalid file request');
            }
            const slash = path.lastIndexOf('/');
            const listing = await directory(namespace, slash === -1 ? '' : path.slice(0, slash));
            const file = listing.find(entry => entry.name === path.slice(slash + 1) && !entry.directory);
            if (!file || (file.size !== undefined && file.size > maxBytes)) {
                throw new Error('File not readable within size limit');
            }
            const { file: content } = await bounded(() => adapter.readFileAsync(namespace, path));
            if (Buffer.byteLength(content) > maxBytes) {
                throw new Error('File size limit');
            }
            return typeof content === 'string' ? content : content.toString('utf8');
        },
    };
}
