import type { Extraction } from '../model';
import { asString, diagnostic, instanceNumber, isRecord, makeCandidate, source } from './shared';

const allowed: Record<string, Array<{ index: number; usage: 'read' | 'write' }>> = {
    outsideTemperature: [{ index: 0, usage: 'read' }],
    insideTemperature: [{ index: 0, usage: 'read' }],
    sendText: [{ index: 0, usage: 'write' }],
    userDeviceControl: [{ index: 0, usage: 'write' }],
    userQuery: [
        { index: 0, usage: 'read' },
        { index: 2, usage: 'read' },
    ],
};
export const text2commandSource = source(
    'text2command',
    'text2command',
    async (ctx, instanceId): Promise<Extraction> => {
        const obj = await ctx.object(`system.adapter.text2command.${instanceNumber(instanceId, 'text2command')}`);
        const native = isRecord(obj?.native) ? obj.native : {};
        const candidates = [];
        const diagnostics = [];
        let coverage: Extraction['coverage'] = 'complete';
        const rules = Array.isArray(native.rules) ? native.rules : [];
        for (let ri = 0; ri < rules.length; ri++) {
            const rule = rules[ri];
            if (!isRecord(rule)) {
                continue;
            }
            const template = asString(rule.template);
            if (!template || !allowed[template]) {
                coverage = 'partial';
                diagnostics.push(
                    diagnostic('unknown-command-template', {
                        objectId: obj?._id,
                        path: ['native', 'rules', ri, 'template'],
                    }),
                );
                continue;
            }
            const args = Array.isArray(rule.args) ? rule.args : [];
            for (const slot of allowed[template]) {
                const id = asString(args[slot.index]);
                if (id) {
                    candidates.push(
                        makeCandidate('text2command', instanceId, id, ['state'], slot.usage, 'command-argument', {
                            objectId: obj?._id,
                            path: ['native', 'rules', ri, 'args', slot.index],
                            label: template,
                        }),
                    );
                }
            }
        }
        const processorId = asString(native.processorId);
        if (processorId) {
            candidates.push(
                makeCandidate('text2command', instanceId, processorId, ['state'], 'write', 'processor', {
                    objectId: obj?._id,
                    path: ['native', 'processorId'],
                }),
            );
        }
        const sayit = asString(native.sayitInstance);
        if (sayit) {
            candidates.push(
                makeCandidate('text2command', instanceId, sayit, ['state'], 'write', 'speech-output', {
                    objectId: obj?._id,
                    path: ['native', 'sayitInstance'],
                }),
            );
        }
        return { instanceId, coverage, candidates, diagnostics };
    },
);
