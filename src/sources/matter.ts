import type { Candidate, Extraction } from '../model';
import { diagnostic, instanceNumber, isRecord, makeCandidate, source } from './shared';

function addEntry(
    candidates: ReturnType<typeof makeCandidate>[],
    sourceId: string,
    instance: string,
    owner: any,
    path: (string | number)[],
    entry: any,
    deleted = false,
): void {
    if (!isRecord(entry)) {
        return;
    }
    const inactive = deleted || entry.enabled === false || entry.deleted === true;
    const id = typeof entry.oid === 'string' ? entry.oid : undefined;
    if (id) {
        candidates.push(
            makeCandidate(
                sourceId,
                instance,
                id,
                ['state', 'channel', 'device', 'folder'],
                'link',
                'matter-device',
                { objectId: owner._id, path: [...path, 'oid'] },
                { inactive },
            ),
        );
    }
    const override = entry.additionalStateData;
    if (isRecord(override)) {
        for (const [key, value] of Object.entries(override)) {
            if (isRecord(value) && typeof value.id === 'string' && value.id) {
                candidates.push(
                    makeCandidate(
                        sourceId,
                        instance,
                        value.id,
                        ['state'],
                        'link',
                        'matter-state-override',
                        { objectId: owner._id, path: [...path, 'additionalStateData', key, 'id'] },
                        { inactive },
                    ),
                );
            }
        }
    }
}
export const matterSource = source('matter', 'matter', (_ctx, instanceId, objects): Extraction => {
    const candidates: Candidate[] = [];
    const diagnostics = [];
    for (const obj of objects) {
        if (obj.type !== 'channel') {
            continue;
        }
        const match = obj._id.match(
            new RegExp(`^matter\\.${instanceNumber(instanceId, 'matter')}\\.(devices|bridges)\\.([^.]*)$`),
        );
        if (!match || !isRecord(obj.native)) {
            continue;
        }
        const deleted = obj.native.deleted === true;
        const kind = match[1];
        if (kind === 'devices') {
            addEntry(candidates, 'matter', instanceId, obj, ['native'], obj.native, deleted);
        } else {
            const list = Array.isArray(obj.native.list) ? obj.native.list : [];
            for (let i = 0; i < list.length; i++) {
                addEntry(candidates, 'matter', instanceId, obj, ['native', 'list', i], list[i], deleted);
            }
            if (!list.length) {
                diagnostics.push(diagnostic('empty-matter-bridge', { objectId: obj._id }));
            }
        }
    }
    return { instanceId, coverage: 'complete', candidates, diagnostics };
});
