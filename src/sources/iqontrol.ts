import type { Candidate, Extraction, Source } from '../model';
import { asString, diagnostic, isRecord, makeCandidate, markInstanceInactive, type Obj } from './shared';

const MAX_CANDIDATES = 20_000;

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

        let stateObjects: Obj[] = [];
        let objectListError = false;
        let objectListIncomplete = false;
        try {
            const collection = await ctx.allObjects();
            stateObjects = collection.objects.filter(object => object.type === 'state');
            objectListIncomplete = !collection.complete;
        } catch {
            objectListError = true;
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
                usage: 'read' | 'write',
                kind: string,
                label?: string,
                uncertain = false,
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
                        ['state'],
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
                    if (list.active === false) {
                        continue;
                    }
                    if (list.active !== undefined && typeof list.active !== 'boolean') {
                        coverage = 'partial';
                        diagnostics.push(
                            diagnostic('unrecognized-iqontrol-list-activation', {
                                objectId: instance._id,
                                path: [...listPath, 'active'],
                            }),
                        );
                    }
                    if (Array.isArray(list.selectors) && list.selectors.length) {
                        coverage = 'partial';
                        diagnostics.push(
                            diagnostic('dynamic-iqontrol-selectors', {
                                objectId: instance._id,
                                path: [...listPath, 'selectors'],
                            }),
                        );
                    } else if (list.selectors !== undefined && !Array.isArray(list.selectors)) {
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
