import type { Candidate, Diagnostic, Extraction, Location, ScanContext, Source, TargetType, Usage } from '../model';

export type Obj = ioBroker.Object;
export type Dict = Record<string, any>;

export function isRecord(value: unknown): value is Dict {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function makeCandidate(
    sourceId: string,
    instanceId: string,
    targetId: string,
    expected: readonly TargetType[],
    usage: Usage,
    kind: string,
    location: Location,
    flags: Partial<Pick<Candidate, 'inactive' | 'uncertain' | 'alternativeIds' | 'invalid'>> = {},
): Candidate {
    return { sourceId, instanceId, targetId, expected, usage, kind, location, ...flags };
}

export function source(
    id: string,
    namespace: string,
    extract: (ctx: ScanContext, instanceId: string, objects: Obj[]) => Promise<Extraction> | Extraction,
    collectionType?: 'channel' | 'chart',
): Source {
    return {
        id,
        async *collect(ctx) {
            let instances: Obj[];
            try {
                instances = await ctx.objects('instance', `system.adapter.${namespace}.`);
            } catch {
                yield {
                    instanceId: '',
                    coverage: 'error',
                    candidates: [],
                    diagnostics: [{ code: 'instance-list-failed' }],
                };
                return;
            }
            const valid = instances.filter(o => o._id.startsWith(`system.adapter.${namespace}.`));
            if (!valid.length) {
                yield { instanceId: `${namespace}.*`, coverage: 'not-installed', candidates: [], diagnostics: [] };
                return;
            }
            for (const obj of valid) {
                if (ctx.signal.aborted) {
                    return;
                }
                const instanceId = obj._id.slice('system.adapter.'.length);
                try {
                    const objects = collectionType ? await ctx.objects(collectionType, `${instanceId}.`) : [];
                    yield markInstanceInactive(await extract(ctx, instanceId, objects), obj);
                } catch {
                    yield {
                        instanceId,
                        coverage: 'error',
                        candidates: [],
                        diagnostics: [{ code: 'source-read-failed', location: { objectId: obj._id } }],
                    };
                }
            }
        },
    };
}

export function diagnostic(code: string, location?: Location): Diagnostic {
    return { code, location };
}
export function asString(value: unknown): string | undefined {
    return typeof value === 'string' && value.length > 0 ? value : undefined;
}
export function enabled(o: Obj): boolean {
    return o.common?.enabled !== false && o.native?.enabled !== false && o.native?.deleted !== true;
}
export function markInstanceInactive(extraction: Extraction, instance: Obj): Extraction {
    if (enabled(instance)) {
        return extraction;
    }
    return { ...extraction, candidates: extraction.candidates.map(candidate => ({ ...candidate, inactive: true })) };
}
export function instanceNumber(instanceId: string, namespace: string): string {
    return instanceId.startsWith(`${namespace}.`) ? instanceId.slice(namespace.length + 1) : instanceId;
}
export function objId(o: Obj): string {
    return o._id;
}
export function values(value: unknown): unknown[] {
    return Array.isArray(value) ? value : [];
}
