import type { Candidate, Extraction } from '../model';
import { diagnostic, instanceNumber, isRecord, makeCandidate, source } from './shared';

function addEntry(
    candidates: ReturnType<typeof makeCandidate>[],
    diagnostics: Extraction['diagnostics'],
    sourceId: string,
    instance: string,
    owner: any,
    path: (string | number)[],
    entry: unknown,
    inheritedInactive: boolean,
): void {
    if (!isRecord(entry)) {
        diagnostics.push(diagnostic('malformed-matter-entry', { objectId: owner._id, path }));
        return;
    }
    const inactive = inheritedInactive || entry.enabled === false || entry.deleted === true;
    if (typeof entry.enabled !== 'boolean') {
        diagnostics.push(diagnostic('malformed-matter-enabled', { objectId: owner._id, path: [...path, 'enabled'] }));
    }
    if (entry.deleted !== undefined && typeof entry.deleted !== 'boolean') {
        diagnostics.push(diagnostic('malformed-matter-deleted', { objectId: owner._id, path: [...path, 'deleted'] }));
    }
    if (typeof entry.oid === 'string' && entry.oid) {
        candidates.push(
            makeCandidate(
                sourceId,
                instance,
                entry.oid,
                ['state', 'channel', 'device', 'folder'],
                'link',
                'matter-device',
                {
                    objectId: owner._id,
                    path: [...path, 'oid'],
                },
                { inactive },
            ),
        );
    } else {
        diagnostics.push(diagnostic('malformed-matter-oid', { objectId: owner._id, path: [...path, 'oid'] }));
    }
    if (entry.additionalStateData !== undefined) {
        if (!isRecord(entry.additionalStateData)) {
            diagnostics.push(
                diagnostic('malformed-matter-additional-state-data', {
                    objectId: owner._id,
                    path: [...path, 'additionalStateData'],
                }),
            );
        } else {
            for (const [key, value] of Object.entries(entry.additionalStateData)) {
                if (!isRecord(value)) {
                    diagnostics.push(
                        diagnostic('malformed-matter-state-override', {
                            objectId: owner._id,
                            path: [...path, 'additionalStateData', key],
                        }),
                    );
                } else if (typeof value.id === 'string' && value.id) {
                    candidates.push(
                        makeCandidate(
                            sourceId,
                            instance,
                            value.id,
                            ['state'],
                            'link',
                            'matter-state-override',
                            {
                                objectId: owner._id,
                                path: [...path, 'additionalStateData', key, 'id'],
                            },
                            { inactive },
                        ),
                    );
                } else if (value.id !== undefined) {
                    diagnostics.push(
                        diagnostic('malformed-matter-state-override-id', {
                            objectId: owner._id,
                            path: [...path, 'additionalStateData', key, 'id'],
                        }),
                    );
                }
            }
        }
    }
}
export const matterSource = source(
    'matter',
    'matter',
    (_ctx, instanceId, objects): Extraction => {
        const candidates: Candidate[] = [];
        const diagnostics: Extraction['diagnostics'] = [];
        const namespacePrefix = `matter.${instanceNumber(instanceId, 'matter')}.`;
        for (const obj of objects) {
            if (obj.type !== 'channel') {
                continue;
            }
            const suffix = obj._id.startsWith(namespacePrefix) ? obj._id.slice(namespacePrefix.length).split('.') : [];
            if (suffix.length === 2 && !['devices', 'bridges', 'controller'].includes(suffix[0])) {
                diagnostics.push(diagnostic('unknown-matter-object-kind', { objectId: obj._id }));
                continue;
            }
            const match = obj._id.match(
                new RegExp(`^matter\\.${instanceNumber(instanceId, 'matter')}\\.(devices|bridges)\\.([^.]*)$`),
            );
            if (!match) {
                continue;
            }
            if (!match[2]) {
                diagnostics.push(diagnostic('malformed-matter-object-id', { objectId: obj._id }));
                continue;
            }
            if (!isRecord(obj.native)) {
                diagnostics.push(diagnostic('malformed-matter-native', { objectId: obj._id }));
                continue;
            }
            const deleted = obj.native.deleted === true;
            if (obj.native.deleted !== undefined && typeof obj.native.deleted !== 'boolean') {
                diagnostics.push(
                    diagnostic('malformed-matter-deleted', { objectId: obj._id, path: ['native', 'deleted'] }),
                );
            }
            if (match[1] === 'devices') {
                addEntry(candidates, diagnostics, 'matter', instanceId, obj, ['native'], obj.native, deleted);
                if (typeof obj.native.type !== 'string' || !obj.native.type) {
                    diagnostics.push(
                        diagnostic('malformed-matter-type', { objectId: obj._id, path: ['native', 'type'] }),
                    );
                }
            } else {
                if (!Array.isArray(obj.native.list)) {
                    diagnostics.push(
                        diagnostic('malformed-matter-bridge-list', { objectId: obj._id, path: ['native', 'list'] }),
                    );
                    continue;
                }
                if (typeof obj.native.enabled !== 'boolean') {
                    diagnostics.push(
                        diagnostic('malformed-matter-enabled', { objectId: obj._id, path: ['native', 'enabled'] }),
                    );
                }
                const bridgeInactive = deleted || obj.native.enabled === false;
                obj.native.list.forEach((entry: unknown, i: number) => {
                    addEntry(
                        candidates,
                        diagnostics,
                        'matter',
                        instanceId,
                        obj,
                        ['native', 'list', i],
                        entry,
                        bridgeInactive,
                    );
                });
            }
        }
        return { instanceId, coverage: diagnostics.length ? 'partial' : 'complete', candidates, diagnostics };
    },
    'channel',
);
