export interface ObjectReferenceCandidate {
    objectId: string;
    targetId: string;
    path: (string | number)[];
    kind: 'object' | 'enum';
}

export interface ObjectReferenceScanOptions {
    maxDepth?: number;
    maxObjects?: number;
    maxNodes?: number;
    maxCandidates?: number;
}

export interface ObjectReferenceScanResult {
    candidates: ObjectReferenceCandidate[];
    complete: boolean;
}

const DEFAULT_LIMITS = {
    maxDepth: 32,
    maxObjects: 10_000,
    maxNodes: 50_000,
    maxCandidates: 5_000,
} as const;

const HARD_LIMITS = {
    maxDepth: 64,
    maxObjects: 100_000,
    maxNodes: 100_000,
    maxCandidates: 10_000,
} as const;

function boundedLimit(value: number | undefined, defaultValue: number, hardLimit: number): number {
    if (value === undefined || !Number.isFinite(value)) {
        return defaultValue;
    }
    return Math.min(hardLimit, Math.max(0, Math.floor(value)));
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
}

function appendPath(path: readonly (string | number)[], key: string, array: boolean): (string | number)[] {
    const part: string | number =
        array && /^(?:0|[1-9]\d*)$/.test(key) && Number(key) < 0xffff_ffff ? Number(key) : key;
    return [...path, part];
}

/**
 * Finds exact string references in object definitions' `common` and `native` data.
 * `_id`, runtime states, and files are deliberately not scanned.
 *
 * @param objects Object definitions to inspect.
 * @param targetIds Exact string IDs to find.
 * @param options Traversal and output limits; all limits have hard upper bounds.
 */
export function findObjectReferences(
    objects: readonly unknown[],
    targetIds: readonly string[],
    options: ObjectReferenceScanOptions = {},
): ObjectReferenceScanResult {
    const maxDepth = boundedLimit(options.maxDepth, DEFAULT_LIMITS.maxDepth, HARD_LIMITS.maxDepth);
    const maxObjects = boundedLimit(options.maxObjects, DEFAULT_LIMITS.maxObjects, HARD_LIMITS.maxObjects);
    const maxNodes = boundedLimit(options.maxNodes, DEFAULT_LIMITS.maxNodes, HARD_LIMITS.maxNodes);
    const maxCandidates = boundedLimit(options.maxCandidates, DEFAULT_LIMITS.maxCandidates, HARD_LIMITS.maxCandidates);
    const targets = new Set(targetIds);
    const candidates: ObjectReferenceCandidate[] = [];
    let complete = true;
    let visitedNodes = 0;
    let stopped = false;

    const visit = (
        value: unknown,
        path: (string | number)[],
        depth: number,
        objectId: string | undefined,
        kind: ObjectReferenceCandidate['kind'],
        ancestors: WeakSet<object>,
    ): void => {
        if (stopped) {
            return;
        }
        if (depth > maxDepth) {
            complete = false;
            return;
        }
        if (visitedNodes >= maxNodes) {
            complete = false;
            stopped = true;
            return;
        }
        visitedNodes++;

        if (typeof value === 'string') {
            if (!targets.has(value) || objectId === value) {
                return;
            }
            if (objectId === undefined) {
                complete = false;
                return;
            }
            if (candidates.length >= maxCandidates) {
                complete = false;
                stopped = true;
                return;
            }
            candidates.push({ objectId, targetId: value, path, kind });
            return;
        }
        if (!isRecord(value)) {
            return;
        }
        if (ancestors.has(value)) {
            complete = false;
            return;
        }

        ancestors.add(value);
        try {
            for (const key in value) {
                if (!Object.prototype.hasOwnProperty.call(value, key)) {
                    continue;
                }
                let child: unknown;
                try {
                    child = value[key];
                } catch {
                    complete = false;
                    continue;
                }
                const childPath = appendPath(path, key, Array.isArray(value));
                const childDepth = depth + 1;
                visit(child, childPath, childDepth, objectId, kind, ancestors);
                if (stopped) {
                    break;
                }
            }
        } catch {
            complete = false;
        } finally {
            ancestors.delete(value);
        }
    };

    const objectCount = Math.min(objects.length, maxObjects);
    if (objects.length > objectCount) {
        complete = false;
    }

    for (let index = 0; index < objectCount && !stopped; index++) {
        const object = objects[index];
        if (!isRecord(object) || Array.isArray(object)) {
            complete = false;
            continue;
        }

        let objectId: string | undefined;
        let type: unknown;
        try {
            if (Object.prototype.hasOwnProperty.call(object, '_id') && typeof object._id === 'string') {
                objectId = object._id;
            }
            type = Object.prototype.hasOwnProperty.call(object, 'type') ? object.type : undefined;
        } catch {
            complete = false;
        }

        const kind: ObjectReferenceCandidate['kind'] = type === 'enum' ? 'enum' : 'object';
        const ancestors = new WeakSet<object>();
        for (const field of ['common', 'native'] as const) {
            if (!Object.prototype.hasOwnProperty.call(object, field)) {
                continue;
            }
            let value: unknown;
            try {
                value = object[field];
            } catch {
                complete = false;
                continue;
            }
            visit(value, [field], -1, objectId, kind, ancestors);
            if (stopped) {
                break;
            }
        }
    }

    return { candidates, complete };
}
