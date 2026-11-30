const aliasNamespacePrefix = 'alias.0.';
const maxAliasIdLength = 2048;
const safeObjectId = /^[\p{L}\p{N}_$-][\p{L}\p{M}\p{N}_$-]*(?:\.[\p{L}\p{N}_$-][\p{L}\p{M}\p{N}_$-]*)*$/u;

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

export function isDeletableAliasId(value: unknown): value is string {
    return (
        typeof value === 'string' &&
        value.length > aliasNamespacePrefix.length &&
        value.length <= maxAliasIdLength &&
        value.startsWith(aliasNamespacePrefix) &&
        safeObjectId.test(value)
    );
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

export type AliasTargetDirection = 'id' | 'read' | 'write';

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
        currentAliasTarget(object, direction) !== expectedTargetId
    ) {
        throw new AliasObjectChangedError();
    }

    await deleteObject(aliasId);
}
