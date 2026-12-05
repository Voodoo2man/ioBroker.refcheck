const aliasNamespacePrefix = 'alias.0.';
const maxAliasIdLength = 2048;
const safeObjectId = /^[\p{L}\p{N}_$-][\p{L}\p{M}\p{N}_$-]*(?:\.[\p{L}\p{N}_$-][\p{L}\p{M}\p{N}_$-]*)*$/u;
const safeAliasObjectId =
    /^[\p{L}\p{N}_$-](?:[\p{L}\p{M}\p{N}_$ -]*[\p{L}\p{M}\p{N}_$-])?(?:\.[\p{L}\p{N}_$-](?:[\p{L}\p{M}\p{N}_$ -]*[\p{L}\p{M}\p{N}_$-])?)*$/u;
const findingKeyPattern = /^[a-f0-9]{64}$/u;

export type AliasTargetDirection = 'id' | 'read' | 'write';

export interface AliasDeletionEvidence {
    key: string;
    aliasId: string;
    targetId: string;
    direction: AliasTargetDirection;
    kind: 'alias-target' | 'alias-target-unconfigured';
    outcome: 'missing' | 'type-conflict' | 'invalid';
}

export interface SimpleMissingAliasEvidence {
    key: string;
    aliasId: string;
    targetId: string;
}

export interface AliasStateObject {
    type: 'state';
    common: {
        alias: Record<string, unknown>;
    };
}

export interface UnconfiguredAliasCandidate {
    type: 'state';
    common: {
        alias?: Record<string, unknown> | null;
    };
}

function stateCommon(value: unknown): Record<string, unknown> | undefined {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        return undefined;
    }

    const object = value as { type?: unknown; common?: unknown };
    if (object.type !== 'state' || object.common === null || typeof object.common !== 'object') {
        return undefined;
    }
    return Array.isArray(object.common) ? undefined : (object.common as Record<string, unknown>);
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function aliasDeletionObjectIsActive(value: unknown): boolean {
    const common = stateCommon(value);
    const native = isRecord(value) ? value.native : undefined;
    return (
        common !== undefined &&
        common.enabled !== false &&
        isRecord(native) &&
        native.enabled !== false &&
        native.deleted !== true
    );
}

export function isDeletableAliasId(value: unknown): value is string {
    return (
        typeof value === 'string' &&
        value.length > aliasNamespacePrefix.length &&
        value.length <= maxAliasIdLength &&
        value.startsWith(aliasNamespacePrefix) &&
        safeAliasObjectId.test(value)
    );
}

export function aliasDeletionEvidence(value: unknown): AliasDeletionEvidence | undefined {
    if (!isRecord(value)) {
        return undefined;
    }
    const location = isRecord(value.location) ? value.location : undefined;
    const path = location?.path;
    const aliasId = location?.objectId;
    const targetId = value.targetId;
    const kind = value.kind;
    const outcome = value.outcome;
    const direction: AliasTargetDirection | undefined =
        Array.isArray(path) && path.length === 3 && path[0] === 'common' && path[1] === 'alias' && path[2] === 'id'
            ? 'id'
            : Array.isArray(path) &&
                path.length === 4 &&
                path[0] === 'common' &&
                path[1] === 'alias' &&
                path[2] === 'id' &&
                (path[3] === 'read' || path[3] === 'write')
              ? path[3]
              : undefined;
    if (
        typeof value.key !== 'string' ||
        !findingKeyPattern.test(value.key) ||
        value.sourceId !== 'alias' ||
        value.instanceId !== 'alias.0' ||
        (kind !== 'alias-target' && kind !== 'alias-target-unconfigured') ||
        (outcome !== 'missing' && outcome !== 'type-conflict' && outcome !== 'invalid') ||
        (value.stale !== undefined && value.stale !== false) ||
        (value.inactive !== undefined && value.inactive !== false) ||
        !isDeletableAliasId(aliasId) ||
        typeof targetId !== 'string' ||
        (kind === 'alias-target-unconfigured' ? targetId !== '' : targetId === '') ||
        !direction
    ) {
        return undefined;
    }
    return { key: value.key, aliasId, targetId, direction, kind, outcome };
}

export function simpleMissingAliasEvidence(value: unknown): SimpleMissingAliasEvidence | undefined {
    const evidence = aliasDeletionEvidence(value);
    if (
        !evidence ||
        evidence.direction !== 'id' ||
        evidence.kind !== 'alias-target' ||
        evidence.outcome !== 'missing' ||
        !isRecord(value) ||
        value.usage !== 'link' ||
        !Array.isArray(value.expected) ||
        value.expected.length !== 1 ||
        value.expected[0] !== 'state' ||
        evidence.targetId.length > maxAliasIdLength ||
        evidence.targetId.trim() !== evidence.targetId ||
        evidence.targetId.startsWith('alias.') ||
        !safeObjectId.test(evidence.targetId)
    ) {
        return undefined;
    }
    return { key: evidence.key, aliasId: evidence.aliasId, targetId: evidence.targetId };
}

