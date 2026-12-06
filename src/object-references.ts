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

export interface CustomDataPointCandidate {
    objectId: string;
    reasons: ('0_userdata.0' | 'manual-description')[];
}

const MANUAL_DESCRIPTION_TRANSLATIONS = new Set(
    [
        'Manually created',
        'Manuell erzeugt',
        'Creación manual',
        'Créé manuellement',
        'Creato manualmente',
        'Handmatig aangemaakt',
        'Utworzone ręcznie',
        'Criação manual',
        'Создан в админ',
        'Створено вручну',
        '手动创建',
    ].map(normalizeDescription),
);

function normalizeDescription(value: string): string {
    return value.normalize('NFC').trim().toLocaleLowerCase('en-US');
}

function hasManualDescription(desc: unknown): boolean {
    let values: unknown[];
    try {
        values = typeof desc === 'string' ? [desc] : isRecord(desc) ? Object.values(desc) : [];
    } catch {
        return false;
    }
    return values.some(
        value => typeof value === 'string' && MANUAL_DESCRIPTION_TRANSLATIONS.has(normalizeDescription(value)),
    );
}

/**
 * Finds state objects that are custom-data-point candidates. A matching description is a recognition
 * marker only; it does not establish that the object is unused or eligible for deletion.
 *
 * @param objects Objects returned by the existing object API.
 *
 * Marker source, verified at ioBroker.admin v8.3.25 (87a14cdfa75b91d07073fb8603ede5a351b02218):
 * `src-admin/src/components/Object/ObjectAddNewObject.tsx` stores `I18n.t('Manually created')` in
 * `common.desc`; `src-admin/src/i18n/*.json` supplies the translations below. The same key and
 * assignment are present in v6.0.0 and v7.0.0; those checked releases do not add a distinct legacy wording.
 */
export function findCustomDataPointCandidates(objects: readonly unknown[]): CustomDataPointCandidate[] {
    const candidates = new Map<string, Set<CustomDataPointCandidate['reasons'][number]>>();
    for (const object of objects) {
        if (!isRecord(object) || object.type !== 'state' || typeof object._id !== 'string') {
            continue;
        }
        const reasons = candidates.get(object._id) ?? new Set<CustomDataPointCandidate['reasons'][number]>();
        if (object._id.startsWith('0_userdata.0.')) {
            reasons.add('0_userdata.0');
        }
        const common = object.common;
        if (isRecord(common) && hasManualDescription(common.desc)) {
            reasons.add('manual-description');
        }
        if (reasons.size > 0) {
            candidates.set(object._id, reasons);
        }
    }
    return [...candidates].map(([objectId, reasons]) => ({ objectId, reasons: [...reasons] }));
}

const DEFAULT_LIMITS = {
    maxDepth: 32,
    maxObjects: 10_000,
    maxNodes: 50_000,
    maxCandidates: 100_000,
} as const;

const HARD_LIMITS = {
    maxDepth: 64,
    maxObjects: 100_000,
    maxNodes: 1_000_000,
    maxCandidates: 100_000,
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
        objectType: unknown,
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
                if (
                    !Object.prototype.hasOwnProperty.call(value, key) ||
                    (objectType === 'script' && path.length === 1 && path[0] === 'common' && key === 'source')
                ) {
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
                visit(child, childPath, childDepth, objectId, kind, objectType, ancestors);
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
            visit(value, [field], -1, objectId, kind, type, ancestors);
            if (stopped) {
                break;
            }
        }
    }

    return { candidates, complete };
}
