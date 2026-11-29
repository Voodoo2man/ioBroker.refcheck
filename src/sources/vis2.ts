import type { Extraction } from '../model';
import { diagnostic, isRecord, makeCandidate, source } from './shared';

const sourceId = 'vis-2';
const projectByteLimit = 8 * 1024 * 1024;
const builtin = new Set(['username', 'view', 'wname', 'wid', 'language', 'instance', 'login', 'widget']);
const aliasBinding = /^[A-Za-z_][\w_]*:\s?(.+)$/u;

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
            if (
                id &&
                !builtin.has(id) &&
                !id.startsWith('local_') &&
                !/\b(?:https?|ftp):\/\/|[[\]{}"'`\\<>*,;?]/u.test(id) &&
                id.split('.').length > 1
            ) {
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
                if (
                    wdata?.tpl === 'tplEchartsChart' &&
                    typeof fields?.echart_oid === 'string' &&
                    fields.echart_oid &&
                    fields.echart_oid !== 'nothing_selected'
                ) {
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
                if (
                    wdata?.tpl === 'tplEchartsChart' &&
                    typeof fields?.history_oid === 'string' &&
                    fields.history_oid &&
                    typeof fields.history_instance === 'string' &&
                    fields.history_instance
                ) {
                    candidates.push(
                        makeCandidate(sourceId, instanceId, fields.history_oid, ['state'], 'read', 'chart-history', {
                            file: path,
                            project: dir.name,
                            view,
                            widget,
                            path: [view, 'widgets', widget, 'data', 'history_oid'],
                            label: fields.history_instance,
                        }),
                    );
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
                        const dynamic = raw.includes('{') && /(?:oid|id\d*|visibility-oid|signals-oid)/i.test(field);
                        const bindings = bindingIds(raw, fields?.oid);
                        for (const { id, column } of bindings) {
                            candidates.push(
                                makeCandidate(sourceId, instanceId, id, ['state'], 'read', 'binding', {
                                    ...location,
                                    column,
                                }),
                            );
                        }
                        if (raw.startsWith('{')) {
                            if (dynamic) {
                                candidates.push(
                                    makeCandidate(sourceId, instanceId, '', ['state'], 'read', 'dynamic', location, {
                                        uncertain: true,
                                    }),
                                );
                            }
                            continue;
                        }
                        const knownDirect =
                            /^(?:oid\d{0,2}|visibility-oid|signals-oid-\d+|lc-oid|table_oid|event_oid|ack_oid|selected_oid)$/i.test(
                                field,
                            );
                        if (
                            knownDirect &&
                            !raw.startsWith('"') &&
                            raw !== 'nothing_selected' &&
                            !raw.includes('%') &&
                            !raw.includes('{')
                        ) {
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
                        } else if (knownDirect && (dynamic || /%[^%]+%|\bgroupAttr\d+\b/u.test(raw))) {
                            candidates.push(
                                makeCandidate(sourceId, instanceId, '', ['state'], 'read', 'dynamic', location, {
                                    uncertain: true,
                                }),
                            );
                        }
                    }
                }
            }
        }
    }
    return { instanceId, coverage, candidates, diagnostics };
});
