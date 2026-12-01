import type { Candidate, Extraction, ScanContext } from '../model';
import { enabled, makeCandidate } from './shared';

export const aliasSource = {
    id: 'alias',
    async *collect(ctx: ScanContext): AsyncIterable<Extraction> {
        const candidates: Candidate[] = [];
        const objects = await ctx.objects('state', 'alias.0.');
        for (const obj of objects) {
            if (!obj._id.startsWith('alias.0.') || obj.type !== 'state') {
                continue;
            }
            const addTarget = (value: unknown, direction?: 'read' | 'write'): void => {
                const id = typeof value === 'string' && value.trim() ? value : '';
                const path = ['common', 'alias', 'id'];
                if (direction) {
                    path.push(direction);
                }
                candidates.push(
                    makeCandidate(
                        'alias',
                        'alias.0',
                        id,
                        ['state'],
                        direction ?? 'link',
                        id ? 'alias-target' : 'alias-target-unconfigured',
                        { objectId: obj._id, path },
                        { invalid: !id || id.startsWith('alias.'), inactive: !enabled(obj) },
                    ),
                );
            };
            const value = obj.common?.alias?.id;
            if (value && typeof value === 'object' && !Array.isArray(value)) {
                addTarget(value.read, 'read');
                addTarget(value.write, 'write');
            } else {
                addTarget(value);
            }
        }
        yield { instanceId: 'alias.0', coverage: 'complete', candidates, diagnostics: [] };
    },
};
