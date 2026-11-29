import type { Extraction } from '../model';
import { instanceNumber, makeCandidate, source } from './shared';

export const alexa2Source = source('alexa2', 'alexa2', async (ctx, instanceId): Promise<Extraction> => {
    const index = instanceNumber(instanceId, 'alexa2');
    const prefix = `alexa2.${index}.Echo-Devices.`;
    const states = await ctx.objects('state', prefix);
    const stateIds = new Set(states.map(o => o._id));
    const candidates = [];
    for (const stateObj of states) {
        const match = stateObj._id.match(
            new RegExp(`^alexa2\\.${index}\\.Echo-Devices\\.([^.]+)\\.Info\\.(multiroomMembers|multiroomParents)$`),
        );
        if (!match) {
            continue;
        }
        const [, ownerSerial, field] = match;
        const state = await ctx.state(stateObj._id);
        const csv = state?.val;
        if (typeof csv !== 'string') {
            continue;
        }
        const activeFlag = field === 'multiroomMembers' ? 'isMultiroomDevice' : 'isMultiroomMember';
        const activeState = await ctx.state(`${prefix}${ownerSerial}.Info.${activeFlag}`);
        const inactive = activeState?.val === false;
        for (const token of csv
            .split(',')
            .map(s => s.trim())
            .filter(Boolean)) {
            const targetId = `${prefix}${token}`;
            const serialStateId = `${targetId}.Info.serialNumber`;
            const serialState = stateIds.has(serialStateId) ? await ctx.state(serialStateId) : null;
            const locallyProven = serialState?.val === token;
            candidates.push(
                makeCandidate(
                    'alexa2',
                    instanceId,
                    targetId,
                    ['device'],
                    'link',
                    'multiroom-member',
                    { objectId: stateObj._id, path: ['state', 'val'], label: field },
                    { inactive, uncertain: !locallyProven },
                ),
            );
        }
    }
    return { instanceId, coverage: 'complete', candidates, diagnostics: [] };
});
