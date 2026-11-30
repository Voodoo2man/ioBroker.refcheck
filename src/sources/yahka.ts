import type { Candidate, Extraction } from '../model';
import { instanceNumber, isRecord, makeCandidate, source } from './shared';

function parameterIds(
    fn: string,
    value: unknown,
    path: (string | number)[],
): Array<{ id: string; path: (string | number)[]; usage: 'read' | 'write' }> | undefined {
    const out: Array<{ id: string; path: (string | number)[]; usage: 'read' | 'write' }> = [];
    const add = (v: unknown, p: (string | number)[], usage: 'read' | 'write'): boolean => {
        if (typeof v !== 'string' || !v) {
            return false;
        }
        out.push({ id: v, path: p, usage });
        return true;
    };
    if (['ioBroker.State', 'ioBroker.State.Defered', 'ioBroker.State.OnlyACK'].includes(fn)) {
        if (!add(value, path, 'read')) {
            return undefined;
        }
        add(value, path, 'write');
    } else if (fn === 'ioBroker.MultiState') {
        if (typeof value === 'string') {
            if (!add(value, path, 'read')) {
                return undefined;
            }
            add(value, path, 'write');
        } else if (Array.isArray(value)) {
            value.forEach((v, i) => {
                if (isRecord(v) && typeof v.readState === 'string' && v.readState) {
                    add(v.readState, [...path, i, 'readState'], 'read');
                    const writeState = typeof v.writeState === 'string' && v.writeState ? v.writeState : v.readState;
                    add(writeState, [...path, i, writeState === v.readState ? 'readState' : 'writeState'], 'write');
                }
            });
            if (!out.length) {
                return undefined;
            }
        } else {
            return undefined;
        }
    } else if (fn === 'ioBroker.homematic.WindowCovering.TargetPosition') {
        if (Array.isArray(value) && (value.length < 1 || value.length > 2)) {
            return undefined;
        }
        const target = Array.isArray(value) ? value[0] : value;
        const targetPath = Array.isArray(value) ? [...path, 0] : path;
        if (!add(target, targetPath, 'read')) {
            return undefined;
        }
        add(target, targetPath, 'write');
        if (Array.isArray(value)) {
            if (value.length > 1) {
                if (!add(value[1], [...path, 1], 'read')) {
                    return undefined;
                }
            } else if (typeof target === 'string') {
                add([...target.split('.').slice(0, -1), 'WORKING'].join('.'), targetPath, 'read');
            }
        } else if (typeof value === 'string') {
            add([...value.split('.').slice(0, -1), 'WORKING'].join('.'), path, 'read');
        }
    } else if (['ioBroker.homematic.Dimmer.On', 'ioBroker.homematic.Dimmer.Brightness'].includes(fn)) {
        if (!isRecord(value) || !add(value.levelState, [...path, 'levelState'], 'read')) {
            return undefined;
        }
        add(value.levelState, [...path, 'levelState'], 'write');
    } else if (fn !== 'const') {
        return undefined;
    } else if (
        value !== undefined &&
        value !== null &&
        typeof value !== 'string' &&
        typeof value !== 'number' &&
        typeof value !== 'boolean'
    ) {
        return undefined;
    }
    return out;
}
function isSwitchOn(service: any, characteristic: any): boolean {
    const serviceName = `${service.type ?? ''} ${service.name ?? ''}`.toLowerCase();
    const characteristicName = `${characteristic.type ?? ''} ${characteristic.name ?? ''}`.toLowerCase();
    return /(?:switch|00000049(?:-|$))/.test(serviceName) && /(?:\bon\b|00000025(?:-|$))/.test(characteristicName);
}

function yahkaName(value: any, fallback: string): string {
    const name = typeof value.name === 'string' ? value.name.trim() : '';
    const type = typeof value.type === 'string' ? value.type.trim() : '';
    return name || type || fallback;
}

function yahkaContextLabel(device: any, service?: any, characteristic?: any, fn?: string): string {
    return [
        yahkaName(device, 'device'),
        ...(service ? [yahkaName(service, 'service')] : []),
        ...(characteristic ? [yahkaName(characteristic, 'characteristic')] : []),
        ...(fn ? [fn] : []),
    ].join(' / ');
}

