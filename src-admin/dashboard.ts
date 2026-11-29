import { AdminConnection, isPermissionError } from '@iobroker/socket-client';
type Coverage = 'complete' | 'partial' | 'not-installed' | 'skipped' | 'error';
type Outcome = 'missing' | 'type-conflict' | 'dynamic' | 'unresolved' | 'invalid';
type FindingLocation = {
    objectId?: string;
    file?: string;
    project?: string;
    view?: string;
    widget?: string;
    path?: (string | number)[];
    line?: number;
    column?: number;
    label?: string;
};
type Finding = {
    key: string;
    outcome: Outcome;
    sourceId: string;
    instanceId: string;
    targetId: string;
    expected: string[];
    usage: string;
    kind: string;
    location: FindingLocation;
    inactive?: boolean;
    stale?: boolean;
    ignored?: boolean;
};
type SourceReport = {
    sourceId: string;
    instanceId: string;
    coverage: Coverage;
    checked: number;
    diagnostics: { code: string; location?: FindingLocation }[];
};
type ScanReport = {
    id: string;
    startedAt: number;
    finishedAt: number;
    coverage: Coverage;
    sources: SourceReport[];
    count: number;
};
type Status = {
    running: boolean;
    scanId?: string;
    startedAt?: number;
    sourceId?: string;
    lastError?: string;
    report?: ScanReport;
};
type Envelope<T> =
    { ok: true; data: T } | { ok: false; error: 'forbidden' | 'offline' | 'invalid' | 'failed'; detail?: string };
