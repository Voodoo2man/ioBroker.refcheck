import type { Candidate, Extraction } from '../model';
import { instanceNumber, isRecord, makeCandidate, source } from './shared';

function parameterIds(
    fn: string,
    value: unknown,
    path: (string | number)[],
): Array<{ id: string; path: (string | number)[] }> {
    const out: Array<{ id: string; path: (string | number)[] }> = [];
    const add = (v: unknown, p: (string | number)[]): void => {
        if (typeof v === 'string' && v) {
            out.push({ id: v, path: p });
        }
    };
    if (/^ioBroker\.State(?:\.|$)/.test(fn)) {
        add(value, path);
    } else if (fn === 'ioBroker.MultiState') {
        if (typeof value === 'string') {
            add(value, path);
        } else if (Array.isArray(value)) {
            value.forEach((v, i) => {
                if (isRecord(v)) {
                    add(v.readState, [...path, i, 'readState']);
                    add(v.writeState, [...path, i, 'writeState']);
                }
            });
        }
    } else if (fn === 'ioBroker.homematic.WindowCovering.TargetPosition') {
        const target = Array.isArray(value) ? value[0] : value;
        add(target, Array.isArray(value) ? [...path, 0] : path);
        if (Array.isArray(value)) {
            add(value[1], [...path, 1]);
        } else if (typeof value === 'string') {
            add(value.replace(/\.[^.]+$/, '.WORKING'), path);
        }
    } else if (/^ioBroker\.homematic\.Dimmer\.(?:On|Brightness)$/.test(fn) && isRecord(value)) {
        add(value.levelState, [...path, 'levelState']);
    }
    return out;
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
        if (!isRecord(device) || device.enabled === false || (camera && !device.enabled)) {
            return;
        }
        for (const field of ['services']) {
            if (!Array.isArray(device[field])) {
                continue;
            }
            device[field].forEach((service: any, si: number) => {
                if (!isRecord(service) || service.enabled === false) {
                    return;
                }
                (Array.isArray(service.characteristics) ? service.characteristics : []).forEach(
                    (characteristic: any, ci: number) => {
                        if (!isRecord(characteristic) || !characteristic.enabled) {
                            return;
                        }
                        const fn = characteristic.inOutFunction;
                        if (typeof fn !== 'string') {
                            return;
                        }
                        const parameterPath = [...prefix, di, field, si, 'characteristics', ci, 'inOutParameters'];
                        const supported =
                            /^ioBroker\.State(?:\.|$)/.test(fn) ||
                            fn === 'ioBroker.MultiState' ||
                            fn === 'ioBroker.homematic.WindowCovering.TargetPosition' ||
                            /^ioBroker\.homematic\.Dimmer\.(?:On|Brightness)$/.test(fn) ||
                            fn === 'const';
                        if (!supported) {
                            diagnostics.push({
                                code: 'unsupported-yahka-function',
                                location: {
                                    objectId: owner?._id,
                                    path: [...prefix, di, field, si, 'characteristics', ci, 'inOutFunction'],
                                },
                            });
                        }
                        const ids = parameterIds(fn, characteristic.inOutParameters, parameterPath);
                        for (const item of ids) {
                            out.push(
                                makeCandidate('yahka', instanceId, item.id, ['state'], 'link', 'yahka-binding', {
                                    objectId: owner._id,
                                    path: item.path,
                                    label: `${String(device.name ?? device.type ?? 'device')} / ${String(service.name ?? service.type ?? 'service')} / ${String(characteristic.name ?? characteristic.type ?? 'characteristic')} / ${fn}`,
                                }),
                            );
                        }
                    },
                );
            });
        }
    });
}
export const yahkaSource = source('yahka', 'yahka', async (ctx, instanceId): Promise<Extraction> => {
    const owner = await ctx.object(`system.adapter.yahka.${instanceNumber(instanceId, 'yahka')}`);
    const native = isRecord(owner?.native) ? owner.native : {};
    const candidates: Candidate[] = [];
    const diagnostics: Extraction['diagnostics'] = [];
    inspectTree(native.bridge?.devices, ['native', 'bridge', 'devices'], owner, instanceId, candidates, diagnostics);
    inspectTree(native.cameras, ['native', 'cameras'], owner, instanceId, candidates, diagnostics);
    if (Array.isArray(native.bridge?.devices)) {
        native.bridge.devices.forEach((device: any, i: number) => {
            if (device?.enabled === false || !Array.isArray(device?.services)) {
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
