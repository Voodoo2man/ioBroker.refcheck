import type { Candidate, Extraction } from '../model';
import { asString, diagnostic, isRecord, makeCandidate, source, type Obj } from './shared';

const MAX_CANDIDATES = 20_000;

function sceneLabel(scene: Obj): string | undefined {
    return typeof scene.common?.name === 'string' ? scene.common.name : undefined;
}

export const scenesSource = source('scenes', 'scenes', async (ctx, instanceId): Promise<Extraction> => {
    const sceneInstance = `scene.${instanceId.slice('scenes.'.length)}`;
    const scenes = await ctx.objects('state', `${sceneInstance}.`);
    const candidates: Candidate[] = [];
    const diagnostics: Extraction['diagnostics'] = [];
    let coverage: Extraction['coverage'] = 'complete';
    let candidateLimitReported = false;

    const addReference = (
        objectId: string,
        targetId: string,
        path: (string | number)[],
        usage: 'read' | 'write' | 'trigger',
        kind: string,
        label?: string,
    ): void => {
        if (candidates.length >= MAX_CANDIDATES) {
            coverage = 'partial';
            if (!candidateLimitReported) {
                diagnostics.push(diagnostic('scene-candidate-limit', { objectId }));
                candidateLimitReported = true;
            }
            return;
        }
        candidates.push(
            makeCandidate('scenes', instanceId, targetId, ['state'], usage, kind, {
                objectId,
                path,
                ...(label ? { label } : {}),
            }),
        );
    };

    for (const scene of scenes) {
        if (scene.common?.engine !== `system.adapter.${instanceId}` || scene.common?.enabled === false) {
            continue;
        }
        if (scene.native !== undefined && !isRecord(scene.native)) {
            coverage = 'partial';
            diagnostics.push(diagnostic('unrecognized-scene-configuration', { objectId: scene._id, path: ['native'] }));
            continue;
        }
        const native = isRecord(scene.native) ? scene.native : {};
        const label = sceneLabel(scene);
        if (native.members !== undefined && !Array.isArray(native.members)) {
            coverage = 'partial';
            diagnostics.push(
                diagnostic('unrecognized-scene-members', { objectId: scene._id, path: ['native', 'members'] }),
            );
        }
        const members = Array.isArray(native.members) ? native.members : [];
        for (const [index, rawMember] of members.entries()) {
            const path = ['native', 'members', index] as (string | number)[];
            if (!isRecord(rawMember)) {
                coverage = 'partial';
                diagnostics.push(diagnostic('unrecognized-scene-member', { objectId: scene._id, path, label }));
                continue;
            }
            if (rawMember.disabled === true) {
                continue;
            }
            const targetId = asString(rawMember.id);
            if (targetId) {
                addReference(scene._id, targetId, [...path, 'id'], 'read', 'scene-member-read', label);
                addReference(scene._id, targetId, [...path, 'id'], 'write', 'scene-member-write', label);
            } else if (rawMember.id !== undefined && rawMember.id !== '') {
                coverage = 'partial';
                diagnostics.push(
                    diagnostic('unrecognized-scene-member-id', { objectId: scene._id, path: [...path, 'id'], label }),
                );
            }
            if (Array.isArray(rawMember.enums) && rawMember.enums.length) {
                coverage = 'partial';
                diagnostics.push(
                    diagnostic('dynamic-scene-enum', { objectId: scene._id, path: [...path, 'enums'], label }),
                );
            } else if (rawMember.enums !== undefined && !Array.isArray(rawMember.enums)) {
                coverage = 'partial';
                diagnostics.push(
                    diagnostic('unrecognized-scene-enums', { objectId: scene._id, path: [...path, 'enums'], label }),
                );
            }
            for (const field of ['setIfTrue', 'setIfFalse'] as const) {
                const value = rawMember[field];
                if (typeof value !== 'string') {
                    continue;
                }
                const match = /^\{\{([^{}]+)\}\}$/u.exec(value);
                if (match?.[1]) {
                    addReference(scene._id, match[1], [...path, field], 'read', 'scene-setpoint-source', label);
                }
            }
        }

        for (const side of ['onTrue', 'onFalse'] as const) {
            const triggerGroup = native[side];
            if (
                !isRecord(triggerGroup) ||
                triggerGroup.enabled === false ||
                !isRecord(triggerGroup.trigger) ||
                triggerGroup.trigger.enabled === false
            ) {
                continue;
            }
            const targetId = asString(triggerGroup.trigger.id);
            if (targetId) {
                addReference(scene._id, targetId, ['native', side, 'trigger', 'id'], 'trigger', 'scene-trigger', label);
            }
        }
    }

    return { instanceId, coverage, candidates, diagnostics };
});
