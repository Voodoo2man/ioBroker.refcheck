import type { Extraction } from '../model';
import { instanceNumber, makeCandidate, source } from './shared';

const MAX_CSV_TOKENS = 1000;
const SERIAL_SHAPE = /^[A-Za-z0-9_-]{1,64}$/;

export const alexa2Source = source('alexa2', 'alexa2', async (ctx, instanceId): Promise<Extraction> => {
    const index = instanceNumber(instanceId, 'alexa2');
    const prefix = `alexa2.${index}.Echo-Devices.`;
    const states = await ctx.objects('state', prefix);
    const stateIds = new Set(states.map(o => o._id));
    const candidates = [];
    const diagnostics: Extraction['diagnostics'] = [];
    let coverage: Extraction['coverage'] = 'complete';
    const failed = (objectId: string): void => {
        coverage = 'partial';
        diagnostics.push({ code: 'alexa-state-read-failed', location: { objectId } });
    };

    for (const stateObj of states) {
        const match = stateObj._id.match(
            new RegExp(`^alexa2\\.${index}\\.Echo-Devices\\.([^.]+)\\.Info\\.(multiroomMembers|multiroomParents)$`),
        );
        if (!match) {
            continue;
        }
        const [, ownerSerial, field] = match;
        let state;
        try {
            state = await ctx.state(stateObj._id);
        } catch {
            failed(stateObj._id);
            continue;
        }
        const csv = state?.val;
        if (typeof csv !== 'string') {
            coverage = 'partial';
            diagnostics.push({ code: 'alexa-invalid-csv-state', location: { objectId: stateObj._id } });
            continue;
        }

        const activeFlag = field === 'multiroomMembers' ? 'isMultiroomDevice' : 'isMultiroomMember';
        const activeStateId = `${prefix}${ownerSerial}.Info.${activeFlag}`;
        let activeState = null;
        let activeStateReadFailed = false;
        try {
            activeState = await ctx.state(activeStateId);
        } catch {
            failed(activeStateId);
            activeStateReadFailed = true;
        }
        const inactive = activeState?.val === false;
        const tokens = csv.split(',');
        if (tokens.length > MAX_CSV_TOKENS) {
            coverage = 'partial';
            diagnostics.push({ code: 'alexa-csv-token-cap', location: { objectId: stateObj._id } });
        }

        for (let tokenIndex = 0; tokenIndex < Math.min(tokens.length, MAX_CSV_TOKENS); tokenIndex++) {
            const token = tokens[tokenIndex].trim();
            if (!token) {
                continue;
            }
            if (!SERIAL_SHAPE.test(token)) {
                coverage = 'partial';
                diagnostics.push({
                    code: 'alexa-invalid-serial-shape',
                    location: { objectId: stateObj._id, path: ['state', 'val'], label: `${field}[${tokenIndex}]` },
                });
                continue;
            }

            const targetId = `${prefix}${token}`;
            const serialStateId = `${targetId}.Info.serialNumber`;
            let serialState = null;
            if (stateIds.has(serialStateId)) {
                try {
                    serialState = await ctx.state(serialStateId);
                } catch {
                    failed(serialStateId);
                }
            }
            const locallyProven = serialState?.val === token;
            candidates.push(
                makeCandidate(
                    'alexa2',
                    instanceId,
                    targetId,
                    ['device'],
                    'link',
                    'multiroom-member',
                    {
                        objectId: stateObj._id,
                        path: ['state', 'val'],
                        label: `${field}[${tokenIndex}]`,
                    },
                    { inactive, uncertain: !locallyProven || activeStateReadFailed },
                ),
            );
        }
    }
    return { instanceId, coverage, candidates, diagnostics };
});
