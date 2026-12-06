import type { ScanContext } from './model';

export interface ScanScope {
    excludedInstances: string[];
    excludedScripts: Record<string, string[]>;
    includedScripts?: Record<string, string[]>;
}

export const defaultScanScope = (): ScanScope => ({ excludedInstances: [], excludedScripts: {}, includedScripts: {} });

function validScriptRules(value: unknown): value is Record<string, string[]> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return false;
    }
    const entries = Object.entries(value);
    return (
        entries.length <= 1000 &&
        entries.every(
            ([id, paths]) =>
                Array.isArray(paths) &&
                paths.length <= 5000 &&
                (paths.length === 0 ||
                    (/^javascript\.\d+$/u.test(id) &&
                        paths.every(
                            path =>
                                typeof path === 'string' &&
                                path.startsWith('script.js.') &&
                                path.length <= 512 &&
                                [...path].every(character => character.charCodeAt(0) >= 32),
                        ))),
        )
    );
}

export function scanScopeValidationError(value: unknown): string | undefined {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return 'scanScope';
    }
    const scope = value as Record<string, unknown>;
    if (
        !Array.isArray(scope.excludedInstances) ||
        scope.excludedInstances.length > 1000 ||
        !scope.excludedInstances.every(id => typeof id === 'string' && /^[a-z][a-z0-9-]*\.\d+$/u.test(id))
    ) {
        return 'scanScope.excludedInstances';
    }
    if (!validScriptRules(scope.excludedScripts)) {
        return 'scanScope.excludedScripts';
    }
    if (scope.includedScripts !== undefined && !validScriptRules(scope.includedScripts)) {
        return 'scanScope.includedScripts';
    }
    const ruleCount = (rules: Record<string, string[]> | undefined): number =>
        Object.values(rules ?? {}).reduce((total, paths) => total + paths.length, 0);
    return ruleCount(scope.excludedScripts) + ruleCount(scope.includedScripts) <= 10000
        ? undefined
        : 'scanScope.scriptRules';
}

export function validScanScope(value: unknown): value is ScanScope {
    return scanScopeValidationError(value) === undefined;
}

export function scriptExcluded(scope: ScanScope, instanceId: string, id: string): boolean {
    let nearestLength = -1;
    let excluded = scope.excludedInstances.includes(instanceId);
    for (const path of scope.excludedScripts[instanceId] ?? []) {
        if ((id === path || id.startsWith(`${path}.`)) && path.length > nearestLength) {
            nearestLength = path.length;
            excluded = true;
        }
    }
    for (const path of scope.includedScripts?.[instanceId] ?? []) {
        if ((id === path || id.startsWith(`${path}.`)) && path.length >= nearestLength) {
            nearestLength = path.length;
            excluded = false;
        }
    }
    return excluded;
}

export function scopedContext(ctx: ScanContext, scope: ScanScope): ScanContext {
    const instancesWithIncludedScripts = new Set(
        Object.entries(scope.includedScripts ?? {})
            .filter(([, paths]) => paths.length > 0)
            .map(([id]) => id),
    );
    const excluded = new Set(
        scope.excludedInstances.filter(id => !instancesWithIncludedScripts.has(id)).map(id => `system.adapter.${id}`),
    );
    return {
        ...ctx,
        async objects(type, prefix) {
            const objects = await ctx.objects(type, prefix);
            return type === 'instance' ? objects.filter(object => !excluded.has(object._id)) : objects;
        },
    };
}
