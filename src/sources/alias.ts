import type { Candidate, Extraction, ScanContext } from '../model';
import { makeCandidate } from './shared';

export const aliasSource = {
    id: 'alias',
    async *collect(ctx: ScanContext): AsyncIterable<Extraction> {
        const candidates: Candidate[] = [];
        const objects = await ctx.objects('state', 'alias.0.');
        for (const obj of objects) {
            if (!obj._id.startsWith('alias.0.') || obj.type !== 'state') {
                continue;
            }
            const value = obj.common?.alias?.id;
            if (typeof value === 'string' && value) {
                candidates.push(
                    makeCandidate(
                        'alias',
                        'alias.0',
                        value,
                        ['state'],
                        'link',
                        'alias-target',
                        { objectId: obj._id, path: ['common', 'alias', 'id'] },
                        { invalid: value.startsWith('alias.') },
                    ),
                );
            } else if (value && typeof value === 'object' && !Array.isArray(value)) {
                for (const direction of ['read', 'write'] as const) {
                    const id = (value as Record<string, unknown>)[direction];
                    if (typeof id === 'string' && id) {
                        candidates.push(
                            makeCandidate(
                                'alias',
                                'alias.0',
                                id,
                                ['state'],
                                direction,
                                'alias-target',
                                { objectId: obj._id, path: ['common', 'alias', 'id', direction] },
                                { invalid: id.startsWith('alias.') },
                            ),
                        );
                    }
                }
            }
        }
        yield { instanceId: 'alias.0', coverage: 'complete', candidates, diagnostics: [] };
    },
};
