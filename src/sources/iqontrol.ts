import type { Candidate, Extraction, Source } from '../model';
import { asString, diagnostic, isRecord, makeCandidate, markInstanceInactive, type Obj } from './shared';

const MAX_CANDIDATES = 20_000;
const LINKED_STATE_ARRAYS = new Set([
    'INFO_A',
    'INFO_B',
    'VALVE_STATES',
    'REMOTE_ADDITIONAL_BUTTONS',
    'REMOTE_CHANNELS',
    'ADDITIONAL_CONTROLS',
    'ADDITIONAL_INFO',
]);

function parseArray(value: unknown): unknown[] | undefined {
    if (Array.isArray(value)) {
        return value;
    }
    if (typeof value !== 'string') {
        return undefined;
    }
    try {
        const parsed: unknown = JSON.parse(value);
        return Array.isArray(parsed) ? parsed : undefined;
    } catch {
        return undefined;
    }
}

export const iqontrolSource: Source = {
    id: 'iqontrol',
    async *collect(ctx) {
        let instances: Obj[];
        try {
            instances = await ctx.objects('instance', 'system.adapter.iqontrol.');
        } catch {
            yield {
                instanceId: '',
                coverage: 'error',
                candidates: [],
                diagnostics: [{ code: 'instance-list-failed' }],
            };
            return;
        }
        const valid = instances.filter(instance => instance._id.startsWith('system.adapter.iqontrol.'));
        if (!valid.length) {
            yield { instanceId: 'iqontrol.*', coverage: 'not-installed', candidates: [], diagnostics: [] };
            return;
        }

        let allObjects: Obj[] = [];
        let stateObjects: Obj[] = [];
        let objectListError = false;
        let objectListIncomplete = false;
        try {
            const collection = await ctx.allObjects();
            allObjects = collection.objects;
            stateObjects = allObjects.filter(object => object.type === 'state');
            objectListIncomplete = !collection.complete;
        } catch {
            objectListError = true;
        }
        const objectIdsByLowercase = new Map<string, string>();
        for (const object of allObjects) {
            const key = object._id.toLowerCase();
            if (!objectIdsByLowercase.has(key)) {
                objectIdsByLowercase.set(key, object._id);
            }
        }

        for (const instance of valid) {
            if (ctx.signal.aborted) {
                return;
            }
            const instanceId = instance._id.slice('system.adapter.'.length);
            const instanceNumber = instanceId.slice('iqontrol.'.length);
            const customKey = `iqontrol.${instanceNumber}`;
            const candidates: Candidate[] = [];
            const diagnostics: Extraction['diagnostics'] = [];
            let coverage: Extraction['coverage'] = 'complete';
            let candidateLimitReported = false;
            const addReference = (
                targetId: string,
                objectId: string,
                path: (string | number)[],
                usage: 'read' | 'write' | 'link',
                kind: string,
                label?: string,
                uncertain = false,
                expected: Candidate['expected'] = ['state'],
            ): void => {
                if (candidates.length >= MAX_CANDIDATES) {
                    coverage = 'partial';
                    if (!candidateLimitReported) {
                        diagnostics.push(diagnostic('iqontrol-candidate-limit', { objectId: instance._id }));
                        candidateLimitReported = true;
                    }
                    return;
                }
                candidates.push(
                    makeCandidate(
                        'iqontrol',
                        instanceId,
                        targetId,
                        expected,
                        usage,
                        kind,
                        {
                            objectId,
                            path,
                            ...(label ? { label } : {}),
                        },
                        uncertain ? { uncertain: true } : {},
                    ),
                );
            };

            const native = instance.native;
            if (!isRecord(native)) {
                coverage = 'partial';
                diagnostics.push(
                    diagnostic('invalid-iqontrol-configuration', { objectId: instance._id, path: ['native'] }),
                );
            } else {
                if (native.views !== undefined && !Array.isArray(native.views)) {
                    coverage = 'partial';
                    diagnostics.push(
                        diagnostic('unrecognized-iqontrol-views', {
                            objectId: instance._id,
                            path: ['native', 'views'],
                        }),
                    );
                }
                for (const [viewIndex, view] of (Array.isArray(native.views) ? native.views : []).entries()) {
                    const viewPath = ['native', 'views', viewIndex] as (string | number)[];
                    if (!isRecord(view)) {
                        coverage = 'partial';
                        diagnostics.push(
                            diagnostic('unrecognized-iqontrol-view', { objectId: instance._id, path: viewPath }),
                        );
                        continue;
                    }
                    const viewName = asString(view.commonName) ?? asString(view.name) ?? `View ${viewIndex + 1}`;
                    if (view.devices !== undefined && !Array.isArray(view.devices)) {
                        coverage = 'partial';
                        diagnostics.push(
                            diagnostic('unrecognized-iqontrol-view-devices', {
                                objectId: instance._id,
                                path: [...viewPath, 'devices'],
                            }),
                        );
                    }
                    for (const [deviceIndex, device] of (Array.isArray(view.devices) ? view.devices : []).entries()) {
                        const devicePath = [...viewPath, 'devices', deviceIndex] as (string | number)[];
                        if (!isRecord(device)) {
                            coverage = 'partial';
                            diagnostics.push(
                                diagnostic('unrecognized-iqontrol-view-device', {
                                    objectId: instance._id,
                                    path: devicePath,
                                }),
                            );
                            continue;
                        }
                        const deviceName =
                            asString(device.commonName) ?? asString(device.name) ?? `Device ${deviceIndex + 1}`;
                        if (device.states !== undefined && !Array.isArray(device.states)) {
                            coverage = 'partial';
                            diagnostics.push(
                                diagnostic('unrecognized-iqontrol-view-states', {
                                    objectId: instance._id,
                                    path: [...devicePath, 'states'],
                                }),
                            );
                        }
                        for (const [stateIndex, state] of (Array.isArray(device.states)
                            ? device.states
                            : []
                        ).entries()) {
                            const statePath = [...devicePath, 'states', stateIndex] as (string | number)[];
                            if (!isRecord(state)) {
                                coverage = 'partial';
                                diagnostics.push(
                                    diagnostic('unrecognized-iqontrol-view-state', {
                                        objectId: instance._id,
                                        path: statePath,
                                    }),
                                );
                                continue;
                            }
                            const stateName = asString(state.state);
                            const stateLabel = `${viewName} / ${deviceName} / ${stateName ?? `State ${stateIndex + 1}`}`;
                            const role = asString(state.commonRole);
                            const targetId = asString(state.value);
                            if (role === 'const') {
                                continue;
                            }
                            if (role === 'array' || role === 'linkedStateArray') {
                                if (!LINKED_STATE_ARRAYS.has(stateName ?? '')) {
                                    coverage = 'partial';
                                    diagnostics.push(
                                        diagnostic('unrecognized-iqontrol-view-array', {
                                            objectId: instance._id,
                                            path: [...statePath, 'value'],
                                            label: stateLabel,
                                        }),
                                    );
                                    continue;
                                }
                                const entries = parseArray(state.value);
                                if (!entries) {
                                    coverage = 'partial';
                                    diagnostics.push(
                                        diagnostic('unrecognized-iqontrol-view-array', {
                                            objectId: instance._id,
                                            path: [...statePath, 'value'],
                                            label: stateLabel,
                                        }),
                                    );
                                    continue;
                                }
                                for (const [entryIndex, entry] of entries.entries()) {
                                    if (!isRecord(entry)) {
                                        coverage = 'partial';
                                        diagnostics.push(
                                            diagnostic('unrecognized-iqontrol-view-array-entry', {
                                                objectId: instance._id,
                                                path: [...statePath, 'value', entryIndex],
                                                label: stateLabel,
                                            }),
                                        );
                                        continue;
                                    }
                                    const entryTargetId = asString(entry.value);
                                    if (entryTargetId?.startsWith('VIRTUAL:')) {
                                        continue;
                                    }
                                    if (entryTargetId) {
                                        addReference(
                                            entryTargetId,
                                            instance._id,
                                            [...statePath, 'value', entryIndex, 'value'],
                                            'link',
                                            'iqontrol-view-state',
                                            `${stateLabel} / ${asString(entry.name) ?? `Item ${entryIndex + 1}`}`,
                                        );
                                    } else if (entry.value !== undefined && entry.value !== '') {
                                        coverage = 'partial';
                                        diagnostics.push(
                                            diagnostic('unrecognized-iqontrol-view-array-target', {
                                                objectId: instance._id,
                                                path: [...statePath, 'value', entryIndex, 'value'],
                                                label: stateLabel,
                                            }),
                                        );
                                    }
                                }
                                continue;
                            }
                            if (targetId && !targetId.startsWith('VIRTUAL:')) {
                                addReference(
                                    targetId,
                                    instance._id,
                                    [...statePath, 'value'],
                                    'link',
                                    'iqontrol-view-state',
                                    stateLabel,
                                );
                            } else if (state.value !== undefined && state.value !== '' && !targetId) {
                                coverage = 'partial';
                                diagnostics.push(
                                    diagnostic('unrecognized-iqontrol-view-state-target', {
                                        objectId: instance._id,
                                        path: [...statePath, 'value'],
                                        label: stateLabel,
                                    }),
                                );
                            }
                        }
                    }
                }
                if (native.lists !== undefined && !Array.isArray(native.lists)) {
                    coverage = 'partial';
                    diagnostics.push(
                        diagnostic('unrecognized-iqontrol-lists', {
                            objectId: instance._id,
                            path: ['native', 'lists'],
                        }),
                    );
                }
                for (const [listIndex, list] of (Array.isArray(native.lists) ? native.lists : []).entries()) {
                    const listPath = ['native', 'lists', listIndex] as (string | number)[];
                    if (!isRecord(list)) {
                        coverage = 'partial';
                        diagnostics.push(
                            diagnostic('unrecognized-iqontrol-list', { objectId: instance._id, path: listPath }),
                        );
                        continue;
                    }
                    if (!list.active) {
                        continue;
                    }
                    if (typeof list.active !== 'boolean') {
                        coverage = 'partial';
                        diagnostics.push(
                            diagnostic('unrecognized-iqontrol-list-activation', {
                                objectId: instance._id,
                                path: [...listPath, 'active'],
                            }),
                        );
                    }
                    if (Array.isArray(list.selectors)) {
                        for (const [selectorIndex, selector] of list.selectors.entries()) {
                            const selectorPath = [...listPath, 'selectors', selectorIndex] as (string | number)[];
                            if (!isRecord(selector)) {
                                coverage = 'partial';
                                diagnostics.push(
                                    diagnostic('unrecognized-iqontrol-selector', {
                                        objectId: instance._id,
                                        path: selectorPath,
                                    }),
                                );
                                continue;
                            }
                            if (selector.type === 'id' && selector.modifier === 'add' && selector.operator === 'eq') {
                                const selectorValue = asString(selector.value);
                                const targetIds =
                                    selectorValue
                                        ?.split(',')
                                        .map(value => value.trim())
                                        .filter(Boolean) ?? [];
                                if (!targetIds.length) {
                                    coverage = 'partial';
                                    diagnostics.push(
                                        diagnostic('unrecognized-iqontrol-selector-value', {
                                            objectId: instance._id,
                                            path: [...selectorPath, 'value'],
                                        }),
                                    );
                                    continue;
                                }
                                for (const targetId of targetIds) {
                                    const matchedId = objectIdsByLowercase.get(targetId.toLowerCase());
                                    addReference(
                                        matchedId ?? targetId,
                                        instance._id,
                                        [...selectorPath, 'value'],
                                        'read',
                                        'iqontrol-id-selector',
                                        asString(list.name),
                                        !matchedId && (objectListError || objectListIncomplete),
                                        ['object'],
                                    );
                                }
                            } else {
                                coverage = 'partial';
                                diagnostics.push(
                                    diagnostic('dynamic-iqontrol-selectors', {
                                        objectId: instance._id,
                                        path: selectorPath,
                                    }),
                                );
                            }
                        }
                    } else if (list.selectors !== undefined) {
                        coverage = 'partial';
                        diagnostics.push(
                            diagnostic('unrecognized-iqontrol-selectors', {
                                objectId: instance._id,
                                path: [...listPath, 'selectors'],
                            }),
                        );
                    }
                    if (list.calculations !== undefined && !Array.isArray(list.calculations)) {
                        coverage = 'partial';
                        diagnostics.push(
                            diagnostic('unrecognized-iqontrol-calculations', {
                                objectId: instance._id,
                                path: [...listPath, 'calculations'],
                            }),
                        );
                    }
                    for (const [calculationIndex, calculation] of (Array.isArray(list.calculations)
                        ? list.calculations
                        : []
                    ).entries()) {
                        const calculationPath = [...listPath, 'calculations', calculationIndex] as (string | number)[];
                        if (!isRecord(calculation)) {
                            coverage = 'partial';
                            diagnostics.push(
                                diagnostic('unrecognized-iqontrol-calculation', {
                                    objectId: instance._id,
                                    path: calculationPath,
                                }),
                            );
                            continue;
                        }
                        if (
                            calculation.calculationSteps !== undefined &&
                            !Array.isArray(calculation.calculationSteps)
                        ) {
                            coverage = 'partial';
                            diagnostics.push(
                                diagnostic('unrecognized-iqontrol-calculation-steps', {
                                    objectId: instance._id,
                                    path: [...calculationPath, 'calculationSteps'],
                                }),
                            );
                        }
                        for (const [stepIndex, step] of (Array.isArray(calculation.calculationSteps)
                            ? calculation.calculationSteps
                            : []
                        ).entries()) {
                            const stepPath = [...calculationPath, 'calculationSteps', stepIndex] as (string | number)[];
                            if (!isRecord(step)) {
                                coverage = 'partial';
                                diagnostics.push(
                                    diagnostic('unrecognized-iqontrol-calculation-step', {
                                        objectId: instance._id,
                                        path: stepPath,
                                    }),
                                );
                                continue;
                            }
                            const targetId = asString(step.id);
                            if (targetId) {
                                addReference(
                                    targetId,
                                    instance._id,
                                    [...stepPath, 'id'],
                                    'read',
                                    'iqontrol-calculation-input',
                                );
                            } else if (step.id !== undefined && step.id !== '') {
                                coverage = 'partial';
                                diagnostics.push(
                                    diagnostic('unrecognized-iqontrol-calculation-id', {
                                        objectId: instance._id,
                                        path: [...stepPath, 'id'],
                                    }),
                                );
                            }
                        }
                    }
                }
            }

            if (objectListError) {
                coverage = 'partial';
                diagnostics.push(diagnostic('iqontrol-object-list-failed'));
            } else {
                if (objectListIncomplete) {
                    coverage = 'partial';
                    diagnostics.push(diagnostic('iqontrol-object-list-incomplete'));
                }
                for (const object of stateObjects) {
                    const custom = object.common?.custom;
                    if (!isRecord(custom) || !(customKey in custom)) {
                        continue;
                    }
                    const config = custom[customKey];
                    const configPath = ['common', 'custom', customKey] as (string | number)[];
                    if (!isRecord(config)) {
                        coverage = 'partial';
                        diagnostics.push(
                            diagnostic('unrecognized-iqontrol-custom-configuration', {
                                objectId: object._id,
                                path: configPath,
                            }),
                        );
                        continue;
                    }
                    const label = typeof object.common?.name === 'string' ? object.common.name : undefined;
                    const targetValueId = asString(config.targetValueId);
                    if (targetValueId) {
                        addReference(
                            targetValueId,
                            object._id,
                            [...configPath, 'targetValueId'],
                            'write',
                            'iqontrol-target-value',
                            label,
                            true,
                        );
                        coverage = 'partial';
                        diagnostics.push(
                            diagnostic('unverified-iqontrol-target-consumer', {
                                objectId: object._id,
                                path: [...configPath, 'targetValueId'],
                                label,
                            }),
                        );
                    } else if (config.targetValueId !== undefined && config.targetValueId !== '') {
                        coverage = 'partial';
                        diagnostics.push(
                            diagnostic('unrecognized-iqontrol-target-value-id', {
                                objectId: object._id,
                                path: [...configPath, 'targetValueId'],
                                label,
                            }),
                        );
                    }
                    if (config.targetValues !== undefined && !Array.isArray(config.targetValues)) {
                        coverage = 'partial';
                        diagnostics.push(
                            diagnostic('unrecognized-iqontrol-target-values', {
                                objectId: object._id,
                                path: [...configPath, 'targetValues'],
                                label,
                            }),
                        );
                    }
                    for (const [targetIndex, target] of (Array.isArray(config.targetValues)
                        ? config.targetValues
                        : []
                    ).entries()) {
                        const targetPath = [...configPath, 'targetValues', targetIndex] as (string | number)[];
                        if (!isRecord(target)) {
                            coverage = 'partial';
                            diagnostics.push(
                                diagnostic('unrecognized-iqontrol-target-value', {
                                    objectId: object._id,
                                    path: targetPath,
                                    label,
                                }),
                            );
                            continue;
                        }
                        const targetId = asString(target.targetDatapointId);
                        if (targetId) {
                            addReference(
                                targetId,
                                object._id,
                                [...targetPath, 'targetDatapointId'],
                                'write',
                                'iqontrol-target-value',
                                label,
                                true,
                            );
                            coverage = 'partial';
                            diagnostics.push(
                                diagnostic('unverified-iqontrol-target-consumer', {
                                    objectId: object._id,
                                    path: [...targetPath, 'targetDatapointId'],
                                    label,
                                }),
                            );
                        } else if (target.targetDatapointId !== undefined && target.targetDatapointId !== '') {
                            coverage = 'partial';
                            diagnostics.push(
                                diagnostic('unrecognized-iqontrol-target-datapoint-id', {
                                    objectId: object._id,
                                    path: [...targetPath, 'targetDatapointId'],
                                    label,
                                }),
                            );
                        }
                    }
                }
            }

            const extraction = { instanceId, coverage, candidates, diagnostics } satisfies Extraction;
            yield markInstanceInactive(extraction, instance);
        }
    },
};
