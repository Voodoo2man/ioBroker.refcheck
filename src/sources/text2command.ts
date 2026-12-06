import type { Extraction } from '../model';
import { asString, diagnostic, instanceNumber, isRecord, makeCandidate, source } from './shared';

const templates: Record<string, Array<{ index: number; usage: 'read' | 'write' }>> = {
    whatTimeIsIt: [],
    whatIsYourName: [],
    outsideTemperature: [{ index: 0, usage: 'read' }],
    insideTemperature: [{ index: 0, usage: 'read' }],
    functionOnOff: [],
    blindsUpDown: [],
    sendText: [{ index: 0, usage: 'write' }],
    userDeviceControl: [{ index: 0, usage: 'write' }],
    userQuery: [
        { index: 0, usage: 'read' },
        { index: 2, usage: 'read' },
    ],
    buildAnswer: [],
    goodBoy: [],
    thankYou: [],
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
        const hasRules = Object.prototype.hasOwnProperty.call(native, 'rules');
        if (hasRules && !Array.isArray(native.rules)) {
            coverage = 'partial';
            diagnostics.push(diagnostic('invalid-command-rules', { objectId: obj?._id, path: ['native', 'rules'] }));
        }
        const rules = Array.isArray(native.rules) ? native.rules : [];
        for (let ri = 0; ri < rules.length; ri++) {
            const rule = rules[ri];
            if (!isRecord(rule)) {
                coverage = 'partial';
                diagnostics.push(
                    diagnostic('invalid-command-rule', { objectId: obj?._id, path: ['native', 'rules', ri] }),
                );
                continue;
            }
            const template = asString(rule.template);
            if (!template || !Object.prototype.hasOwnProperty.call(templates, template)) {
                coverage = 'partial';
                diagnostics.push(
                    diagnostic('unknown-command-template', {
                        objectId: obj?._id,
                        path: ['native', 'rules', ri, 'template'],
                    }),
                );
                continue;
            }
            const ruleName = asString(rule.name)?.trim().slice(0, 200).trimEnd() || undefined;
            if (!templates[template].length) {
                continue;
            }
            if (rule.args !== undefined && !Array.isArray(rule.args)) {
                coverage = 'partial';
                diagnostics.push(
                    diagnostic('invalid-command-arguments', {
                        objectId: obj?._id,
                        path: ['native', 'rules', ri, 'args'],
                    }),
                );
                continue;
            }
            const args = Array.isArray(rule.args) ? rule.args : [];
            for (const slot of templates[template]) {
                const rawId = args[slot.index];
                if (rawId === undefined || rawId === null || rawId === '') {
                    continue;
                }
                const id = asString(rawId);
                if (!id) {
                    coverage = 'partial';
                    diagnostics.push(
                        diagnostic('invalid-command-argument', {
                            objectId: obj?._id,
                            path: ['native', 'rules', ri, 'args', slot.index],
                        }),
                    );
                    continue;
                }
                candidates.push(
                    makeCandidate('text2command', instanceId, id, ['state'], slot.usage, 'command-argument', {
                        objectId: obj?._id,
                        path: ['native', 'rules', ri, 'args', slot.index],
                        label: ruleName,
                    }),
                );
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
