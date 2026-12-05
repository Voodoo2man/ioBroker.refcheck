import type { Candidate, Extraction } from '../model';
import { asString, diagnostic, isRecord, makeCandidate, source } from './shared';

const MAX_CANDIDATES = 20_000;

export const schedulerSource = source('scheduler', 'scheduler', async (ctx, instanceId): Promise<Extraction> => {
    const instanceObject = await ctx.object(`system.adapter.${instanceId}`);
    if (!instanceObject || !isRecord(instanceObject.native)) {
        return {
            instanceId,
            coverage: 'partial',
            candidates: [],
            diagnostics: [
                diagnostic('invalid-scheduler-configuration', {
                    objectId: `system.adapter.${instanceId}`,
                    path: ['native'],
                }),
            ],
        };
    }

    const native = instanceObject.native;
    const candidates: Candidate[] = [];
    const diagnostics: Extraction['diagnostics'] = [];
    let coverage: Extraction['coverage'] = 'complete';
    let candidateLimitReported = false;

    const addReference = (
        targetId: string,
        path: (string | number)[],
        usage: 'read' | 'write',
        kind: string,
        label?: string,
    ): void => {
        if (candidates.length >= MAX_CANDIDATES) {
            coverage = 'partial';
            if (!candidateLimitReported) {
                diagnostics.push(diagnostic('scheduler-candidate-limit', { objectId: `system.adapter.${instanceId}` }));
                candidateLimitReported = true;
            }
            return;
        }
        candidates.push(
            makeCandidate('scheduler', instanceId, targetId, ['state'], usage, kind, {
                objectId: `system.adapter.${instanceId}`,
                path: ['native', ...path],
                ...(label ? { label } : {}),
            }),
        );
    };

    if (native.holidayId !== undefined) {
        const holidayId = asString(native.holidayId);
        if (holidayId) {
            addReference(holidayId, ['holidayId'], 'read', 'scheduler-holiday');
        } else if (native.holidayId !== '') {
            coverage = 'partial';
            diagnostics.push(
                diagnostic('unrecognized-scheduler-holiday', {
                    objectId: `system.adapter.${instanceId}`,
                    path: ['native', 'holidayId'],
                }),
            );
        }
    }

    if (native.profiles !== undefined && !Array.isArray(native.profiles)) {
        coverage = 'partial';
        diagnostics.push(
            diagnostic('unrecognized-scheduler-profiles', {
                objectId: `system.adapter.${instanceId}`,
                path: ['native', 'profiles'],
            }),
        );
    }

    for (const [profileIndex, profile] of (Array.isArray(native.profiles) ? native.profiles : []).entries()) {
        const profilePath = ['profiles', profileIndex] as (string | number)[];
        if (!isRecord(profile)) {
            coverage = 'partial';
            diagnostics.push(
                diagnostic('unrecognized-scheduler-profile', {
                    objectId: `system.adapter.${instanceId}`,
                    path: ['native', ...profilePath],
                }),
            );
            continue;
        }
        if (profile.type === 'folder') {
            continue;
        }
        if (profile.type !== 'profile' || !isRecord(profile.data)) {
            coverage = 'partial';
            diagnostics.push(
                diagnostic('unrecognized-scheduler-profile', {
                    objectId: `system.adapter.${instanceId}`,
                    path: ['native', ...profilePath],
                }),
            );
            continue;
        }

        const label = typeof profile.title === 'string' && profile.title ? profile.title : undefined;
        const data = profile.data;
        if (data.members !== undefined && !Array.isArray(data.members)) {
            coverage = 'partial';
            diagnostics.push(
                diagnostic('unrecognized-scheduler-members', {
                    objectId: `system.adapter.${instanceId}`,
                    path: ['native', ...profilePath, 'data', 'members'],
                    label,
                }),
            );
        }
        for (const [memberIndex, member] of (Array.isArray(data.members) ? data.members : []).entries()) {
            const targetId = asString(member);
            if (targetId) {
                addReference(
                    targetId,
                    [...profilePath, 'data', 'members', memberIndex],
                    'write',
                    'scheduler-member',
                    label,
                );
            } else {
                coverage = 'partial';
                diagnostics.push(
                    diagnostic('unrecognized-scheduler-member', {
                        objectId: `system.adapter.${instanceId}`,
                        path: ['native', ...profilePath, 'data', 'members', memberIndex],
                        label,
                    }),
                );
            }
        }

        if (typeof data.state === 'string' && data.state) {
            addReference(data.state, [...profilePath, 'data', 'state'], 'read', 'scheduler-enable-state', label);
        } else if (data.state !== undefined && data.state !== null && typeof data.state !== 'boolean') {
            coverage = 'partial';
            diagnostics.push(
                diagnostic('unrecognized-scheduler-enable-state', {
                    objectId: `system.adapter.${instanceId}`,
                    path: ['native', ...profilePath, 'data', 'state'],
                    label,
                }),
            );
        }

        if (data.values !== undefined && data.values !== null && !Array.isArray(data.values)) {
            coverage = 'partial';
            diagnostics.push(
                diagnostic('unrecognized-scheduler-values', {
                    objectId: `system.adapter.${instanceId}`,
                    path: ['native', ...profilePath, 'data', 'values'],
                    label,
                }),
            );
        }
        for (const [valueIndex, value] of (Array.isArray(data.values) ? data.values : []).entries()) {
            if (!isRecord(value)) {
                coverage = 'partial';
                diagnostics.push(
                    diagnostic('unrecognized-scheduler-value', {
                        objectId: `system.adapter.${instanceId}`,
                        path: ['native', ...profilePath, 'data', 'values', valueIndex],
                        label,
                    }),
                );
                continue;
            }
            const targetId = asString(value.id);
            if (targetId) {
                addReference(
                    targetId,
                    [...profilePath, 'data', 'values', valueIndex, 'id'],
                    'read',
                    'scheduler-value-source',
                    label,
                );
            } else if (value.id !== undefined && value.id !== '') {
                coverage = 'partial';
                diagnostics.push(
                    diagnostic('unrecognized-scheduler-value-id', {
                        objectId: `system.adapter.${instanceId}`,
                        path: ['native', ...profilePath, 'data', 'values', valueIndex, 'id'],
                        label,
                    }),
                );
            }
        }
    }

    return { instanceId, coverage, candidates, diagnostics };
});
