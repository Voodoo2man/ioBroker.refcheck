import type { Extraction, Source } from '../model';
import { diagnostic, isRecord, makeCandidate, markInstanceInactive, type Obj } from './shared';

export const eventlistSource: Source = {
    id: 'eventlist',
    async *collect(ctx) {
        let instances: Obj[];
        try {
            instances = await ctx.objects('instance', 'system.adapter.eventlist.');
        } catch {
            yield {
                instanceId: '',
                coverage: 'error',
                candidates: [],
                diagnostics: [{ code: 'instance-list-failed' }],
            };
            return;
        }
        const valid = instances.filter(instance => instance._id.startsWith('system.adapter.eventlist.'));
        if (!valid.length) {
            yield { instanceId: 'eventlist.*', coverage: 'not-installed', candidates: [], diagnostics: [] };
            return;
        }

        let stateObjects: Obj[] = [];
        let complete = true;
        let objectListError = false;
        try {
            const collection = await ctx.allObjects();
            stateObjects = collection.objects.filter(object => object.type === 'state');
            complete = collection.complete;
        } catch {
            objectListError = true;
        }

        for (const instance of valid) {
            if (ctx.signal.aborted) {
                return;
            }
            const instanceId = instance._id.slice('system.adapter.'.length);
            if (objectListError) {
                yield {
                    instanceId,
                    coverage: 'error',
                    candidates: [],
                    diagnostics: [diagnostic('eventlist-object-list-failed', { objectId: instance._id })],
                };
                continue;
            }
            const instanceNumber = instanceId.slice('eventlist.'.length);
            const customKey = `eventlist.${instanceNumber}`;
            const candidates = [];
            const diagnostics: Extraction['diagnostics'] = [];
            let coverage: Extraction['coverage'] = complete ? 'complete' : 'partial';
            if (!complete) {
                diagnostics.push(diagnostic('object-list-incomplete'));
            }

            for (const object of stateObjects) {
                const custom = object.common?.custom;
                if (!isRecord(custom) || !(customKey in custom)) {
                    continue;
                }
                const config = custom[customKey];
                if (!isRecord(config) || typeof config.enabled !== 'boolean') {
                    coverage = 'partial';
                    diagnostics.push(
                        diagnostic('unrecognized-eventlist-configuration', {
                            objectId: object._id,
                            path: ['common', 'custom', customKey],
                        }),
                    );
                    continue;
                }
                if (!config.enabled) {
                    continue;
                }
                const location = { objectId: object._id, path: ['common', 'custom', customKey] };
                candidates.push(
                    makeCandidate(
                        'eventlist',
                        instanceId,
                        object._id,
                        ['state'],
                        'read',
                        'eventlist-observed-state',
                        location,
                    ),
                    makeCandidate(
                        'eventlist',
                        instanceId,
                        object._id,
                        ['state'],
                        'trigger',
                        'eventlist-state-change',
                        location,
                    ),
                );
            }

            const extraction = { instanceId, coverage, candidates, diagnostics } satisfies Extraction;
            yield markInstanceInactive(extraction, instance);
        }
    },
};
