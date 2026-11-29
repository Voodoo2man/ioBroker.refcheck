import type { Extraction } from '../model';
import { isRecord, makeCandidate, source } from './shared';

function providerId(raw: unknown): string | undefined {
    if (typeof raw !== 'string' || !raw) {
        return undefined;
    }
    return raw.startsWith('system.adapter.') ? raw : `system.adapter.${raw}`;
}
export const echartsSource = source('echarts', 'echarts', async (ctx, instanceId, objects): Promise<Extraction> => {
    const candidates = [];
    const diagnostics = [];
    let coverage: Extraction['coverage'] = 'complete';
    const systemConfig = await ctx.object('system.config');
    const defaultHistory = systemConfig?.common?.defaultHistory;
    for (const obj of objects) {
        if (obj.type !== 'chart' || !isRecord(obj.native?.data)) {
            continue;
        }
        const data = obj.native.data;
        let lines: any[] = [];
        if (typeof data._ids === 'string' && data._ids) {
            lines = data._ids.split(';').map((id: string) => ({ id }));
        } else if (Array.isArray(data.l)) {
            lines = data.l;
        } else if (Array.isArray(data.lines)) {
            lines = data.lines;
        }
        const mode = data.chartMode;
        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            if (!isRecord(line) || typeof line.id !== 'string' || !line.id) {
                continue;
            }
            const json = line.instance === 'json';
            const current = mode === 'donut' || mode === 'gauge' || line.aggregate === 'current';
            candidates.push(
                makeCandidate(
                    'echarts',
                    instanceId,
                    line.id,
                    ['state'],
                    'read',
                    json ? 'chart-json-source' : current ? 'chart-current-source' : 'chart-history-source',
                    {
                        objectId: obj._id,
                        path: [
                            'native',
                            'data',
                            data.l === lines ? 'l' : data.lines === lines ? 'lines' : '_ids',
                            i,
                            'id',
                        ],
                    },
                ),
            );
            if (!json && !current) {
                const provider = providerId(line.instance || defaultHistory);
                if (provider) {
                    candidates.push(
                        makeCandidate(
                            'echarts',
                            instanceId,
                            provider,
                            ['instance'],
                            'link',
                            'history-instance',
                            {
                                objectId: obj._id,
                                path: [
                                    'native',
                                    'data',
                                    data.l === lines ? 'l' : data.lines === lines ? 'lines' : '_ids',
                                    i,
                                    'instance',
                                ],
                            },
                            { uncertain: !line.instance },
                        ),
                    );
                }
            }
        }
        const marks = Array.isArray(data.marks) ? data.marks : Array.isArray(data.m) ? data.m : [];
        marks.forEach((mark: any, i: number) => {
            const fields = Array.isArray(data.marks) ? ['upperValueOrId', 'lowerValueOrId'] : ['v', 'vl'];
            for (const field of fields) {
                const id = mark?.[field];
                if (typeof id === 'string' && id && !/^-?\d+(?:\.\d+)?$/.test(id)) {
                    candidates.push(
                        makeCandidate('echarts', instanceId, id, ['state'], 'read', 'chart-mark', {
                            objectId: obj._id,
                            path: ['native', 'data', Array.isArray(data.marks) ? 'marks' : 'm', i, field],
                        }),
                    );
                }
            }
        });
        if (typeof data.ticks === 'string' && data.ticks) {
            candidates.push(
                makeCandidate('echarts', instanceId, data.ticks, ['state'], 'read', 'chart-ticks', {
                    objectId: obj._id,
                    path: ['native', 'data', 'ticks'],
                }),
            );
            coverage = 'partial';
            diagnostics.push({
                code: 'legacy-chart-ticks',
                location: { objectId: obj._id, path: ['native', 'data', 'ticks'] },
            });
        }
    }
    return { instanceId, coverage, candidates, diagnostics };
});
