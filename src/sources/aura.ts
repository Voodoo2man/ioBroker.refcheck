import type { Candidate, Extraction, Source } from '../model';
import { diagnostic, isRecord, makeCandidate, markInstanceInactive, type Obj } from './shared';

const MAX_CONFIG_BYTES = 8 * 1024 * 1024;
const MAX_WIDGETS = 20_000;
const MAX_CANDIDATES = 20_000;
const MAX_CONFIG_DEPTH = 64;
const GROUP_HOSTS = new Set(['group', 'panels', 'devicecard']);
const WRITABLE_WIDGETS = new Set([
    'switch',
    'dimmer',
    'thermostat',
    'shutter',
    'datepicker',
    'mediaplayer',
    'slider',
    'button',
    'light',
    'knob',
    'aircontrol',
    'input',
]);
const SINGLE_PLACEHOLDER = /\{[A-Za-z_]+\}/u;

interface ParsedConfig {
    value?: unknown;
    present: boolean;
    error?: string;
}

function parseStateValue(value: unknown): ParsedConfig {
    if (value === undefined || value === null || value === '') {
        return { present: false };
    }
    let raw: string;
    try {
        raw = typeof value === 'string' ? value : JSON.stringify(value);
    } catch {
        return { present: true, error: 'invalid-json' };
    }
    if (Buffer.byteLength(raw, 'utf8') > MAX_CONFIG_BYTES) {
        return { present: true, error: 'config-size-limit' };
    }
    try {
        return { value: JSON.parse(raw) as unknown, present: true };
    } catch {
        return { present: true, error: 'invalid-json' };
    }
}

function parseEmbedded(value: unknown): unknown {
    if (typeof value !== 'string') {
        return value;
    }
    try {
        return JSON.parse(value) as unknown;
    } catch {
        return undefined;
    }
}

function getBaseId(reference: string): string {
    const pathSeparator = reference.indexOf('?');
    return (pathSeparator === -1 ? reference : reference.slice(0, pathSeparator)).trim();
}

function widgetTypeUsesWrite(type: string): boolean {
    return WRITABLE_WIDGETS.has(type);
}

function unwrapPersisted(value: unknown): { data: unknown; path: (string | number)[] } {
    if (isRecord(value) && isRecord(value.state)) {
        return { data: value.state, path: ['state'] };
    }
    return { data: value, path: [] };
}

function isDpOptionField(key: string): boolean {
    return (
        key.endsWith('Dp') ||
        key.endsWith('Datapoint') ||
        key.endsWith('DpId') ||
        key.endsWith('DatapointId') ||
        key === 'dpId'
    );
}