export function aliasDeletionObjectMatches(value: unknown, evidence: AliasDeletionEvidence): boolean {
    if (
        !isRecord(value) ||
        value.type !== 'state' ||
        value._id !== evidence.aliasId ||
        !aliasDeletionObjectIsActive(value)
    ) {
        return false;
    }
    const common = value.common as Record<string, unknown>;
    const alias = common.alias;
    if (evidence.direction === 'id' && evidence.targetId === '') {
        if (alias == null || !isRecord(alias)) {
            return true;
        }
        const id = alias.id;
        return !isRecord(id) && (typeof id !== 'string' || id === '');
    }
    if (!isRecord(alias)) {
        return false;
    }
    const id = alias.id;
    if (evidence.direction === 'id') {
        return typeof id === 'string' && normalizedTarget(id) === evidence.targetId;
    }
    return isRecord(id) && normalizedTarget(id[evidence.direction]) === evidence.targetId;
}

function normalizedTarget(value: unknown): string {
    return typeof value === 'string' && value.trim() ? value : '';
}

export function simpleAliasObjectMatches(value: unknown, evidence: SimpleMissingAliasEvidence): boolean {
    return aliasDeletionObjectMatches(value, {
        ...evidence,
        direction: 'id',
        kind: 'alias-target',
        outcome: 'missing',
    });
}

function canonical(value: unknown): string {
    if (Array.isArray(value)) {
        return `[${value.map(canonical).join(',')}]`;
    }
    if (isRecord(value)) {
        return `{${Object.keys(value)
            .sort()
            .map(key => `${JSON.stringify(key)}:${canonical(value[key])}`)
            .join(',')}}`;
    }
    const encoded = JSON.stringify(value);
    if (encoded === undefined) {
        throw new Error('Object is not JSON serializable');
    }
    return encoded;
}

export function aliasObjectFingerprint(value: unknown): string {
    const json = JSON.stringify(value);
    if (json === undefined) {
        throw new Error('Object is not JSON serializable');
    }
    return canonical(JSON.parse(json) as unknown);
}

export function isAliasStateObject(value: unknown): value is AliasStateObject {
    const common = stateCommon(value);
    return common !== undefined && isRecord(common.alias);
}

// This only identifies an unconfigured candidate; callers must separately authorize the matching finding.
export function isUnconfiguredAliasCandidate(value: unknown): value is UnconfiguredAliasCandidate {
    const common = stateCommon(value);
    if (common === undefined) {
        return false;
    }
    return (
        common.alias === undefined ||
        common.alias === null ||
        (isRecord(common.alias) && Object.keys(common.alias).length === 0)
    );
}

export class AliasObjectChangedError extends Error {
    constructor() {
        super('Alias object changed or is unsafe to delete');
        this.name = 'AliasObjectChangedError';
    }
}

function targetString(value: unknown): string {
    return typeof value === 'string' && value.trim() ? value : '';
}

function currentAliasTarget(value: unknown, direction: AliasTargetDirection): string | undefined {
    const common = stateCommon(value);
    if (!common) {
        return undefined;
    }

    const alias = common.alias;
    const id = isRecord(alias) ? alias.id : undefined;
    if (direction === 'id') {
        return isRecord(id) ? undefined : targetString(id);
    }
    if (!isRecord(id)) {
        return undefined;
    }
    return targetString(id[direction]);
}

export async function deleteAliasObjectSafely(
    aliasId: unknown,
    direction: AliasTargetDirection,
    expectedTargetId: string,
    getObject: (id: string) => Promise<unknown>,
    deleteObject: (id: string) => Promise<void>,
): Promise<void> {
    if (
        !isDeletableAliasId(aliasId) ||
        (direction !== 'id' && direction !== 'read' && direction !== 'write') ||
        typeof expectedTargetId !== 'string'
    ) {
        throw new AliasObjectChangedError();
    }

    const object = await getObject(aliasId);
    if (
        (!isAliasStateObject(object) && !isUnconfiguredAliasCandidate(object)) ||
        (object as { _id?: unknown })._id !== aliasId ||
        !aliasDeletionObjectIsActive(object) ||
        currentAliasTarget(object, direction) !== expectedTargetId
    ) {
        throw new AliasObjectChangedError();
    }

    await deleteObject(aliasId);
}
