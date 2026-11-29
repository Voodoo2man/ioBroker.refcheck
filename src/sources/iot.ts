import type { Candidate, Extraction, TargetType } from '../model';
import { asString, instanceNumber, isRecord, makeCandidate, source } from './shared';

export const iotSource = source('iot', 'iot', async (ctx, instanceId, _objects): Promise<Extraction> => {
    const instanceObj = await ctx.object(`system.adapter.iot.${instanceNumber(instanceId, 'iot')}`);
    const native = isRecord(instanceObj?.native) ? instanceObj.native : {};
    const candidates: Candidate[] = [];
    const add = (
        id: string | undefined,
        expected: readonly TargetType[],
        usage: 'read' | 'write' | 'link',
        kind: string,
        path: (string | number)[],
        inactive = false,
    ): void => {
        if (id) {
            candidates.push(
                makeCandidate(
                    'iot',
                    instanceId,
                    id,
                    expected,
                    usage,
                    kind,
                    { objectId: instanceObj?._id, path },
                    { inactive },
                ),
            );
        }
    };
    const text2command = asString(native.text2command);
    if (text2command && text2command !== '_') {
        add(
            `text2command.${text2command}.text`,
            ['state'],
            'write',
            'service-target',
            ['native', 'text2command'],
            native.amazonAlexaV3 === false && native.googleHome === false,
        );
    }
    const nightscout = asString(native.nightscout);
    if (nightscout) {
        add(`system.adapter.nightscout.${nightscout}`, ['instance'], 'link', 'service-instance', [
            'native',
            'nightscout',
        ]);
    }
    if (native.remote === true) {
        for (const field of ['remoteAdminInstance', 'remoteWebInstance', 'remoteMcpInstance']) {
            const adapter = asString(native[field]);
            if (adapter) {
                add(`system.adapter.${adapter}`, ['instance'], 'link', 'remote-instance', ['native', field]);
            }
        }
    }
    if (native.credentialType === 'manager') {
        const credential = asString(native.credentialId);
        if (credential) {
            add(credential, ['config'], 'link', 'credential-config', ['native', 'credentialId']);
        }
    }
    for (const prefix of ['enum.rooms.', 'enum.functions.']) {
        for (const obj of await ctx.objects('object', prefix)) {
            const members = obj.common?.members;
            if (!Array.isArray(members)) {
                continue;
            }
            members.forEach((id: unknown, i: number) => {
                if (typeof id === 'string' && id) {
                    add(id, ['state', 'channel', 'device'], 'link', 'enum-member', [
                        'enum',
                        obj._id,
                        'common',
                        'members',
                        i,
                    ]);
                }
            });
        }
    }
    return { instanceId, coverage: 'complete', candidates, diagnostics: [] };
});