export const auraSource: Source = {
    id: 'aura',
    async *collect(ctx) {
        let instances: Obj[];
        try {
            instances = await ctx.objects('instance', 'system.adapter.aura.');
        } catch {
            yield {
                instanceId: '',
                coverage: 'error',
                candidates: [],
                diagnostics: [{ code: 'instance-list-failed' }],
            };
            return;
        }
        const valid = instances.filter(instance => instance._id.startsWith('system.adapter.aura.'));
        if (!valid.length) {
            yield { instanceId: 'aura.*', coverage: 'not-installed', candidates: [], diagnostics: [] };
            return;
        }

        for (const instance of valid) {
            if (ctx.signal.aborted) {
                return;
            }
            const instanceId = instance._id.slice('system.adapter.'.length);
            const configIds = {
                dashboard: `${instanceId}.config.dashboard`,
                groupDefs: `${instanceId}.config.group-defs`,
                popupConfig: `${instanceId}.config.popup-config`,
            };
            const reads = await Promise.all(
                Object.values(configIds).map(async id => {
                    try {
                        return { id, result: parseStateValue((await ctx.state(id))?.val) };
                    } catch {
                        return { id, result: { present: false, error: 'state-read-failed' } satisfies ParsedConfig };
                    }
                }),
            );
            const parsed = new Map(reads.map(read => [read.id, read.result]));
            const diagnostics: Extraction['diagnostics'] = [];
            let coverage: Extraction['coverage'] = 'partial';
            diagnostics.push(diagnostic('aura-pin-vault-not-scanned', { objectId: configIds.dashboard }));

            for (const read of reads) {
                if (read.result.error) {
                    diagnostics.push(diagnostic(`aura-${read.result.error}`, { objectId: read.id }));
                }
            }

            let dashboard = parsed.get(configIds.dashboard)?.value;
            let groupDefs = parsed.get(configIds.groupDefs)?.value;
            let popupConfig = parsed.get(configIds.popupConfig)?.value;
            if (
                isRecord(dashboard) &&
                ('aura-dashboard' in dashboard || 'aura-group-defs' in dashboard || 'aura-popup-config' in dashboard)
            ) {
                const legacy = dashboard;
                dashboard = parseEmbedded(legacy['aura-dashboard']);
                groupDefs ??= parseEmbedded(legacy['aura-group-defs']);
                popupConfig ??= parseEmbedded(legacy['aura-popup-config']);
            }

            const dashboardStore = unwrapPersisted(dashboard);
            const groupStore = unwrapPersisted(groupDefs);
            const popupStore = unwrapPersisted(popupConfig);
            const dashboardData = dashboardStore.data;
            const groupData = groupStore.data;
            const popupData = popupStore.data;
            const dashboardPrefix = dashboardStore.path;
            const groupPrefix = groupStore.path;
            const popupPrefix = popupStore.path;
            const groupDefsData = isRecord(groupData) && isRecord(groupData.defs) ? groupData.defs : groupData;
            const groupDefsPrefix =
                isRecord(groupData) && isRecord(groupData.defs) ? [...groupPrefix, 'defs'] : groupPrefix;

            const layoutList =
                isRecord(dashboardData) && Array.isArray(dashboardData.layouts) ? dashboardData.layouts : [];
            if (
                parsed.get(configIds.dashboard)?.present &&
                (!isRecord(dashboardData) || !Array.isArray(dashboardData.layouts))
            ) {
                diagnostics.push(
                    diagnostic('unrecognized-aura-dashboard', {
                        objectId: configIds.dashboard,
                        path: [...dashboardPrefix, 'layouts'],
                    }),
                );
            }
            const groupMap: Record<string, unknown[]> = {};
            if (groupDefsData !== undefined && groupDefsData !== null) {
                if (isRecord(groupDefsData)) {
                    for (const [defId, children] of Object.entries(groupDefsData)) {
                        if (Array.isArray(children)) {
                            groupMap[defId] = children;
                        } else {
                            diagnostics.push(
                                diagnostic('unrecognized-aura-group-definition', {
                                    objectId: configIds.groupDefs,
                                    path: [...groupDefsPrefix, defId],
                                }),
                            );
                        }
                    }
                } else {
                    diagnostics.push(
                        diagnostic('unrecognized-aura-group-definitions', { objectId: configIds.groupDefs }),
                    );
                }
            }
            const popupViews = isRecord(popupData) && Array.isArray(popupData.views) ? popupData.views : [];
            if (
                parsed.get(configIds.popupConfig)?.present &&
                (!isRecord(popupData) || !Array.isArray(popupData.views))
            ) {
                diagnostics.push(
                    diagnostic('unrecognized-aura-popup-configuration', {
                        objectId: configIds.popupConfig,
                        path: [...popupPrefix, 'views'],
                    }),
                );
            }

            const candidates: Candidate[] = [];
            let candidateLimitReported = false;
            let depthLimitReported = false;
            const addReference = (
                rawId: string,
                objectId: string,
                path: (string | number)[],
                usage: 'read' | 'write',
                kind: string,
                label: string,
            ): void => {
                const targetId = getBaseId(rawId);
                if (!targetId) {
                    diagnostics.push(diagnostic('unresolved-aura-reference', { objectId, path, label }));
                    return;
                }
                if (candidates.length >= MAX_CANDIDATES) {
                    if (!candidateLimitReported) {
                        diagnostics.push(diagnostic('aura-candidate-limit', { objectId, path, label }));
                        candidateLimitReported = true;
                    }
                    return;
                }
                candidates.push(
                    makeCandidate('aura', instanceId, targetId, ['state'], usage, kind, {
                        objectId,
                        path,
                        label: rawId.includes('?') ? `${label}: ${rawId}` : label,
                    }),
                );
            };
            const addDynamicDiagnostic = (objectId: string, path: (string | number)[], label: string): void => {
                diagnostics.push(diagnostic('dynamic-aura-reference', { objectId, path, label }));
            };
            const addReferenceValue = (
                raw: unknown,
                objectId: string,
                path: (string | number)[],
                usage: 'read' | 'write',
                kind: string,
                label: string,
            ): void => {
                if (typeof raw !== 'string') {
                    if (raw !== undefined && raw !== null) {
                        diagnostics.push(diagnostic('unrecognized-aura-reference', { objectId, path, label }));
                    }
                    return;
                }
                const reference = raw.trim();
                if (!reference) {
                    return;
                }
                if (reference.includes('{{') || reference.includes('}}') || SINGLE_PLACEHOLDER.test(reference)) {
                    addDynamicDiagnostic(objectId, path, label);
                    return;
                }
                addReference(reference, objectId, path, usage, kind, label);
            };

            const reportDepthLimit = (objectId: string, path: (string | number)[], label: string): void => {
                if (!depthLimitReported) {
                    diagnostics.push(diagnostic('aura-config-depth-limit', { objectId, path, label }));
                    depthLimitReported = true;
                }
            };
            const scanConditions = (
                value: unknown,
                objectId: string,
                path: (string | number)[],
                label: string,
            ): void => {
                const visit = (node: unknown, currentPath: (string | number)[], depth = 0): void => {
                    if (depth > MAX_CONFIG_DEPTH) {
                        reportDepthLimit(objectId, currentPath, label);
                        return;
                    }
                    if (Array.isArray(node)) {
                        node.forEach((item, index) => visit(item, [...currentPath, index], depth + 1));
                        return;
                    }
                    if (!isRecord(node)) {
                        return;
                    }
                    if (
                        typeof node.datapoint === 'string' &&
                        typeof node.operator === 'string' &&
                        Object.prototype.hasOwnProperty.call(node, 'value')
                    ) {
                        addReferenceValue(
                            node.datapoint,
                            objectId,
                            [...currentPath, 'datapoint'],
                            'read',
                            'aura-condition',
                            label,
                        );
                        if (node.valueType === 'datapoint') {
                            addReferenceValue(
                                node.value,
                                objectId,
                                [...currentPath, 'value'],
                                'read',
                                'aura-condition-value',
                                label,
                            );
                        }
                    }
                    for (const [key, child] of Object.entries(node)) {
                        if (child && typeof child === 'object') {
                            visit(child, [...currentPath, key], depth + 1);
                        }
                    }
                };
                visit(value, path, 0);
            };

            let widgetCount = 0;
            let widgetLimitReported = false;
            const scanWidget = (
                widget: unknown,
                objectId: string,
                path: (string | number)[],
                location: string,
                visitedDefs: Set<string>,
                depth: number,
            ): void => {
                widgetCount++;
                if (widgetCount > MAX_WIDGETS || depth > 64) {
                    if (!widgetLimitReported) {
                        diagnostics.push(diagnostic('aura-widget-limit', { objectId, path, label: location }));
                        widgetLimitReported = true;
                    }
                    return;
                }
                if (!isRecord(widget)) {
                    diagnostics.push(diagnostic('unrecognized-aura-widget', { objectId, path, label: location }));
                    return;
                }
                const type = typeof widget.type === 'string' ? widget.type : '';
                const title = typeof widget.title === 'string' && widget.title ? widget.title : type || 'widget';
                const widgetLocation = `${location} / ${title}`;
                const directUsage = widgetTypeUsesWrite(type) ? 'write' : 'read';
                addReferenceValue(
                    widget.datapoint,
                    objectId,
                    [...path, 'datapoint'],
                    directUsage,
                    'aura-widget-datapoint',
                    widgetLocation,
                );
                if (directUsage === 'write' && typeof widget.datapoint === 'string' && widget.datapoint.trim()) {
                    addReferenceValue(
                        widget.datapoint,
                        objectId,
                        [...path, 'datapoint'],
                        'read',
                        'aura-widget-datapoint',
                        widgetLocation,
                    );
                }

                const options = isRecord(widget.options) ? widget.options : {};
                if (widget.options !== undefined && !isRecord(widget.options)) {
                    diagnostics.push(
                        diagnostic('unrecognized-aura-widget-options', {
                            objectId,
                            path: [...path, 'options'],
                            label: widgetLocation,
                        }),
                    );
                }
                const walkOptions = (node: unknown, currentPath: (string | number)[], depth = 0): void => {
                    if (depth > MAX_CONFIG_DEPTH) {
                        reportDepthLimit(objectId, currentPath, widgetLocation);
                        return;
                    }
                    if (Array.isArray(node)) {
                        node.forEach((item, index) => walkOptions(item, [...currentPath, index], depth + 1));
                        return;
                    }
                    if (!isRecord(node)) {
                        return;
                    }
                    for (const [key, child] of Object.entries(node)) {
                        const childPath = [...currentPath, key];
                        if (isDpOptionField(key)) {
                            addReferenceValue(
                                child,
                                objectId,
                                childPath,
                                key.startsWith('target') || key.startsWith('write') || key === 'dpId'
                                    ? 'write'
                                    : 'read',
                                'aura-widget-option',
                                `${widgetLocation} · options.${childPath.slice(path.length + 1).join('.')}`,
                            );
                        } else if (child && typeof child === 'object') {
                            walkOptions(child, childPath, depth + 1);
                        }
                    }
                };
                walkOptions(options, [...path, 'options']);
                const optionPath = [...path, 'options'] as (string | number)[];
                const addOptionArrayReference = (
                    key: 'metrics' | 'feeds' | 'headerItems' | 'statusItems',
                    field: 'datapoint' | 'dp',
                    usage: 'read' | 'write',
                    kind: string,
                    active?: (entry: Record<string, unknown>) => boolean,
                ): void => {
                    const entries = options[key];
                    if (entries !== undefined && !Array.isArray(entries)) {
                        diagnostics.push(
                            diagnostic('unrecognized-aura-option-array', {
                                objectId,
                                path: [...optionPath, key],
                                label: widgetLocation,
                            }),
                        );
                        return;
                    }
                    for (const [index, entry] of (Array.isArray(entries) ? entries : []).entries()) {
                        if (!isRecord(entry)) {
                            diagnostics.push(
                                diagnostic('unrecognized-aura-option-entry', {
                                    objectId,
                                    path: [...optionPath, key, index],
                                    label: widgetLocation,
                                }),
                            );
                            continue;
                        }
                        if (active && !active(entry)) {
                            continue;
                        }
                        addReferenceValue(
                            entry[field],
                            objectId,
                            [...optionPath, key, index, field],
                            usage,
                            kind,
                            widgetLocation,
                        );
                    }
                };
                addOptionArrayReference(
                    'metrics',
                    'datapoint',
                    'read',
                    'aura-metric',
                    entry => entry.source === undefined || entry.source === 'datapoint',
                );
                addOptionArrayReference(
                    'feeds',
                    'datapoint',
                    'read',
                    'aura-feed',
                    entry => entry.type === 'adapter' && entry.enabled !== false,
                );
                addOptionArrayReference(
                    'headerItems',
                    'dp',
                    'read',
                    'aura-header-datapoint',
                    entry => entry.source === 'dp',
                );
                addOptionArrayReference('statusItems', 'dp', 'read', 'aura-status-datapoint');
                if (
                    ['chart', 'echart', 'echartsPreset'].includes(type) &&
                    Array.isArray(options.series) &&
                    options.series.length
                ) {
                    diagnostics.push(
                        diagnostic('unverified-aura-chart-series', {
                            objectId,
                            path: [...optionPath, 'series'],
                            label: widgetLocation,
                        }),
                    );
                }
                scanConditions(options, objectId, optionPath, widgetLocation);

                const hostDef = typeof options.defId === 'string' && GROUP_HOSTS.has(type) ? options.defId : undefined;
                if (hostDef) {
                    if (!groupMap[hostDef]) {
                        diagnostics.push(
                            diagnostic('missing-aura-group-definition', {
                                objectId: configIds.groupDefs,
                                path: [...groupDefsPrefix, hostDef],
                                label: widgetLocation,
                            }),
                        );
                    } else if (!visitedDefs.has(hostDef)) {
                        const nextVisited = new Set(visitedDefs);
                        nextVisited.add(hostDef);
                        groupMap[hostDef].forEach((child, childIndex) =>
                            scanWidget(
                                child,
                                configIds.groupDefs,
                                [...groupDefsPrefix, hostDef, childIndex],
                                `${widgetLocation} · group`,
                                nextVisited,
                                depth + 1,
                            ),
                        );
                    }
                }
            };

            for (const [layoutIndex, layout] of layoutList.entries()) {
                const layoutPath = [...dashboardPrefix, 'layouts', layoutIndex] as (string | number)[];
                if (!isRecord(layout)) {
                    diagnostics.push(
                        diagnostic('unrecognized-aura-layout', { objectId: configIds.dashboard, path: layoutPath }),
                    );
                    continue;
                }
                const layoutName =
                    typeof layout.name === 'string' && layout.name
                        ? layout.name
                        : typeof layout.id === 'string'
                          ? layout.id
                          : `Layout ${layoutIndex + 1}`;
                if (!Array.isArray(layout.sections)) {
                    diagnostics.push(
                        diagnostic('unrecognized-aura-sections', {
                            objectId: configIds.dashboard,
                            path: [...layoutPath, 'sections'],
                            label: layoutName,
                        }),
                    );
                    continue;
                }
                for (const [sectionIndex, section] of layout.sections.entries()) {
                    const sectionPath = [...layoutPath, 'sections', sectionIndex] as (string | number)[];
                    if (!isRecord(section)) {
                        diagnostics.push(
                            diagnostic('unrecognized-aura-section', {
                                objectId: configIds.dashboard,
                                path: sectionPath,
                                label: layoutName,
                            }),
                        );
                        continue;
                    }
                    const sectionName =
                        typeof section.name === 'string' && section.name ? section.name : `Section ${sectionIndex + 1}`;
                    const sectionLocation = `${layoutName} / ${sectionName}`;
                    scanConditions(
                        section.condition ?? section.conditions,
                        configIds.dashboard,
                        sectionPath,
                        sectionLocation,
                    );
                    if (!Array.isArray(section.tabs)) {
                        diagnostics.push(
                            diagnostic('unrecognized-aura-tabs', {
                                objectId: configIds.dashboard,
                                path: [...sectionPath, 'tabs'],
                                label: sectionLocation,
                            }),
                        );
                        continue;
                    }
                    for (const [tabIndex, tab] of section.tabs.entries()) {
                        const tabPath = [...sectionPath, 'tabs', tabIndex] as (string | number)[];
                        if (!isRecord(tab)) {
                            diagnostics.push(
                                diagnostic('unrecognized-aura-tab', {
                                    objectId: configIds.dashboard,
                                    path: tabPath,
                                    label: sectionLocation,
                                }),
                            );
                            continue;
                        }
                        const tabName = typeof tab.name === 'string' && tab.name ? tab.name : `Tab ${tabIndex + 1}`;
                        const tabLocation = `${sectionLocation} / ${tabName}`;
                        scanConditions(tab.condition ?? tab.conditions, configIds.dashboard, tabPath, tabLocation);
                        if (!Array.isArray(tab.widgets)) {
                            diagnostics.push(
                                diagnostic('unrecognized-aura-widgets', {
                                    objectId: configIds.dashboard,
                                    path: [...tabPath, 'widgets'],
                                    label: tabLocation,
                                }),
                            );
                            continue;
                        }
                        tab.widgets.forEach((widget, widgetIndex) =>
                            scanWidget(
                                widget,
                                configIds.dashboard,
                                [...tabPath, 'widgets', widgetIndex],
                                tabLocation,
                                new Set(),
                                0,
                            ),
                        );
                    }
                }
            }

            for (const [viewIndex, view] of popupViews.entries()) {
                const viewPath = [...popupPrefix, 'views', viewIndex] as (string | number)[];
                if (!isRecord(view) || !Array.isArray(view.widgets)) {
                    diagnostics.push(
                        diagnostic('unrecognized-aura-popup-view', { objectId: configIds.popupConfig, path: viewPath }),
                    );
                    continue;
                }
                const viewName =
                    typeof view.name === 'string' && view.name
                        ? view.name
                        : typeof view.id === 'string'
                          ? view.id
                          : `Popup ${viewIndex + 1}`;
                view.widgets.forEach((widget, widgetIndex) =>
                    scanWidget(
                        widget,
                        configIds.popupConfig,
                        [...viewPath, 'widgets', widgetIndex],
                        `Popup ${viewName}`,
                        new Set(),
                        0,
                    ),
                );
            }

            if (
                parsed.get(configIds.groupDefs)?.error ||
                parsed.get(configIds.popupConfig)?.error ||
                parsed.get(configIds.dashboard)?.error
            ) {
                coverage = 'partial';
            }
            if (diagnostics.some(item => item.code !== 'aura-pin-vault-not-scanned')) {
                coverage = 'partial';
            }
            const extraction = { instanceId, coverage, candidates, diagnostics } satisfies Extraction;
            yield markInstanceInactive(extraction, instance);
        }
    },
};