type Instance = { _id: string; common?: { enabled?: boolean; name?: string; title?: string }; native?: unknown };
declare global {
    interface Window {
        REFCHECK_PREVIEW_FIXTURES?: boolean;
    }
}
const TEXT: Record<string, Record<string, string>> = {
    en: {
        title: 'Reference check',
        subtitle: 'Find and follow broken references across your ioBroker setup.',
        dashboard: 'Overview',
        findings: 'Findings',
        history: 'History',
        profiles: 'Profiles',
        start: 'Start scan',
        scanning: 'Scan in progress',
        lastScan: 'Last scan',
        coverage: 'Coverage',
        checked: 'Sources checked',
        partialSources: 'Limited sources',
        issues: 'Findings',
        sources: 'Sources',
        recent: 'Recent findings',
        all: 'View all findings',
        noReport: 'Run your first scan to see the reference health of your system.',
        partial: 'Some sources could not be fully checked. Review coverage before interpreting results.',
        empty: 'No findings match these filters.',
        search: 'Search ID or location…',
        source: 'All sources',
        sourceName: 'Source',
        aliases: 'Aliases',
        generatedBlockly: 'Generated Blockly code',
        outcome: 'All finding types',
        status: 'All statuses',
        active: 'Active',
        inactive: 'Inactive',
        stale: 'Stale',
        ignored: 'Ignored',
        missing: 'Missing target',
        typeConflict: 'Type conflict',
        dynamic: 'Dynamic reference',
        unresolved: 'Unresolved',
        invalid: 'Invalid reference',
        aliasWithoutTarget: 'Alias without target',
        yahkaWithoutBinding: 'Yahka device without a data point binding',
        yahkaWithoutTarget: 'Yahka binding without a target',
        complete: 'Complete',
        partialCoverage: 'Partial',
        notInstalled: 'Not installed',
        skipped: 'Skipped',
        error: 'Error',
        found: 'findings',
        checkedSources: 'sources checked',
        details: 'Finding details',
        copy: 'Copy ID',
        copied: 'Copied',
        ignore: 'Ignore finding',
        unignore: 'Unignore finding',
        export: 'Export JSON',
        retry: 'Retry',
        incomparable: 'No comparable previous scan',
        offline: 'No Refcheck instance is available. Select or start an instance in ioBroker Admin.',
        acl: 'Access denied. Enable authentication in ioBroker Admin and sign in as an administrator.',
        failed: 'Request failed. Please try again.',
        loading: 'Loading Refcheck…',
        started: 'Scan started.',
        already: 'A scan is already running.',
        since: 'Started',
        duration: 'Duration',
        new: 'new',
        resolved: 'resolved',
        historyEmpty: 'Completed scans will appear here.',
        profilesEmpty: 'No profile information is available.',
        builtIn: 'Built-in sources',
        automatic: 'Automatically discovered adapter profiles',
        automaticProfilesEmpty: 'No installed adapters provide a Refcheck profile.',
        custom: 'Custom profiles',
        profileImport: 'Import profile',
        exportProfile: 'Export profile',
        profileError: 'Could not import profile.',
        enabled: 'Enabled',
        disabled: 'Disabled',
        settings: 'Choose an instance',
        disabledInstance: 'Disabled',
        noFindings: 'No findings in this report.',
        scanError: 'The last scan reported an error.',
        download: 'Download report',
        instance: 'Instance',
        kind: 'Reference',
        usage: 'Usage',
        expected: 'Expected',
        location: 'Location',
        close: 'Close',
        openFinding: 'Open details',
        loadingMore: 'Loading more…',
        allLoaded: 'All findings loaded',
        selected: 'Selected instance',
        problem: 'Service status',
        durationSeconds: 's',
        importOk: 'Profile imported.',
        ignoreFailure: 'Could not update ignore status.',
        exportFailure: 'Export could not be completed because scan results changed or a request failed.',
        unknown: 'Unknown',
    },
    de: {
        title: 'Referenzprüfung',
        subtitle: 'Finde und verfolge fehlerhafte Referenzen in deinem ioBroker-System.',
        dashboard: 'Übersicht',
        findings: 'Befunde',
        history: 'Verlauf',
        profiles: 'Profile',
        start: 'Scan starten',
        scanning: 'Scan läuft',
        lastScan: 'Letzter Scan',
        coverage: 'Abdeckung',
        checked: 'Geprüfte Quellen',
        partialSources: 'Eingeschränkte Quellen',
        issues: 'Befunde',
        sources: 'Quellen',
        recent: 'Neue Befunde',
        all: 'Alle Befunde',
        noReport: 'Starte deinen ersten Scan für eine Übersicht der Referenzen.',
        partial: 'Einige Quellen konnten nicht vollständig geprüft werden. Prüfe die Abdeckung vor der Auswertung.',
        empty: 'Keine Befunde für diese Filter.',
        search: 'ID oder Fundort suchen…',
        source: 'Alle Quellen',
        sourceName: 'Quelle',
        aliases: 'Aliase',
        generatedBlockly: 'Generierter Blockly-Code',
        outcome: 'Alle Befundarten',
        status: 'Alle Status',
        active: 'Aktiv',
        inactive: 'Inaktiv',
        stale: 'Veraltet',
        ignored: 'Ignoriert',
        missing: 'Ziel fehlt',
        typeConflict: 'Typkonflikt',
        dynamic: 'Dynamische Referenz',
        unresolved: 'Nicht aufgelöst',
        invalid: 'Ungültige Referenz',
        aliasWithoutTarget: 'Alias ohne Ziel',
        yahkaWithoutBinding: 'Yahka-Gerät ohne Datenpunktbindung',
        yahkaWithoutTarget: 'Yahka-Bindung ohne Ziel',
        complete: 'Vollständig',
        partialCoverage: 'Teilweise',
        notInstalled: 'Nicht installiert',
        skipped: 'Übersprungen',
        error: 'Fehler',
        found: 'Befunde',
        checkedSources: 'Quellen geprüft',
        details: 'Befunddetails',
        copy: 'ID kopieren',
        copied: 'Kopiert',
        ignore: 'Befund ignorieren',
        unignore: 'Ignorieren aufheben',
        export: 'JSON exportieren',
        retry: 'Erneut versuchen',
        incomparable: 'Kein vergleichbarer vorheriger Scan',
        offline: 'Keine Refcheck-Instanz verfügbar. Wähle oder starte eine Instanz in ioBroker Admin.',
        acl: 'Zugriff verweigert. Aktiviere die Authentifizierung in ioBroker Admin und melde dich als Administrator an.',
        failed: 'Anfrage fehlgeschlagen. Bitte erneut versuchen.',
        loading: 'Refcheck wird geladen…',
        started: 'Scan gestartet.',
        already: 'Ein Scan läuft bereits.',
        since: 'Gestartet',
        duration: 'Dauer',
        new: 'neu',
        resolved: 'behoben',
        historyEmpty: 'Abgeschlossene Scans erscheinen hier.',
        profilesEmpty: 'Keine Profilinformationen verfügbar.',
        builtIn: 'Integrierte Quellen',
        automatic: 'Automatisch erkannte Adapterprofile',
        automaticProfilesEmpty: 'Kein installierter Adapter liefert ein Refcheck-Profil.',
        custom: 'Eigene Profile',
        profileImport: 'Profil importieren',
        exportProfile: 'Profil exportieren',
        profileError: 'Profil konnte nicht importiert werden.',
        enabled: 'Aktiviert',
        disabled: 'Deaktiviert',
        settings: 'Instanz wählen',
        disabledInstance: 'Deaktiviert',
        noFindings: 'Keine Befunde in diesem Bericht.',
        scanError: 'Der letzte Scan meldete einen Fehler.',
        download: 'Bericht herunterladen',
        instance: 'Instanz',
        kind: 'Referenz',
        usage: 'Verwendung',
        expected: 'Erwartet',
        location: 'Fundort',
        close: 'Schließen',
        openFinding: 'Details öffnen',
        loadingMore: 'Weitere werden geladen…',
        allLoaded: 'Alle Befunde geladen',
        selected: 'Ausgewählte Instanz',
        problem: 'Dienststatus',
        durationSeconds: 's',
        importOk: 'Profil importiert.',
        ignoreFailure: 'Ignorierstatus konnte nicht geändert werden.',
        exportFailure: 'Export fehlgeschlagen oder Scan-Ergebnisse haben sich geändert.',
        unknown: 'Unbekannt',
    },
};
const SOURCES = ['javascript', 'vis-2', 'text2command', 'matter', 'iot', 'yahka', 'alexa2', 'echarts', 'alias'];
const RESULT_LIMIT = 100;
const app = document.getElementById('app')!;
const preview = window.REFCHECK_PREVIEW_FIXTURES === true;
let lang = (navigator.language || 'en').toLowerCase().startsWith('de') ? 'de' : 'en';
let instances: Instance[] = [];
let selected = '';
let connection: AdminConnection | undefined;
let currentStatus: Status = { running: false };
let activeView = 'dashboard';
let items: Finding[] = [];
let total = 0;
let offset = 0;
const filters = { query: '', sourceId: '', instanceId: '', outcome: '', status: '' };
let requestRevision = 0;
let statusTimer: number | undefined;
let errorMessage = '';
let modalFinding: Finding | undefined;
let modalOpener: HTMLElement | null = null;
let sourceProfiles: {
    builtIn: string[];
    automatic: string[];
    custom: { profile: { id: string; version?: number; [key: string]: unknown }; enabled: boolean }[];
} = { builtIn: [], automatic: [], custom: [] };
let historyRows: {
    id: string;
    startedAt: number;
    finishedAt: number;
    coverage: Coverage;
    sources: SourceReport[];
    count: number;
    newCount?: number;
    resolvedCount?: number;
}[] = [];
const previewFixtures: { status: Status; findings: Finding[] } = {
    status: {
        running: false,
        report: {
            id: 'preview-20261129',
            startedAt: Date.now() - 3600000,
            finishedAt: Date.now() - 3000000,
            coverage: 'partial',
            count: 3,
            sources: SOURCES.map((sourceId, i) => ({
                sourceId,
                instanceId: `system.adapter.${sourceId}.0`,
                coverage: i === 4 ? 'not-installed' : i === 6 ? 'partial' : 'complete',
                checked: i === 4 ? 0 : 18 + i,
                diagnostics: [],
            })),
        },
    },
    findings: [
        {
            key: 'script:demo:1',
            outcome: 'missing',
            sourceId: 'javascript',
            instanceId: 'javascript.0',
            targetId: 'device.room.thermostat.setpoint',
            expected: ['state'],
            usage: 'read',
            kind: 'state-id',
            location: { objectId: 'script.js.house.climate', line: 42, label: 'Climate schedule' },
        },
        {
            key: 'vis:living:widget:temperature',
            outcome: 'type-conflict',
            sourceId: 'vis-2',
            instanceId: 'vis-2.0',
            targetId: 'device.living.temperature',
            expected: ['state'],
            usage: 'binding',
            kind: 'widget-binding',
            location: {
                project: 'living-room',
                view: 'Main',
                widget: 'tplState',
                path: ['data', 'oid'],
                label: 'Temperature display',
            },
        },
        {
            key: 'matter:entry:4',
            outcome: 'dynamic',
            sourceId: 'matter',
            instanceId: 'matter.0',
            targetId: '',
            expected: ['device'],
            usage: 'mapping',
            kind: 'dynamic-id',
            location: { objectId: 'matter.0.devices.entry_4', label: 'Matter device mapping' },
        },
    ],
};
const t = (key: string): string => TEXT[lang][key] || TEXT.en[key] || key;
function esc(value: unknown): string {
    return (typeof value === 'string' || typeof value === 'number' ? String(value) : '').replace(
        /[&<>"']/g,
        ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!,
    );
}
function date(value?: number): string {
    return typeof value === 'number'
        ? new Intl.DateTimeFormat(lang, { dateStyle: 'medium', timeStyle: 'short' }).format(value)
        : '—';
}
function coverageKey(value?: Coverage): string {
    return (
        (
            {
                complete: 'complete',
                partial: 'partialCoverage',
                'not-installed': 'notInstalled',
                skipped: 'skipped',
                error: 'error',
            } as Record<string, string>
        )[value || ''] || 'unknown'
    );
}
function coverageBadge(value?: Coverage): string {
    const cls =
        value === 'complete'
            ? 'good'
            : value === 'partial' || value === 'not-installed' || value === 'skipped'
              ? 'warn'
              : 'bad';
    return `<span class="badge ${cls}">${esc(t(coverageKey(value)))}</span>`;
}
function outcomeLabel(value: string): string {
    return t(
        (
            {
                missing: 'missing',
                'type-conflict': 'typeConflict',
                dynamic: 'dynamic',
                unresolved: 'unresolved',
                invalid: 'invalid',
            } as Record<string, string>
        )[value] || 'unknown',
    );
}
function findingLabel(f: Finding): string {
    switch (f.kind) {
        case 'alias-target-unconfigured':
            return t('aliasWithoutTarget');
        case 'yahka-device-unbound':
            return t('yahkaWithoutBinding');
        case 'yahka-target-unconfigured':
            return t('yahkaWithoutTarget');
        default:
            return outcomeLabel(f.outcome);
    }
}
function findingId(f: Finding): string {
    return f.targetId || (f.kind === 'alias-target-unconfigured' ? (f.location.objectId ?? '') : '');
}
const SOURCE_NAMES: Record<string, string> = {
    javascript: 'JavaScript',
    matter: 'Matter',
    iot: 'IoT',
    yahka: 'Yahka',
    alexa2: 'Alexa2',
    echarts: 'ECharts',
};
function sourceLabel(id: string): string {
    if (id === 'alias') {
        return t('aliases');
    }
    return Object.hasOwn(SOURCE_NAMES, id) ? SOURCE_NAMES[id] : id;
}
function findingSource(f: Finding): string {
    return f.sourceId === 'javascript' && f.location.label === 'generated Blockly code'
        ? 'JavaScript / Blockly'
        : sourceLabel(f.sourceId);
}
function locationLabel(location: FindingLocation): string | undefined {
    return location.label === 'generated Blockly code' ? t('generatedBlockly') : location.label;
}
function compareFindings(a: Finding, b: Finding): number {
    return (
        a.sourceId.localeCompare(b.sourceId) ||
        a.instanceId.localeCompare(b.instanceId) ||
        (a.location.objectId ?? a.location.file ?? '').localeCompare(b.location.objectId ?? b.location.file ?? '') ||
        a.targetId.localeCompare(b.targetId) ||
        a.key.localeCompare(b.key)
    );
}
function where(f: Finding): string {
    return (
        [
            locationLabel(f.location),
            f.location.project,
            f.location.view,
            f.location.widget,
            f.location.objectId,
            f.location.file,
            f.location.line ? `${lang === 'de' ? 'Zeile' : 'line'} ${f.location.line}` : '',
        ]
            .filter(Boolean)
            .join(' · ') || f.sourceId
    );
}
async function send<T>(action: string, args: Record<string, unknown> = {}): Promise<T> {
    if (preview) {
        return previewSend<T>(action, args);
    }
    if (!connection || !selected) {
        throw new Error('offline');
    }
    let result: Envelope<T>;
    try {
        result = await connection.sendTo<Envelope<T>>(selected, 'refcheck', { version: 1, action, ...args });
    } catch (error) {
        throw new Error(isPermissionError(error) ? 'forbidden' : 'offline');
    }
    if (!result || typeof result !== 'object' || !('ok' in result)) {
        throw new Error('offline');
    }
    if (!result.ok) {
        throw new Error(result.detail || result.error);
    }
    return result.data;
}
async function previewSend<T>(action: string, args: Record<string, unknown>): Promise<T> {
    await new Promise(resolve => setTimeout(resolve, 110));
    if (action === 'status') {
        return previewFixtures.status as T;
    }
    if (action === 'findings') {
        const q = typeof args.query === 'string' ? args.query.toLowerCase() : '';
        const found = previewFixtures.findings.filter(
            f =>
                (!q || `${f.targetId} ${where(f)}`.toLowerCase().includes(q)) &&
                (!args.sourceId || args.sourceId === f.sourceId) &&
                (!args.instanceId || args.instanceId === f.instanceId) &&
                (!args.outcome || args.outcome === f.outcome) &&
                (!args.status || args.status === 'active'),
        );
        found.sort(compareFindings);
        const offset = Number(args.offset || 0);
        return { total: found.length, items: found.slice(offset, offset + Number(args.limit || 100)) } as T;
    }
    if (action === 'history') {
        return [
            {
                id: 'preview-20261129',
                startedAt: Date.now() - 3600000,
                finishedAt: Date.now() - 3000000,
                coverage: 'partial',
                sources: previewFixtures.status.report!.sources,
                count: 3,
                newCount: 2,
                resolvedCount: 1,
            },
        ] as T;
    }
    if (action === 'profiles') {
        return { builtIn: SOURCES, automatic: [], custom: [] } as T;
    }
    if (action === 'start') {
        previewFixtures.status.running = true;
        window.setTimeout(() => {
            previewFixtures.status.running = false;
            previewFixtures.status.report!.finishedAt = Date.now();
            currentStatus = { ...previewFixtures.status };
            render();
        }, 2500);
        return { running: true, scanId: 'preview-scan', alreadyRunning: false } as T;
    }
    if (action === 'ignore') {
        const finding = previewFixtures.findings.find(f => f.key === args.key);
        if (finding) {
            finding.ignored = Boolean(args.ignored);
        }
        return { ignored: Boolean(args.ignored) } as T;
    }
    if (action === 'importProfile' || action === 'setProfile' || action === 'removeProfile') {
        return { ok: true } as T;
    }
    return {} as T;
}
function render(): void {
    const focused = document.activeElement;
    const focusId = focused instanceof HTMLElement && app.contains(focused) ? focused.id : '';
    const selection = focused instanceof HTMLInputElement ? [focused.selectionStart, focused.selectionEnd] : [];
    const r = currentStatus.report;
    const err = errorMessage
        ? `<div class="alert ${errorMessage === t('acl') || errorMessage === t('offline') ? 'error' : ''}" role="alert">${esc(errorMessage)} <button class="button button-quiet" data-action="retry">${esc(t('retry'))}</button></div>`
        : '';
    const active = currentStatus.running;
    app.innerHTML = `<header class="topbar"><img class="brand-icon" src="${preview ? '../admin/refcheck.svg' : 'refcheck.svg'}" alt=""><div class="brand"><h1>${esc(t('title'))}</h1><p>${esc(t('subtitle'))}</p></div><div class="top-actions"><label class="instance-picker"><span>${esc(t('instance'))}</span><select id="instanceSelect" aria-label="${esc(t('settings'))}" ${instances.length < 2 ? 'disabled' : ''}>${instances.map(i => `<option value="${esc(i._id.replace('system.adapter.', ''))}" ${i._id.replace('system.adapter.', '') === selected ? 'selected' : ''}>${esc(i.common?.title || i.common?.name || i._id.replace('system.adapter.', ''))}${i.common?.enabled === false ? ` (${esc(t('disabledInstance'))})` : ''}</option>`).join('')}</select></label><button class="button button-secondary" data-action="export" ${r ? '' : 'disabled'}>${esc(t('export'))}</button></div></header>
 ${err}<section class="hero" aria-label="${esc(t('problem'))}"><div class="hero-content"><div class="eyebrow">${esc(t('problem'))}</div><h2>${r ? `${r.count} ${esc(t('found'))}` : esc(t('noReport'))}</h2><p>${r ? `${esc(t('lastScan'))}: ${esc(date(r.finishedAt))}` : esc(t('subtitle'))}</p><div class="hero-meta"><span><i class="dot ${active ? 'good' : ''}" aria-hidden="true"></i>${active ? esc(t('scanning')) : `${esc(t('checkedSources'))}: ${r?.sources.length || 0}`}</span>${r ? `<span>${esc(t('coverage'))}: ${coverageBadge(r.coverage)}</span>` : ''}${currentStatus.lastError ? `<span class="badge bad">${esc(t('scanError'))}</span>` : ''}</div>${active ? `<div class="progress" aria-label="${esc(t('scanning'))}"></div>` : ''}</div><div class="hero-action"><button class="button button-primary" data-action="start" ${active || !selected || errorMessage === t('acl') ? 'disabled' : ''}>${active ? esc(t('scanning')) : esc(t('start'))}</button></div></section>
 <nav class="nav" aria-label="${esc(t('title'))}">${[
     ['dashboard', 'dashboard'],
     ['findings', 'findings'],
     ['history', 'history'],
     ['profiles', 'profiles'],
 ]
     .map(
         ([id, label]) =>
             `<button data-view="${id}" ${activeView === id ? 'aria-current="page"' : ''}>${esc(t(label))}</button>`,
     )
     .join('')}</nav>
 ${activeView === 'dashboard' ? renderDashboard() : activeView === 'findings' ? renderFindings() : activeView === 'history' ? renderHistory() : renderProfiles()}
 ${modalFinding ? renderModal(modalFinding) : ''}`;
    bind();
    if (focusId) {
        const replacement = document.getElementById(focusId);
        replacement?.focus({ preventScroll: true });
        if (replacement instanceof HTMLInputElement && selection[0] != null && selection[1] != null) {
            replacement.setSelectionRange(selection[0], selection[1]);
        }
    }
}
function renderDashboard(): string {
    const r = currentStatus.report;
    if (!r) {
        return `<section class="card"><div class="empty">${esc(t('noReport'))}</div></section>`;
    }
    const limited = r.sources.filter(s => s.coverage !== 'complete').length;
    const diagnostics = r.sources.flatMap(source =>
        source.diagnostics.map(diagnostic => `${source.instanceId || source.sourceId}: ${diagnostic.code}`),
    );
    return `${r.coverage !== 'complete' ? `<div class="alert">${esc(t('partial'))}</div>` : ''}<div class="grid"><section class="card"><div class="card-heading"><h3>${esc(t('sources'))}</h3>${coverageBadge(r.coverage)}</div><div class="stats"><div class="stat"><strong>${esc(String(r.count))}</strong><span>${esc(t('issues'))}</span></div><div class="stat"><strong>${esc(String(r.sources.filter(s => s.coverage === 'complete').length))}/${r.sources.length}</strong><span>${esc(t('checked'))}</span></div><div class="stat"><strong>${esc(String(limited))}</strong><span>${esc(t('partialSources'))}</span></div></div><div class="source-list">${r.sources.map(s => `<div class="source" title="${esc(s.instanceId)}"><span class="dot ${s.coverage === 'complete' ? 'good' : s.coverage === 'error' ? 'bad' : 'warn'}" aria-hidden="true"></span><span class="source-name">${esc(s.sourceId)}</span>${coverageBadge(s.coverage)}</div>`).join('')}</div>${diagnostics.length ? `<details class="coverage-details"><summary>${esc(t('coverage'))}</summary><ul>${diagnostics.map(detail => `<li>${esc(detail)}</li>`).join('')}</ul></details>` : ''}</section><section class="card"><div class="card-heading"><h3>${esc(t('recent'))}</h3><button class="button button-quiet" data-view="findings">${esc(t('all'))}</button></div>${renderFindingList(items.slice(0, 5))}</section></div>`;
}
function renderFindings(): string {
    const sources = [
        ...new Set([...(currentStatus.report?.sources.map(s => s.sourceId) || []), ...items.map(f => f.sourceId)]),
    ];
    const sourceInstances = [
        ...new Set(
            [...(currentStatus.report?.sources.map(s => s.instanceId) ?? []), ...items.map(f => f.instanceId)].filter(
                Boolean,
            ),
        ),
    ];
    return `<section class="card"><div class="card-heading"><h3>${esc(t('findings'))} <span class="muted">(${total})</span></h3><button class="button button-secondary" data-action="export">${esc(t('export'))}</button></div><div class="toolbar"><input class="search" id="query" type="search" placeholder="${esc(t('search'))}" value="${esc(filters.query)}" aria-label="${esc(t('search'))}"><div class="filters"><label class="sr-only" for="filterSource">${esc(t('source'))}</label><select class="control" id="filterSource"><option value="">${esc(t('source'))}</option>${sources.map(s => `<option value="${esc(s)}" ${filters.sourceId === s ? 'selected' : ''}>${esc(sourceLabel(s))}</option>`).join('')}</select><label class="sr-only" for="filterInstance">${esc(t('instance'))}</label><select class="control" id="filterInstance"><option value="">${esc(t('instance'))}</option>${sourceInstances.map(id => `<option value="${esc(id)}" ${filters.instanceId === id ? 'selected' : ''}>${esc(id)}</option>`).join('')}</select><label class="sr-only" for="filterOutcome">${esc(t('outcome'))}</label><select class="control" id="filterOutcome"><option value="">${esc(t('outcome'))}</option>${(['missing', 'type-conflict', 'dynamic', 'unresolved', 'invalid'] as Outcome[]).map(o => `<option value="${o}" ${filters.outcome === o ? 'selected' : ''}>${esc(outcomeLabel(o))}</option>`).join('')}</select><label class="sr-only" for="filterStatus">${esc(t('status'))}</label><select class="control" id="filterStatus"><option value="">${esc(t('status'))}</option>${['active', 'inactive', 'stale', 'ignored'].map(s => `<option value="${s}" ${filters.status === s ? 'selected' : ''}>${esc(t(s))}</option>`).join('')}</select></div></div><div class="table-list">${renderFindingList(items)}</div><div class="card-heading" style="margin-top:14px"><span class="muted">${offset >= total ? esc(t('allLoaded')) : `${items.length} / ${total}`}</span>${offset < total ? `<button class="button button-secondary" data-action="more">${esc(t('loadingMore'))}</button>` : ''}</div></section>`;
}
function renderFindingList(list: Finding[]): string {
    if (!list.length) {
        return `<div class="empty">${esc(activeView === 'dashboard' && currentStatus.report ? t('noFindings') : t('empty'))}</div>`;
    }
    return list
        .map(f => {
            const name = findingId(f) || findingLabel(f);
            const source = findingSource(f);
            const instance = f.instanceId.replace(/^system\.adapter\./u, '');
            const severity = f.outcome === 'missing' || f.outcome === 'invalid' ? 'bad' : 'warn';
            const outcome = `${findingLabel(f)}${f.ignored ? ` · ${t('ignored')}` : ''}`;
            return `<button class="finding-row" data-finding="${esc(f.key)}" aria-label="${esc(t('openFinding'))}: ${esc(name)} · ${esc(source)}${instance ? ` · ${esc(instance)}` : ''}${name !== outcome ? ` · ${esc(outcome)}` : ''}">
            <span class="finding-content"><span class="finding-id">${esc(name)}</span><span class="finding-location">${esc(where(f))}</span></span>
            <span class="finding-source"><span class="finding-source-label">${esc(t('sourceName'))}</span><strong>${esc(source)}</strong>${instance && instance !== source ? `<span class="finding-instance">${esc(instance)}</span>` : ''}</span>
            <span class="badge finding-outcome ${severity}">${esc(outcome)}</span>
        </button>`;
        })
        .join('');
}
function renderHistory(): string {
    const rows = historyRows.map(report => {
        const delta =
            report.newCount === undefined || report.resolvedCount === undefined
                ? esc(t('incomparable'))
                : `${report.newCount} ${esc(t('new'))} · ${report.resolvedCount} ${esc(t('resolved'))}`;
        const seconds = ((report.finishedAt - report.startedAt) / 1000).toFixed(1);
        return `<div class="history-row"><div><strong>${esc(date(report.finishedAt))}</strong><div class="muted">${report.count} ${esc(t('found'))} · ${delta} · ${esc(seconds)}${esc(t('durationSeconds'))}</div></div><div>${coverageBadge(report.coverage)}</div></div>`;
    });
    return `<section class="card"><div class="card-heading"><h3>${esc(t('history'))}</h3></div>${rows.length ? rows.join('') : `<div class="empty">${esc(t('historyEmpty'))}</div>`}</section>`;
}
function renderProfiles(): string {
    const listed = (ids: string[], empty: string): string =>
        ids.length
            ? ids
                  .map(
                      id =>
                          `<div class="profile-row"><span>${esc(id)}</span><span class="badge good">${esc(t('enabled'))}</span></div>`,
                  )
                  .join('')
            : `<div class="muted">${esc(empty)}</div>`;
    return `<section class="card"><div class="card-heading"><h3>${esc(t('profiles'))}</h3><label class="button button-secondary" for="profileFile">${esc(t('profileImport'))}</label><input class="sr-only" id="profileFile" type="file" accept="application/json,.json"></div><h4>${esc(t('builtIn'))}</h4>${listed(sourceProfiles.builtIn, t('profilesEmpty'))}<h4>${esc(t('automatic'))}</h4>${listed(sourceProfiles.automatic, t('automaticProfilesEmpty'))}<h4>${esc(t('custom'))}</h4>${sourceProfiles.custom.length ? sourceProfiles.custom.map(entry => `<div class="profile-row"><div><strong>${esc(entry.profile.id)}</strong><div class="muted">${esc(t('enabled'))}: ${esc(entry.enabled ? t('enabled') : t('disabled'))}</div></div><div><button class="button button-quiet" data-profile="${esc(entry.profile.id)}" data-enabled="${!entry.enabled}">${esc(entry.enabled ? t('disabled') : t('enabled'))}</button><button class="button button-quiet" data-export-profile="${esc(entry.profile.id)}">${esc(t('exportProfile'))}</button><button class="button button-quiet" data-remove-profile="${esc(entry.profile.id)}">×</button></div></div>`).join('') : `<div class="empty">${esc(t('profilesEmpty'))}</div>`}</section>`;
}
function renderModal(f: Finding): string {
    const loc = f.location;
    const location =
        [
            locationLabel(loc),
            loc.project,
            loc.view,
            loc.widget,
            loc.file,
            loc.objectId,
            loc.line && `line ${loc.line}${loc.column ? `:${loc.column}` : ''}`,
            loc.path && JSON.stringify(loc.path),
        ]
            .filter(Boolean)
            .join(' · ') || '—';
    return `<div class="modal-backdrop" data-action="backdrop"><section class="dialog" role="dialog" aria-modal="true" aria-labelledby="detailTitle"><div class="dialog-header"><div><div class="badge ${f.outcome === 'missing' ? 'bad' : 'warn'}">${esc(findingLabel(f))}</div><h2 id="detailTitle" style="margin-top:10px">${esc(t('details'))}</h2></div><button class="close" data-action="close" aria-label="${esc(t('close'))}">×</button></div><dl class="detail-grid"><dt>ID</dt><dd class="code">${esc(findingId(f) || '—')}</dd><dt>${esc(t('sourceName'))}</dt><dd>${esc(findingSource(f))}${f.instanceId ? ` (${esc(f.instanceId)})` : ''}</dd><dt>${esc(t('location'))}</dt><dd>${esc(location)}</dd><dt>${esc(t('expected'))}</dt><dd>${esc(f.expected.join(', ') || '—')}</dd><dt>${esc(t('usage'))}</dt><dd>${esc(f.usage)}</dd><dt>${esc(t('kind'))}</dt><dd>${esc(f.kind)}</dd></dl><div class="toolbar">${findingId(f) ? `<button class="button button-secondary" data-action="copy">${esc(t('copy'))}</button>` : ''}<button class="button button-quiet" data-action="ignore" data-key="${esc(f.key)}">${esc(f.ignored ? t('unignore') : t('ignore'))}</button></div></section></div>`;
}
function bind(): void {
    app.querySelectorAll<HTMLElement>('[data-view]').forEach(el =>
        el.addEventListener('click', () => {
            activeView = el.dataset.view!;
            render();
            if (activeView === 'findings') {
                void loadFindings(true);
            }
            if (activeView === 'history') {
                void loadHistory();
            }
            if (activeView === 'profiles') {
                void loadProfiles();
            }
        }),
    );
    app.querySelectorAll<HTMLElement>('[data-action]').forEach(el =>
        el.addEventListener('click', event => void action(el.dataset.action!, el, event as MouseEvent)),
    );
    app.querySelectorAll<HTMLElement>('[data-finding]').forEach(el =>
        el.addEventListener('click', () => {
            modalOpener = el;
            modalFinding = items.find(f => f.key === el.dataset.finding);
            render();
            app.querySelector<HTMLButtonElement>('.close')?.focus();
        }),
    );
    app.querySelector<HTMLSelectElement>('#instanceSelect')?.addEventListener('change', e => {
        selected = (e.target as HTMLSelectElement).value;
        requestRevision++;
        if (statusTimer) {
            clearTimeout(statusTimer);
        }
        items = [];
        offset = total = 0;
        currentStatus = { running: false };
        errorMessage = '';
        render();
        void refresh();
    });
    app.querySelector<HTMLInputElement>('#query')?.addEventListener('input', e => {
        filters.query = (e.target as HTMLInputElement).value;
        debounceFindings();
    });
    for (const [id, key] of [
        ['filterSource', 'sourceId'],
        ['filterInstance', 'instanceId'],
        ['filterOutcome', 'outcome'],
        ['filterStatus', 'status'],
    ] as const) {
        app.querySelector<HTMLSelectElement>(`#${id}`)?.addEventListener('change', e => {
            filters[key] = (e.target as HTMLSelectElement).value;
            void loadFindings(true);
        });
    }
    app.querySelector<HTMLInputElement>('#profileFile')?.addEventListener(
        'change',
        e => void importFile((e.target as HTMLInputElement).files?.[0]),
    );
    app.querySelectorAll<HTMLElement>('[data-profile]').forEach(el =>
        el.addEventListener('click', () => void setProfile(el.dataset.profile!, el.dataset.enabled === 'true')),
    );
    app.querySelectorAll<HTMLElement>('[data-remove-profile]').forEach(el =>
        el.addEventListener('click', () => void removeProfile(el.dataset.removeProfile!)),
    );
    app.querySelectorAll<HTMLElement>('[data-export-profile]').forEach(el =>
        el.addEventListener('click', () => exportProfile(el.dataset.exportProfile!)),
    );
}
let searchTimer: number | undefined;
function debounceFindings(): void {
    clearTimeout(searchTimer);
    searchTimer = window.setTimeout(() => void loadFindings(true), 280);
}
async function action(name: string, el: HTMLElement, event: MouseEvent): Promise<void> {
    if (name === 'close') {
        modalFinding = undefined;
        render();
        modalOpener?.focus();
        modalOpener = null;
        return;
    }
    if (name === 'backdrop' && event.target !== el) {
        return;
    }
    if (name === 'start') {
        const instance = selected;
        try {
            const result = await send<{ running: boolean; scanId?: string; alreadyRunning: boolean }>('start');
            if (instance !== selected) {
                return;
            }
            errorMessage = '';
            currentStatus.running = result.running;
            if (result.alreadyRunning) {
                errorMessage = t('already');
            } else {
                errorMessage = t('started');
            }
            render();
            await refresh();
        } catch (e) {
            if (instance === selected) {
                showError(e);
            }
        }
        return;
    }
    if (name === 'retry') {
        errorMessage = '';
        render();
        await refresh();
        return;
    }
    if (name === 'more') {
        await loadFindings(false);
        return;
    }
    if (name === 'export') {
        await exportReport();
        return;
    }
    if (name === 'copy' && modalFinding) {
        try {
            await navigator.clipboard.writeText(findingId(modalFinding));
            errorMessage = t('copied');
        } catch {
            errorMessage = findingId(modalFinding);
        }
        render();
        return;
    }
    if (name === 'ignore' && modalFinding) {
        const f = modalFinding;
        try {
            await send('ignore', { key: f.key, ignored: !f.ignored });
            modalFinding = undefined;
            errorMessage = '';
            await loadFindings(true);
        } catch (e) {
            showError(e);
        }
        return;
    }
}
function showError(e: unknown): void {
    const message = e instanceof Error ? e.message : '';
    errorMessage =
        message === 'forbidden'
            ? t('acl')
            : message === 'offline'
              ? t('offline')
              : message === 'timeout'
                ? t('failed')
                : message || t('failed');
    render();
}
async function refresh(): Promise<void> {
    if (!selected) {
        errorMessage = t('offline');
        render();
        return;
    }
    const revision = ++requestRevision;
    try {
        const status = await send<Status>('status');
        if (revision !== requestRevision) {
            return;
        }
        currentStatus = status;
        errorMessage = '';
        render();
        if (activeView === 'dashboard' || activeView === 'findings') {
            await loadFindings(true);
        }
        if (status.running) {
            watchStatus();
        }
    } catch (e) {
        if (revision === requestRevision) {
            showError(e);
        }
    }
}
function watchStatus(): void {
    if (statusTimer) {
        clearTimeout(statusTimer);
    }
    const instance = selected;
    statusTimer = window.setTimeout(async () => {
        try {
            const s = await send<Status>('status');
            if (instance !== selected) {
                return;
            }
            currentStatus = s;
            render();
            if (s.running) {
                watchStatus();
            } else {
                errorMessage = '';
                await loadFindings(true);
            }
        } catch (e) {
            if (instance === selected) {
                showError(e);
            }
        }
    }, 2400);
}
async function loadFindings(reset: boolean): Promise<void> {
    if (reset) {
        offset = 0;
        items = [];
    }
    const revision = ++requestRevision;
    const requestedOffset = offset;
    try {
        const response = await send<{ total: number; items: Finding[] }>('findings', {
            offset: requestedOffset,
            limit: RESULT_LIMIT,
            ...filters,
        });
        if (revision !== requestRevision) {
            return;
        }
        if (reset) {
            items = [];
        }
        items = items.concat(response.items || []);
        total = response.total || 0;
        offset += response.items?.length || 0;
        render();
    } catch (e) {
        if (revision === requestRevision) {
            showError(e);
        }
    }
}
async function loadHistory(): Promise<void> {
    const instance = selected;
    try {
        const items = await send<typeof historyRows>('history');
        if (instance === selected && activeView === 'history') {
            historyRows = items;
            render();
        }
    } catch (e) {
        if (instance === selected && activeView === 'history') {
            showError(e);
        }
    }
}
async function loadProfiles(): Promise<void> {
    const instance = selected;
    try {
        const profiles = await send<typeof sourceProfiles>('profiles');
        if (instance === selected && activeView === 'profiles') {
            sourceProfiles = profiles;
            render();
        }
    } catch (e) {
        if (instance === selected && activeView === 'profiles') {
            showError(e);
        }
    }
}
async function setProfile(id: string, enabled: boolean): Promise<void> {
    try {
        await send('setProfile', { id, enabled });
        await loadProfiles();
    } catch (e) {
        showError(e);
    }
}
async function removeProfile(id: string): Promise<void> {
    try {
        await send('removeProfile', { id });
        await loadProfiles();
    } catch (e) {
        showError(e);
    }
}
async function importFile(file?: File): Promise<void> {
    if (!file) {
        return;
    }
    try {
        const parsed: unknown = JSON.parse(await file.text());
        await send('importProfile', { profile: parsed });
        errorMessage = t('importOk');
        await loadProfiles();
    } catch (e) {
        showError(e);
    }
}
async function exportReport(): Promise<void> {
    const reportId = currentStatus.report?.id;
    if (!reportId) {
        return;
    }
    try {
        const initial = await send<Status>('status');
        if (initial.report?.id !== reportId) {
            throw new Error('changed');
        }
        let all: Finding[] = [];
        let cursor = 0;
        let expectedTotal: number | undefined;
        while (cursor < 100000) {
            const page = await send<{ total: number; items: Finding[] }>('findings', {
                offset: cursor,
                limit: RESULT_LIMIT,
                ...filters,
                reportId,
            });
            if (expectedTotal === undefined) {
                expectedTotal = page.total;
            } else if (page.total !== expectedTotal) {
                throw new Error('changed');
            }
            all = all.concat(page.items);
            cursor += page.items.length;
            if (!page.items.length || cursor >= page.total) {
                break;
            }
        }
        const final = await send<Status>('status');
        if (final.report?.id !== reportId || (expectedTotal !== undefined && all.length !== expectedTotal)) {
            throw new Error('changed');
        }
        const blob = new Blob(
            [JSON.stringify({ report: initial.report, filters: { ...filters }, findings: all }, null, 2)],
            { type: 'application/json' },
        );
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `refcheck-${reportId}.json`;
        a.click();
        URL.revokeObjectURL(a.href);
        errorMessage = '';
    } catch {
        errorMessage = t('exportFailure');
    }
    render();
}
function exportProfile(id: string): void {
    const entry = sourceProfiles.custom.find(profile => profile.profile.id === id);
    if (!entry) {
        return;
    }
    const blob = new Blob([JSON.stringify(entry.profile, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `refcheck-profile-${id.replace(/[^a-zA-Z0-9._-]/g, '_')}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
}
async function discoverInstances(): Promise<void> {
    if (preview) {
        instances = [
            { _id: 'system.adapter.refcheck.0', common: { name: 'refcheck', title: 'Refcheck', enabled: true } },
        ];
        selected = 'refcheck.0';
        return;
    }
    connection ??= new AdminConnection({
        port: location.port,
        name: 'Refcheck',
        callbackTimeout: 8000,
        doNotLoadAllObjects: true,
        onLanguage: language => {
            lang = language === 'de' ? 'de' : 'en';
            document.documentElement.lang = lang;
        },
    });
    let timer = 0;
    try {
        await Promise.race([
            connection.waitForFirstConnection(),
            new Promise<never>((_, reject) => {
                timer = window.setTimeout(() => reject(new Error('offline')), 8000);
            }),
        ]);
        instances = await connection.getAdapterInstances('refcheck', true);
        const ids = instances.map(i => i._id.replace('system.adapter.', ''));
        if (!ids.includes(selected)) {
            const instance = instances.find(i => i.common?.enabled !== false) ?? instances[0];
            selected = instance?._id.replace('system.adapter.', '') ?? '';
        }
        errorMessage = selected ? '' : t('offline');
    } catch (error) {
        showError(isPermissionError(error) ? new Error('forbidden') : new Error('offline'));
    } finally {
        clearTimeout(timer);
    }
}
function init(): void {
    document.documentElement.lang = lang;
    window.addEventListener('keydown', event => {
        if (event.key === 'Escape' && modalFinding) {
            modalFinding = undefined;
            render();
            modalOpener?.focus();
            modalOpener = null;
        }
    });
    const theme = new URLSearchParams(location.search).get('react');
    if (theme === 'dark' || theme === 'light') {
        document.documentElement.dataset.theme = theme;
    }
    if (!preview && window.parent !== window && location.origin !== 'null') {
        window.parent.postMessage('iobLoaded', location.origin);
    }
    window.addEventListener('pagehide', () => connection?.destroy(), { once: true });
    app.innerHTML = `<div class="loading" role="status">${esc(t('loading'))}</div>`;
    void discoverInstances().then(() => {
        render();
        if (selected) {
            void refresh();
        }
    });
}
if (preview) {
    document.documentElement.dataset.preview = 'true';
}
init();
