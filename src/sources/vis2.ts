import type { Extraction } from '../model';
import { diagnostic, isRecord, makeCandidate, source } from './shared';

const sourceId = 'vis-2';
const projectByteLimit = 8 * 1024 * 1024;
const builtin = new Set(['username', 'view', 'wname', 'wid', 'language', 'instance', 'login', 'widget']);
const aliasBinding = /^[A-Za-z_][\w_]*:\s?(.+)$/u;
const groupPlaceholder = /%[^%]+%|\bgroupAttr\d+\b/u;

function isLiteralId(id: string): boolean {
    return (
        Boolean(id.trim()) &&
        id !== 'nothing_selected' &&
        !builtin.has(id) &&
        !id.startsWith('local_') &&
        !groupPlaceholder.test(id) &&
        !/\b(?:https?|ftp):\/\/|[[\]{}"'`\\<>*,;?]/u.test(id)
    );
}

function historyProviderId(value: unknown): string | undefined {
    if (typeof value !== 'string' || !value) {
        return undefined;
    }
    const id = value.startsWith('system.adapter.') ? value.slice('system.adapter.'.length) : value;
    return /^[A-Za-z0-9_-]+\.\d+$/u.test(id) ? `system.adapter.${id}` : undefined;
}

function bindingIds(text: string, widgetOid: unknown): { id: string; column: number }[] {
    const found: { id: string; column: number }[] = [];
    let tokens = 0;
    for (const match of text.matchAll(/\{(.+?)\}/g)) {
        if (++tokens > 50) {
            break;
        }
        const body = match[1];
        if (body.startsWith('"') || body.startsWith('{')) {
            continue;
        }
        const parts = body.split(';');
        const aliases = aliasBinding.test(parts[0].trim());
        let offset = (match.index ?? 0) + 1;
        for (const part of aliases ? parts : parts.slice(0, 1)) {
            const raw = aliases ? aliasBinding.exec(part.trim())?.[1] : part.trim();
            let id = raw?.trim().replace(/\.(?:val|ack|ts|lc)$/, '');
            if (id === 'widgetOid' && typeof widgetOid === 'string') {
                id = widgetOid;
            }
            if (id && isLiteralId(id) && id.split('.').length > 1) {
                found.push({ id, column: offset + 1 });
            }
            offset += part.length + 1;
        }
    }
    return found;
}
export const vis2Source = source(sourceId, 'vis-2', async (ctx, instanceId): Promise<Extraction> => {
    const namespace = instanceId;
    const candidates = [];
    const diagnostics = [];
    let coverage: Extraction['coverage'] = 'complete';
    const dirs = await ctx.directory(namespace, '');
    for (const dir of dirs.filter(d => d.directory)) {
        const path = `${dir.name}/vis-views.json`;
        let data: unknown;
        try {
            const entries = await ctx.directory(namespace, dir.name);
            if (!entries.some(entry => entry.name === 'vis-views.json' && !entry.directory)) {
                continue;
            }
            data = JSON.parse(await ctx.file(namespace, path, projectByteLimit));
        } catch {
            coverage = 'partial';
            diagnostics.push(diagnostic('invalid-vis-project', { file: path, project: dir.name }));
            continue;
        }
        if (!isRecord(data)) {
            coverage = 'partial';
            diagnostics.push(diagnostic('unsupported-vis-project', { file: path, project: dir.name }));
            continue;
        }
        for (const [view, viewData] of Object.entries(data)) {
            if (view === '___settings') {
                continue;
            }
            if (!isRecord(viewData) || !isRecord(viewData.widgets)) {
                coverage = 'partial';
                diagnostics.push(diagnostic('unsupported-vis-view', { file: path, project: dir.name, view }));
                continue;
            }
            const widgets = viewData.widgets;
            for (const [widget, wdata] of Object.entries(widgets)) {
                const fields = wdata?.data;
                const style = wdata?.style;
                const isEchartsWidget = wdata?.tpl === 'tplEchartsChart';
                const echartPresetSelected =
                    isEchartsWidget && typeof fields?.echart_oid === 'string' && isLiteralId(fields.echart_oid);
                const historyPairConfigured =
                    typeof fields?.history_oid === 'string' &&
                    Boolean(fields.history_oid) &&
                    typeof fields?.history_instance === 'string' &&
                    Boolean(fields.history_instance);
                if (echartPresetSelected) {
                    const preset =
                        fields.echart_oid.startsWith('echarts.') || fields.echart_oid.startsWith('flot.')
                            ? fields.echart_oid
                            : `echarts.0.${fields.echart_oid}`;
                    candidates.push(
                        makeCandidate(sourceId, instanceId, preset, ['chart'], 'link', 'chart-preset', {
                            file: path,
                            project: dir.name,
                            view,
                            widget,
                            path: [view, 'widgets', widget, 'data', 'echart_oid'],
                        }),
                    );
                }
                if (isEchartsWidget && historyPairConfigured && !echartPresetSelected) {
                    const historyId =
                        typeof fields.history_oid === 'string' && isLiteralId(fields.history_oid)
                            ? fields.history_oid
                            : undefined;
                    const provider = historyProviderId(fields.history_instance);
                    const providerLocation = {
                        file: path,
                        project: dir.name,
                        view,
                        widget,
                        path: [view, 'widgets', widget, 'data', 'history_instance'],
                    };

                    if (historyId) {
                        candidates.push(
                            makeCandidate(sourceId, instanceId, historyId, ['state'], 'read', 'chart-history', {
                                file: path,
                                project: dir.name,
                                view,
                                widget,
                                path: [view, 'widgets', widget, 'data', 'history_oid'],
                                label: fields.history_instance,
                            }),
                        );
                    }

                    if (provider) {
                        candidates.push(
                            makeCandidate(
                                sourceId,
                                instanceId,
                                provider,
                                ['instance'],
                                'link',
                                'history-instance',
                                providerLocation,
                            ),
                        );
                    } else {
                        coverage = 'partial';
                        diagnostics.push(diagnostic('unresolved-history-provider', providerLocation));
                    }
                }
                for (const [groupName, group] of [
                    ['data', fields],
                    ['style', style],
                ] as const) {
                    if (!group || typeof group !== 'object') {
                        continue;
                    }
                    for (const [field, raw] of Object.entries(group)) {
                        if (typeof raw !== 'string' || !raw) {
                            continue;
                        }
                        const location = {
                            file: path,
                            project: dir.name,
                            view,
                            widget,
                            path: [view, 'widgets', widget, groupName, field],
                        };
                        const chartField =
                            isEchartsWidget &&
                            (field === 'echart_oid' || field === 'history_oid' || field === 'history_instance');
                        const chartHistoryField =
                            isEchartsWidget && (field === 'history_oid' || field === 'history_instance');
                        const chartHistoryEnabled =
                            !chartHistoryField || (historyPairConfigured && !echartPresetSelected);
                        const knownDirect =
                            groupName === 'data' &&
                            field !== 'oidTrueValue' &&
                            field !== 'oidFalseValue' &&
                            (/oid\d{0,2}$/u.test(field) || field.startsWith('oid') || field.startsWith('signals-oid-'));
                        const dynamic = raw.includes('{') || groupPlaceholder.test(raw);
                        const bindings = chartHistoryEnabled ? bindingIds(raw, fields?.oid) : [];
                        for (const { id, column } of bindings) {
                            candidates.push(
                                makeCandidate(sourceId, instanceId, id, ['state'], 'read', 'binding', {
                                    ...location,
                                    column,
                                }),
                            );
                        }
                        if ((knownDirect || chartField) && dynamic && chartHistoryEnabled) {
                            const expected =
                                field === 'echart_oid' ? 'chart' : field === 'history_instance' ? 'instance' : 'state';
                            candidates.push(
                                makeCandidate(sourceId, instanceId, '', [expected], 'read', 'dynamic', location, {
                                    uncertain: true,
                                }),
                            );
                        } else if (knownDirect && !chartField && isLiteralId(raw)) {
                            candidates.push(
                                makeCandidate(
                                    sourceId,
                                    instanceId,
                                    raw,
                                    ['state'],
                                    /^(?:ack_oid|selected_oid)$/i.test(field) ? 'write' : 'read',
                                    'widget-id',
                                    location,
                                ),
                            );
                        }
                    }
                }
            }
        }
    }
    return { instanceId, coverage, candidates, diagnostics };
});