function inspectTree(
    tree: any,
    prefix: (string | number)[],
    owner: any,
    instanceId: string,
    out: Candidate[],
    diagnostics: Extraction['diagnostics'],
): void {
    if (!Array.isArray(tree)) {
        return;
    }
    const camera = prefix.includes('cameras');
    tree.forEach((device, di) => {
        const devicePath = [...prefix, di];
        if (!isRecord(device)) {
            diagnostics.push({ code: 'malformed-yahka-device', location: { objectId: owner?._id, path: devicePath } });
            return;
        }
        if (device.enabled === false) {
            return;
        }
        if (device.enabled !== true) {
            diagnostics.push({
                code: 'unknown-yahka-device-enabled',
                location: { objectId: owner?._id, path: [...devicePath, 'enabled'], label: yahkaContextLabel(device) },
            });
            return;
        }
        if (camera && device.services === undefined) {
            return;
        }
        if (!Array.isArray(device.services)) {
            diagnostics.push({
                code: 'malformed-yahka-services',
                location: {
                    objectId: owner?._id,
                    path: [...devicePath, 'services'],
                    label: yahkaContextLabel(device),
                },
            });
            return;
        }
        let hasInactiveStateBinding = false;
        let hasBinding = false;
        device.services.forEach((service: any, si: number) => {
            const servicePath = [...devicePath, 'services', si];
            if (!isRecord(service)) {
                diagnostics.push({
                    code: 'malformed-yahka-service',
                    location: { objectId: owner?._id, path: servicePath, label: yahkaContextLabel(device) },
                });
                return;
            }
            if (service.enabled === false) {
                return;
            }
            if (service.enabled !== undefined && service.enabled !== true) {
                diagnostics.push({
                    code: 'unknown-yahka-service-enabled',
                    location: {
                        objectId: owner?._id,
                        path: [...servicePath, 'enabled'],
                        label: yahkaContextLabel(device, service),
                    },
                });
                return;
            }
            if (!Array.isArray(service.characteristics)) {
                diagnostics.push({
                    code: 'malformed-yahka-characteristics',
                    location: {
                        objectId: owner?._id,
                        path: [...servicePath, 'characteristics'],
                        label: yahkaContextLabel(device, service),
                    },
                });
                return;
            }
            service.characteristics.forEach((characteristic: any, ci: number) => {
                const characteristicPath = [...servicePath, 'characteristics', ci];
                if (!isRecord(characteristic)) {
                    diagnostics.push({
                        code: 'malformed-yahka-characteristic',
                        location: {
                            objectId: owner?._id,
                            path: characteristicPath,
                            label: yahkaContextLabel(device, service),
                        },
                    });
                    return;
                }
                const fn = characteristic.inOutFunction;
                const supported =
                    typeof fn === 'string' &&
                    [
                        'ioBroker.State',
                        'ioBroker.State.Defered',
                        'ioBroker.State.OnlyACK',
                        'ioBroker.MultiState',
                        'ioBroker.homematic.WindowCovering.TargetPosition',
                        'ioBroker.homematic.Dimmer.On',
                        'ioBroker.homematic.Dimmer.Brightness',
                        'const',
                    ].includes(fn);
                if (characteristic.enabled !== false && fn !== undefined && !supported) {
                    diagnostics.push({
                        code: 'unsupported-yahka-function',
                        location: {
                            objectId: owner?._id,
                            path: [...characteristicPath, 'inOutFunction'],
                            label: yahkaContextLabel(device, service, characteristic),
                        },
                    });
                    return;
                }
                const requiredStateBinding = supported && fn !== 'const' && isSwitchOn(service, characteristic);
                if (characteristic.enabled === false) {
                    if (requiredStateBinding) {
                        hasInactiveStateBinding = true;
                    }
                    return;
                }
                if (characteristic.enabled !== true) {
                    diagnostics.push({
                        code: 'unknown-yahka-characteristic-enabled',
                        location: {
                            objectId: owner?._id,
                            path: [...characteristicPath, 'enabled'],
                            label: yahkaContextLabel(device, service, characteristic),
                        },
                    });
                    return;
                }
                if (requiredStateBinding) {
                    hasBinding = true;
                }
                if (typeof fn !== 'string') {
                    diagnostics.push({
                        code: 'missing-yahka-function',
                        location: {
                            objectId: owner?._id,
                            path: [...characteristicPath, 'inOutFunction'],
                            label: yahkaContextLabel(device, service, characteristic),
                        },
                    });
                    return;
                }
                const parameterPath = [...characteristicPath, 'inOutParameters'];
                const ids = parameterIds(fn, characteristic.inOutParameters, parameterPath);
                if (!ids) {
                    if (fn !== 'const' && requiredStateBinding) {
                        out.push(
                            makeCandidate(
                                'yahka',
                                instanceId,
                                '',
                                ['state'],
                                'link',
                                'yahka-target-unconfigured',
                                {
                                    objectId: owner?._id,
                                    path: parameterPath,
                                    label: yahkaContextLabel(device, service, characteristic, fn),
                                },
                                { invalid: true },
                            ),
                        );
                    } else {
                        diagnostics.push({
                            code: 'malformed-yahka-parameters',
                            location: {
                                objectId: owner?._id,
                                path: parameterPath,
                                label: yahkaContextLabel(device, service, characteristic),
                            },
                        });
                    }
                    return;
                }
                for (const item of ids) {
                    hasBinding = true;
                    out.push(
                        makeCandidate('yahka', instanceId, item.id, ['state'], item.usage, 'yahka-binding', {
                            objectId: owner?._id,
                            path: item.path,
                            label: yahkaContextLabel(device, service, characteristic, fn),
                        }),
                    );
                }
            });
        });
        if (hasInactiveStateBinding && !hasBinding) {
            out.push(
                makeCandidate('yahka', instanceId, '', ['state'], 'link', 'yahka-device-unbound', {
                    objectId: owner?._id,
                    path: devicePath,
                    label: yahkaName(device, 'device'),
                }),
            );
        }
    });
}
export const yahkaSource = source('yahka', 'yahka', async (ctx, instanceId): Promise<Extraction> => {
    const owner = await ctx.object(`system.adapter.yahka.${instanceNumber(instanceId, 'yahka')}`);
    const native = isRecord(owner?.native) ? owner.native : {};
    const candidates: Candidate[] = [];
    const diagnostics: Extraction['diagnostics'] = [];
    if (!owner || !isRecord(owner.native)) {
        diagnostics.push({ code: 'malformed-yahka-config', location: { objectId: owner?._id } });
    } else if (native.bridge === undefined && native.cameras === undefined) {
        diagnostics.push({ code: 'missing-yahka-topology', location: { objectId: owner._id, path: ['native'] } });
    }
    if (native.bridge !== undefined && !isRecord(native.bridge)) {
        diagnostics.push({
            code: 'malformed-yahka-bridge',
            location: { objectId: owner?._id, path: ['native', 'bridge'] },
        });
    } else if (native.bridge) {
        if (native.bridge.devices === undefined) {
            diagnostics.push({
                code: 'malformed-yahka-devices',
                location: { objectId: owner?._id, path: ['native', 'bridge', 'devices'] },
            });
        } else {
            inspectTree(
                native.bridge.devices,
                ['native', 'bridge', 'devices'],
                owner,
                instanceId,
                candidates,
                diagnostics,
            );
        }
    }
    if (native.cameras !== undefined) {
        inspectTree(native.cameras, ['native', 'cameras'], owner, instanceId, candidates, diagnostics);
    }
    if (Array.isArray(native.bridge?.devices)) {
        native.bridge.devices.forEach((device: any, i: number) => {
            if (device?.enabled !== true || !Array.isArray(device?.services)) {
                return;
            }
            if (typeof device.availableState === 'string' && device.availableState) {
                candidates.push(
                    makeCandidate('yahka', instanceId, device.availableState, ['state'], 'read', 'yahka-availability', {
                        objectId: owner?._id,
                        path: ['native', 'bridge', 'devices', i, 'availableState'],
                    }),
                );
            }
        });
    }
    return { instanceId, coverage: diagnostics.length ? 'partial' : 'complete', candidates, diagnostics };
});
