import type { Extraction, Location } from '../model';
import { isRecord, makeCandidate, source } from './shared';

function providerId(raw: unknown): string | undefined {
    if (typeof raw !== 'string' || !raw) {
        return undefined;
    }
    const id = raw.startsWith('system.adapter.') ? raw.slice('system.adapter.'.length) : raw;
    return /^[A-Za-z0-9_-]+\.\d+$/.test(id) ? `system.adapter.${id}` : undefined;
}

function isSelector(value: string): boolean {
    return /^(?:state|channel|device|enum|function|room)\s*\[/i.test(value);
}

export const echartsSource = source(
    'echarts',
    'echarts',
    async (ctx, instanceId, objects): Promise<Extraction> => {
        const candidates = [];
        const diagnostics: Extraction['diagnostics'] = [];
        let coverage: Extraction['coverage'] = 'complete';
        const systemConfig = await ctx.object('system.config');
        const defaultHistory = systemConfig?.common?.defaultHistory;

        for (const obj of objects) {
            if (obj.type !== 'chart') {
                continue;
            }
            const data = obj.native?.data;
            const dataPath = ['native', 'data'] as const;
            const location = { objectId: obj._id, path: dataPath };
            if (!isRecord(data)) {
                coverage = 'partial';
                diagnostics.push({ code: 'unrecognized-chart-data', location });
                continue;
            }
            const hasLineField = (field: string): boolean => Object.prototype.hasOwnProperty.call(data, field);
            const linesField = hasLineField('_ids') ? '_ids' : hasLineField('lines') ? 'lines' : 'l';
            const rawLines = data[linesField];
            const hasLines = hasLineField('_ids') || hasLineField('lines') || hasLineField('l');
            const lines: unknown[] | undefined = !hasLines
                ? []
                : linesField === '_ids'
                  ? typeof rawLines === 'string'
                      ? rawLines.split(';').map(id => ({ id }))
                      : undefined
                  : Array.isArray(rawLines)
                    ? rawLines
                    : undefined;
            if (!lines) {
                coverage = 'partial';
                diagnostics.push({
                    code: 'unrecognized-chart-lines',
                    location: {
                        objectId: obj._id,
                        path: [...dataPath, linesField],
                        label: 'Expected an array of chart lines or a legacy semicolon-separated ID list',
                    },
                });
            }

            const marksField = data.m ? 'm' : 'marks';
            const marks = data[marksField];
            if (Array.isArray(marks)) {
                marks.forEach((mark: unknown, i: number) => {
                    if (!isRecord(mark)) {
                        return;
                    }
                    for (const field of marksField === 'm' ? ['v', 'vl'] : ['upperValueOrId', 'lowerValueOrId']) {
                        const id = mark[field];
                        if (typeof id === 'string' && id.includes('.') && Number.isNaN(Number(id)) && !isSelector(id)) {
                            candidates.push(
                                makeCandidate('echarts', instanceId, id, ['state'], 'read', 'chart-mark', {
                                    objectId: obj._id,
                                    path: [...dataPath, marksField, i, field],
                                }),
                            );
                        }
                    }
                });
            }
            if (typeof data.ticks === 'string' && data.ticks && !isSelector(data.ticks)) {
                candidates.push(
                    makeCandidate('echarts', instanceId, data.ticks, ['state'], 'read', 'chart-ticks', {
                        objectId: obj._id,
                        path: [...dataPath, 'ticks'],
                    }),
                );
            }
            if (!lines) {
                continue;
            }

            for (let i = 0; i < lines.length; i++) {
                const line = lines[i];
                const linePath: (string | number)[] =
                    linesField === '_ids' ? [...dataPath, '_ids'] : [...dataPath, linesField, i];
                const location: Location = {
                    objectId: obj._id,
                    path: linesField === '_ids' ? linePath : [...linePath, 'id'],
                    ...(linesField === '_ids' ? { label: `_ids[${i}]` } : {}),
                };
                if (!isRecord(line) || typeof line.id !== 'string') {
                    coverage = 'partial';
                    diagnostics.push({
                        code: 'invalid-chart-line',
                        location: { ...location, label: `Line ${i + 1}: expected a string data-point ID` },
                    });
                    continue;
                }
                if (!line.id.trim()) {
                    continue;
                }
                const id = line.id;
                if (isSelector(id)) {
                    coverage = 'partial';
                    diagnostics.push({ code: 'unsupported-chart-selector', location });
                    continue;
                }

                const json = line.instance === 'json';
                const current =
                    data.chartMode === 'donut' || data.chartMode === 'gauge' || line.aggregate === 'current';
                candidates.push(
                    makeCandidate(
                        'echarts',
                        instanceId,
                        id,
                        ['state'],
                        'read',
                        json ? 'chart-json-source' : current ? 'chart-current-source' : 'chart-history-source',
                        location,
                    ),
                );
                if (json || current) {
                    continue;
                }

                const explicitProvider = typeof line.instance === 'string' && line.instance ? line.instance : undefined;
                const provider = providerId(explicitProvider || defaultHistory);
                const providerLocation: Location = {
                    objectId: obj._id,
                    path: explicitProvider ? [...linePath, 'instance'] : linePath,
                    ...(!explicitProvider ? { label: 'system.config.common.defaultHistory' } : {}),
                };
                if (provider) {
                    candidates.push(
                        makeCandidate(
                            'echarts',
                            instanceId,
                            provider,
                            ['instance'],
                            'link',
                            'history-instance',
                            providerLocation,
                            {
                                uncertain: !explicitProvider,
                            },
                        ),
                    );
                } else if (explicitProvider || defaultHistory) {
                    coverage = 'partial';
                    diagnostics.push({ code: 'unresolved-history-provider', location: providerLocation });
                }
            }
        }
        return { instanceId, coverage, candidates, diagnostics };
    },
    'chart',
);
