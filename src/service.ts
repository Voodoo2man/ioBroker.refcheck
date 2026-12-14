import { randomUUID } from 'node:crypto';
import { compareHistory, type HistoryComparison } from './change-comparison';
import {
    aliasDeletionEvidence,
    aliasDeletionObjectMatches,
    aliasObjectFingerprint,
    type AliasDeletionEvidence,
    type AliasTargetDirection,
} from './alias-deletion';
import { EnumMemberChangedError } from './enum-members';
import { historyDiagnosticCategory, historyDiagnosticLimit } from './history-diagnostics';
import { findCustomDataPointCandidates, findObjectReferences } from './object-references';
import type { Candidate, Coverage, Finding, Report, ScanContext, Source } from './model';
import { partialCoverageMessages, scan } from './scan';
import { defaultScanScope, validScanScope } from './scan-scope';
import {
    historyFindingLimit,
    historyLimit,
    ignoreLimit,
    type HistoryItem,
    type Snapshot,
    type Storage,
} from './storage';
import {
    buildReferenceGraph,
    isReferenceId,
    ReferenceSearchIndex,
    type ReferenceSearchPage,
    type ReferenceSearchSort,
} from './reference-search';
import {
    isTargetUsageId,
    maxTargetStatesPerFamily,
    TargetReferenceIndex,
    TargetUsageReferencePage,
    targetFamily,
    type TargetFamily,
    type TargetUsageItem,
    type TargetUsageReference,
} from './target-usage';

const scanTimeout = 120_000;
const maxReferenceSearchCaches = 4;
const maxTargetUsageSources = 256;
const maxTargetUsagePageSize = 100;
const maxTargetUsageReferenceOffset = 200_000;
const maxTargetUsageReferencePageSize = 100;
const targetUsageReferenceClientPageSize = 50;
const maxTargetUsageReferenceCaches = 4;
const maxCachedTargetUsageReferences = maxTargetUsageReferenceOffset + maxTargetUsageReferencePageSize;
const maxTargetUsageItems = maxTargetStatesPerFamily * 3;
const maxAliasDeletionSelection = 25;
const maxAliasDeletionPreparationTokens = 4;
const aliasDeletionPreparationTtl = 2 * 60_000;
const maxAliasInboundObjectCount = 20_000;
const maxAliasInboundReferences = 10_000;
const maxAliasInboundReferencesPerAlias = 20;
const maxScriptSourceBytes = 8 * 1024 * 1024;
const maxScriptLine = 100_000;
const maxScriptLineLength = 2000;
const referenceUsages = new Set(['read', 'write', 'trigger', 'link']);
const referenceSearchSorts = new Set<ReferenceSearchSort>(['source', 'location', 'usage', 'target']);
const objectTypes = new Set(['state', 'channel', 'device', 'instance', 'script', 'folder', 'enum', 'chart', 'object']);
const outcomes = new Set(['missing', 'type-conflict', 'dynamic', 'unresolved', 'invalid']);
const findingStatuses = new Set(['active', 'inactive', 'stale', 'ignored']);
const safeEnumId =
    /^enum\.(?:rooms|functions)\.[\p{L}\p{N}_$-][\p{L}\p{M}\p{N}_$-]*(?:\.[\p{L}\p{N}_$-][\p{L}\p{M}\p{N}_$-]*)*$/u;
type AliasTargetUpdate = {
    aliasId: string;
    direction: AliasTargetDirection;
    expectedTargetId: string;
    targetId: string;
};
type AliasTargetUpdater = (update: AliasTargetUpdate) => Promise<void>;
type EnumMemberRemoval = { enumId: string; index: number; targetId: string };
type EnumMemberRemover = (removal: EnumMemberRemoval) => Promise<void>;

export interface AliasDeletionAuthorization {
    user: string;
    instanceId: string;
}

export interface AliasDeletionAccess {
    instanceId: string;
    getObject: (id: string, user: string) => Promise<unknown>;
    deleteObject: (id: string, user: string) => Promise<void>;
}

interface AliasDeletionPreparationItem {
    key: string;
    aliasId: string;
    targetId: string;
    finding: AliasDeletionEvidence;
    fingerprint: string;
}

function sameAliasDeletionEvidence(left: AliasDeletionEvidence, right: AliasDeletionEvidence): boolean {
    return (
        left.aliasId === right.aliasId &&
        left.targetId === right.targetId &&
        left.direction === right.direction &&
        left.kind === right.kind &&
        left.outcome === right.outcome
    );
}

interface AliasDeletionPreparation {
    id: string;
    reportId: string;
    user: string;
    instanceId: string;
    expiresAt: number;
    backupId: string;
    backupFileName: string;
    backupByteLength: number;
    items: AliasDeletionPreparationItem[];
    inboundFingerprints: Map<string, string>;
    inboundDiagnostics: string[];
}

function withoutDeletedAliasReferences(
    fingerprint: string | undefined,
    deleted: ReadonlySet<string>,
): string | undefined {
    if (!fingerprint || !deleted.size) {
        return fingerprint;
    }
    const entries = JSON.parse(fingerprint) as string[];
    return JSON.stringify(
        entries.filter(entry => {
            const parts = JSON.parse(entry) as unknown[];
            const location = parts[4];
            return !isRecord(location) || typeof location.objectId !== 'string' || !deleted.has(location.objectId);
        }),
    );
}

interface AliasInboundReference {
    sourceId: string;
    instanceId: string;
    kind: string;
    usage: Candidate['usage'];
    location: Candidate['location'];
    inactive: boolean;
}

interface AliasInboundSummary {
    count: number;
    references: AliasInboundReference[];
    truncated: boolean;
    uncertain: boolean;
}

interface TargetUsageReportData {
    coverage: 'complete' | 'partial';
    sources: { sourceId: string; instanceId: string; coverage: Coverage; diagnostics: string[] }[];
    families: Record<TargetFamily, { coverage: 'complete' | 'partial' | 'error'; diagnostics: string[] }>;
    items: TargetUsageItem[];
    diagnostics: string[];
}

type TargetUsageFilter = 'all' | 'review' | TargetUsageItem['status'];

interface TargetUsageCounts {
    used: number;
    notReferenced: number;
    unknown: number;
}

interface TargetUsageResponse extends TargetUsageReportData {
    reportId: string;
    offset: number;
    limit: number;
    total: number;
    matchedTotal: number;
    counts: TargetUsageCounts;
}

interface TargetUsageCache {
    reportId: string;
    report: TargetUsageReportData;
    counts: TargetUsageCounts;
}

interface TargetUsageReferencesResponse {
    reportId: string;
    targetId: string;
    offset: number;
    limit: number;
    maxOffset: number;
    referenceCount: number;
    coverage: 'complete' | 'partial';
    sources: TargetUsageResponse['sources'];
    references: TargetUsageReference[];
    diagnostics: string[];
}

interface TargetUsageReferenceCache {
    reportId: string;
    targetId: string;
    referenceCount: number;
    references: TargetUsageReference[];
    coverage: 'complete' | 'partial';
    sources: TargetUsageResponse['sources'];
    diagnostics: string[];
    createdAt: number;
}

interface ObjectUsageScan {
    candidates: Candidate[];
    customTargets: ReturnType<typeof findCustomDataPointCandidates>;
    objects: ioBroker.Object[];
    complete: boolean;
}

interface ReferenceSuggestionsResponse {
    prefix: string;
    objectType: string;
    available: boolean;
    suggestions: string[];
    truncated: boolean;
}

interface ReferenceSearchCache {
    scanId: string;
    targetId: string;
    sourceId?: string;
    usage?: Candidate['usage'];
    index: ReferenceSearchIndex;
    targetExists: boolean;
    targetType?: string;
    coverage: Coverage;
    sources: ReferenceSearchPage['sources'];
    diagnostics: string[];
    truncated: boolean;
    createdAt: number;
}

async function collectObjectUsage(
    ctx: ScanContext,
    signal: AbortSignal,
    targetIds: string[],
    includeCustomTargets = false,
): Promise<ObjectUsageScan> {
    try {
        const collection = await abortable(signal, () => ctx.allObjects());
        const customTargets = includeCustomTargets
            ? findCustomDataPointCandidates(collection.objects).filter(
                  ({ objectId }) => !objectId.startsWith('alias.0.') && !objectId.startsWith('0_userdata.0.'),
              )
            : [];
        const selectedTargets = new Set(targetIds);
        customTargets
            .filter(({ objectId }) => isTargetUsageId(objectId))
            .slice(0, maxTargetStatesPerFamily)
            .forEach(target => selectedTargets.add(target.objectId));
        const result = findObjectReferences(collection.objects, [...selectedTargets], {
            maxObjects: collection.objects.length,
            maxNodes: 1_000_000,
        });
        return {
            candidates: result.candidates.map(reference => ({
                sourceId: reference.kind === 'enum' ? 'enum-reference' : 'object-configuration',
                instanceId: '',
                targetId: reference.targetId,
                expected: ['state'],
                usage: 'link',
                kind: reference.kind === 'enum' ? 'enum-member' : 'object-reference',
                location: { objectId: reference.objectId, path: reference.path },
            })),
            customTargets,
            objects: collection.objects,
            complete: collection.complete && result.complete,
        };
    } catch (error) {
        if (signal.aborted) {
            throw error;
        }
        return { candidates: [], customTargets: [], objects: [], complete: false };
    }
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

function aliasTargetValue(object: ioBroker.Object, direction: AliasTargetDirection): unknown {
    const common = object.common as Record<string, unknown> | undefined;
    const alias = common?.alias;
    if (!isRecord(alias)) {
        return undefined;
    }
    const id = alias.id;
    return direction === 'id' ? (typeof id === 'string' ? id : undefined) : isRecord(id) ? id[direction] : undefined;
}

function aliasTargetShapeMatches(
    object: ioBroker.Object,
    direction: AliasTargetDirection,
    allowUnconfiguredDirectTarget = false,
): boolean {
    const common = object.common as Record<string, unknown> | undefined;
    const alias = common?.alias;
    if (direction === 'id' && allowUnconfiguredDirectTarget) {
        if (alias == null || !isRecord(alias)) {
            return true;
        }
        return !isRecord(alias.id) && (typeof alias.id !== 'string' || alias.id === '');
    }
    if (!isRecord(alias)) {
        return false;
    }
    return direction === 'id' ? typeof alias.id === 'string' && alias.id.length > 0 : isRecord(alias.id);
}

function normalizedAliasTarget(value: unknown): string {
    return typeof value === 'string' && value.trim() ? value : '';
}

interface Job {
    scanId: string;
    startedAt: number;
    sourceId?: string;
    abort: AbortController;
    done: Promise<void>;
}

export class RequestError extends Error {}

async function abortable<T>(signal: AbortSignal, operation: () => Promise<T>): Promise<T> {
    signal.throwIfAborted();
    let abort: (() => void) | undefined;
    const interruption = new Promise<never>((_resolve, reject) => {
        abort = () => reject(new Error('Scan interrupted'));
        signal.addEventListener('abort', abort, { once: true });
    });
    try {
        return await Promise.race([operation(), interruption]);
    } finally {
        if (abort) {
            signal.removeEventListener('abort', abort);
        }
    }
}

function badRequest(message: string): never {
    throw new RequestError(message);
}

function parseObject(value: unknown): Record<string, unknown> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        badRequest('Expected a request object');
    }
    return value as Record<string, unknown>;
}

function text(value: unknown, max: number): string | undefined {
    if (value === undefined || value === '') {
        return undefined;
    }
    if (typeof value !== 'string' || value.length > max) {
        badRequest('Invalid text filter');
    }
    return value;
}

function integer(value: unknown, defaultValue: number, min: number, max: number): number {
    if (value === undefined) {
        return defaultValue;
    }
    if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
        badRequest('Invalid pagination');
    }
    return value;
}

function actionId(value: unknown): string {
    if (typeof value !== 'string' || value.length < 1 || value.length > 128) {
        badRequest('Invalid identifier');
    }
    return value;
}

function targetUsageFilter(value: unknown): TargetUsageFilter {
    if (value === undefined) {
        return 'all';
    }
    if (typeof value === 'string' && ['all', 'review', 'used', 'not-referenced', 'unknown'].includes(value)) {
        return value as TargetUsageFilter;
    }
    badRequest('Invalid target usage filter');
}

function targetUsageCounts(items: readonly TargetUsageItem[]): TargetUsageCounts {
    return items.reduce(
        (counts, item) => {
            if (item.status === 'used') {
                counts.used++;
            } else if (item.status === 'not-referenced') {
                counts.notReferenced++;
            } else {
                counts.unknown++;
            }
            return counts;
        },
        { used: 0, notReferenced: 0, unknown: 0 },
    );
}

function targetUsageSearchText(item: TargetUsageItem, lineLabel: string): string {
    const details = item.references
        .map(reference => {
            const location = reference.location;
            return [
                location.label,
                location.objectId,
                location.file,
                location.project,
                location.view,
                location.widget,
                location.line ? `${lineLabel} ${location.line}${location.column ? `:${location.column}` : ''}` : '',
                location.path?.length ? JSON.stringify(location.path) : '',
            ]
                .filter(Boolean)
                .join(' · ');
        })
        .map((location, index) => {
            const reference = item.references[index];
            return `${reference.sourceId} ${reference.instanceId} ${location}`;
        })
        .join(' ');
    return `${item.targetId} ${item.family} ${details}`.toLocaleLowerCase('en-US');
}

function sourceLineAt(source: string, requestedLine: number): string | undefined {
    let start = 0;
    for (let currentLine = 1; currentLine < requestedLine; currentLine++) {
        const next = source.indexOf('\n', start);
        if (next < 0) {
            return undefined;
        }
        start = next + 1;
    }
    const end = source.indexOf('\n', start);
    return source.slice(start, end < 0 ? source.length : end).replace(/\r$/u, '');
}

export function counts(state: Readonly<Snapshot>): { findings: number; hints: number } {
    const ignored = new Set(state.ignored);
    let findings = 0;
    let hints = 0;
    for (const f of state.report?.findings ?? []) {
        if (ignored.has(f.key) || f.inactive || f.stale) {
            continue;
        }
        if (f.outcome === 'dynamic' || f.outcome === 'unresolved') {
            hints++;
        } else {
            findings++;
        }
    }
    return { findings, hints };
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

function isIssue(f: Finding): boolean {
    return f.outcome !== 'dynamic' && f.outcome !== 'unresolved' && !f.inactive && !f.stale;
}

function summarize(report: Report, previous: Report | undefined): HistoryItem {
    const { findings, sources, ...header } = report;
    const issues = findings.filter(isIssue);
    const scope = (item: Report): string =>
        JSON.stringify(
            item.sources
                .map(s => [s.sourceId, s.instanceId, s.coverage])
                .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
        );
    const comparable =
        previous &&
        scope(previous) === scope(report) &&
        report.sources.every(source => source.coverage === 'complete' || source.coverage === 'not-installed');
    let changes: { newCount?: number; resolvedCount?: number } = {};
    if (comparable) {
        const old = new Set(previous.findings.filter(isIssue).map(f => f.key));
        const current = new Set(issues.map(f => f.key));
        changes = {
            newCount: Array.from(current).filter(key => !old.has(key)).length,
            resolvedCount: Array.from(old).filter(key => !current.has(key)).length,
        };
    }
    return {
        ...header,
        sources: sources.map(({ diagnostics, ...source }) => ({
            ...source,
            historyReasons: diagnostics.length
                ? [...new Set(diagnostics.map(({ code }) => historyDiagnosticCategory(code)))].slice(
                      0,
                      historyDiagnosticLimit,
                  )
                : ['partial', 'error', 'skipped'].includes(source.coverage)
                  ? ['incomplete']
                  : [],
        })),
        count: issues.length,
        findingSummaries: issues.slice(0, historyFindingLimit).map(finding => ({
            key: finding.key,
            sourceId: finding.sourceId.slice(0, 128),
            instanceId: finding.instanceId.slice(0, 160),
            ...(finding.targetId && finding.targetId.length <= 256 ? { targetId: finding.targetId } : {}),
            outcome: finding.outcome,
        })),
        findingSummariesTruncated: issues.length > historyFindingLimit,
        ...changes,
    };
}

export class ScanService {
    private job?: Job;
    private closing = false;
    private lastError?: string;
    private readonly lifecycle = new AbortController();
    private usageCheck?: Promise<unknown>;
    private enumMemberRemovalInProgress = false;
    private aliasTargetUpdateInProgress = false;
    private aliasDeletionPreparationInProgress = false;
    private aliasDeletionInProgress = false;
    private readonly aliasDeletionPreparations = new Map<string, AliasDeletionPreparation>();
    private readonly referenceSearchCaches = new Map<string, ReferenceSearchCache>();
    private readonly targetUsageReferenceCaches = new Map<string, TargetUsageReferenceCache>();
    private targetUsageCache?: TargetUsageCache;
    private targetUsageGeneration = 0;

    constructor(
        private readonly storage: Storage,
        private readonly builtIn: readonly Source[],
        private readonly context: (signal: AbortSignal) => ScanContext,
        private readonly changed: () => Promise<void>,
        private readonly updateAliasTarget?: AliasTargetUpdater,
        private readonly removeEnumMember?: EnumMemberRemover,
        private readonly aliasDeletionAccess?: AliasDeletionAccess,
        private readonly warn?: (message: string) => void,
        private readonly info?: (message: string) => void,
        private readonly error?: (message: string) => void,
    ) {}

    private logScanError(message: string): void {
        try {
            this.error?.(message);
        } catch {
            // Logging must not interrupt scan cleanup or status updates.
        }
    }

    status(): object {
        const report = this.storage.current.report;
        const header = report && {
            id: report.id,
            startedAt: report.startedAt,
            finishedAt: report.finishedAt,
            coverage: report.coverage,
            sources: report.sources,
            count: report.findings.length,
        };
        return {
            running: !!this.job,
            scanId: this.job?.scanId,
            startedAt: this.job?.startedAt,
            sourceId: this.job?.sourceId,
            lastError: this.lastError,
            report: header,
        };
    }

    get state(): string {
        return this.job ? 'running' : this.lastError ? 'error' : (this.storage.current.report?.coverage ?? 'idle');
    }

    private activeJob(): Job | undefined {
        return this.job;
    }

    private activeSources(): Promise<Source[]> {
        return Promise.resolve([...this.builtIn]);
    }

    private async runUsageScan<T>(operation: () => Promise<T>, resetTargetUsageCache = false): Promise<T> {
        if (this.job) {
            badRequest('scan-running');
        }
        if (this.aliasDeletionPreparationInProgress || this.aliasDeletionInProgress) {
            badRequest('object-change-running');
        }
        if (this.usageCheck) {
            badRequest('usage-running');
        }
        if (resetTargetUsageCache) {
            this.invalidateTargetUsageCache();
        }
        const task = Promise.resolve().then(operation);
        this.usageCheck = task;
        try {
            return await task;
        } finally {
            if (this.usageCheck === task) {
                this.usageCheck = undefined;
            }
        }
    }

    private targetUsage(data: Record<string, unknown>): Promise<TargetUsageResponse> {
        const page = {
            offset: integer(data.offset, 0, 0, maxTargetUsageItems),
            limit: integer(data.limit, 50, 1, maxTargetUsagePageSize),
            query: (text(data.query, 256) ?? '').trim().toLocaleLowerCase('en-US'),
            filter: targetUsageFilter(data.status),
            lineLabel: text(data.lineLabel, 64) ?? '',
        };
        return this.runUsageScan(async () => {
            const generation = this.targetUsageGeneration;
            const report = await this.collectTargetUsage();
            if (generation !== this.targetUsageGeneration) {
                badRequest('Target usage report expired');
            }
            const cache: TargetUsageCache = {
                reportId: randomUUID(),
                report,
                counts: targetUsageCounts(report.items),
            };
            this.targetUsageCache = cache;
            return this.targetUsagePageResponse(cache, page);
        }, true);
    }

    private targetUsagePage(data: Record<string, unknown>): TargetUsageResponse {
        const reportId = actionId(data.reportId);
        const cache = this.targetUsageCache;
        if (!cache || cache.reportId !== reportId) {
            badRequest('Target usage report expired');
        }
        return this.targetUsagePageResponse(cache, {
            offset: integer(data.offset, 0, 0, maxTargetUsageItems),
            limit: integer(data.limit, 50, 1, maxTargetUsagePageSize),
            query: (text(data.query, 256) ?? '').trim().toLocaleLowerCase('en-US'),
            filter: targetUsageFilter(data.status),
            lineLabel: text(data.lineLabel, 64) ?? '',
        });
    }

    private targetUsagePageResponse(
        cache: TargetUsageCache,
        page: { offset: number; limit: number; query: string; filter: TargetUsageFilter; lineLabel: string },
    ): TargetUsageResponse {
        const { items: allItems, ...report } = cache.report;
        const items = allItems.filter(item => {
            const statusMatches =
                page.filter === 'all' ||
                (page.filter === 'review' ? item.status !== 'used' : item.status === page.filter);
            return statusMatches && (!page.query || targetUsageSearchText(item, page.lineLabel).includes(page.query));
        });
        return {
            ...report,
            reportId: cache.reportId,
            offset: page.offset,
            limit: page.limit,
            total: allItems.length,
            matchedTotal: items.length,
            counts: cache.counts,
            items: items.slice(page.offset, page.offset + page.limit),
        };
    }

    private invalidateTargetUsageCache(): void {
        this.targetUsageGeneration++;
        this.targetUsageCache = undefined;
        this.targetUsageReferenceCaches.clear();
    }

    private async collectTargetUsage(): Promise<TargetUsageReportData> {
        const abort = new AbortController();
        const stop = (): void => abort.abort(new Error('Adapter stopping'));
        this.lifecycle.signal.addEventListener('abort', stop, { once: true });
        let clearTimer: (() => void) | undefined;
        try {
            const ctx = this.context(abort.signal);
            clearTimer = ctx.timeout(() => abort.abort(new Error('Target usage check time limit')), scanTimeout);
            const families = ['alias', 'user-data'] as const;
            const objectPrefixes: Record<(typeof families)[number], string> = {
                alias: 'alias.0.',
                'user-data': '0_userdata.0.',
            };
            const familyResults = await Promise.all(
                families.map(async family => {
                    try {
                        const collection = await abortable(abort.signal, async () => {
                            if (ctx.objectsBounded) {
                                return ctx.objectsBounded('state', objectPrefixes[family], maxTargetStatesPerFamily);
                            }
                            const objects = await ctx.objects('state', objectPrefixes[family]);
                            return {
                                objects: objects.slice(0, maxTargetStatesPerFamily),
                                complete: objects.length <= maxTargetStatesPerFamily,
                            };
                        });
                        const listLimited =
                            !collection.complete || collection.objects.length > maxTargetStatesPerFamily;
                        const idLimited = collection.objects.some(object => object._id.length > 2048);
                        const limited = listLimited || idLimited;
                        return {
                            family,
                            objects: collection.objects
                                .filter(object => object._id.length <= 2048)
                                .slice(0, maxTargetStatesPerFamily),
                            coverage: limited ? ('partial' as const) : ('complete' as const),
                            diagnostics: [
                                ...(listLimited ? ['state-list-limit'] : []),
                                ...(idLimited ? ['state-id-limit'] : []),
                            ],
                        };
                    } catch {
                        return {
                            family,
                            objects: [] as ioBroker.Object[],
                            coverage: 'error' as const,
                            diagnostics: ['object-collection-error'],
                        };
                    }
                }),
            );
            const familyStates = Object.fromEntries(familyResults.map(result => [result.family, result])) as Record<
                (typeof families)[number],
                (typeof familyResults)[number]
            >;
            const objectUsage = await collectObjectUsage(
                ctx,
                abort.signal,
                familyResults.flatMap(result => result.objects.map(object => object._id)),
                true,
            );
            const eligibleCustomTargets = objectUsage.customTargets.filter(target => isTargetUsageId(target.objectId));
            const customTargetLimit =
                eligibleCustomTargets.length !== objectUsage.customTargets.length ||
                eligibleCustomTargets.length > maxTargetStatesPerFamily;
            const customTargets = eligibleCustomTargets.slice(0, maxTargetStatesPerFamily);
            const customTargetIds = new Set(customTargets.map(target => target.objectId));
            const references = new TargetReferenceIndex();
            references.addCustomTargets([...customTargetIds]);
            objectUsage.candidates.forEach(candidate => references.add(candidate));
            if (!objectUsage.complete) {
                references.markIncomplete();
            }

            let sourceList: Source[] = [];
            let report: Report | undefined;
            try {
                sourceList = await abortable(abort.signal, () => this.activeSources());
                report = await abortable(abort.signal, () =>
                    scan(ctx, sourceList, undefined, undefined, {
                        collectOnly: true,
                        targetUsageIds: [...customTargetIds],
                        onCandidate: candidate => references.add(candidate),
                    }),
                );
            } catch {
                if (this.lifecycle.signal.aborted) {
                    throw new Error('Adapter stopping');
                }
            }

            const sourceReports =
                report?.sources ??
                sourceList.slice(0, maxTargetUsageSources).map(source => ({
                    sourceId: source.id,
                    instanceId: '',
                    coverage: 'skipped' as const,
                    checked: 0,
                    diagnostics: [{ code: 'target-usage-time-limit' }],
                }));
            if (
                report?.sources.some(source =>
                    source.diagnostics.some(diagnostic => diagnostic.code === 'dynamic-target-usage'),
                )
            ) {
                references.markUncertainSource();
            }
            const sourceComplete =
                sourceReports.length > 0 &&
                sourceReports.length <= maxTargetUsageSources &&
                sourceReports.every(source => source.coverage === 'complete' || source.coverage === 'not-installed');
            if (!sourceComplete) {
                references.markIncomplete();
            }
            const familyComplete =
                families.every(family => familyStates[family].coverage === 'complete') &&
                objectUsage.complete &&
                !customTargetLimit;
            const referenceComplete =
                sourceComplete && objectUsage.complete && !references.limitHit && !references.hasUncertainReferences;
            const complete = referenceComplete && familyComplete;
            const diagnostics = [
                ...(!sourceComplete ? ['source-coverage-incomplete'] : []),
                ...(!familyComplete ? ['object-collection-incomplete'] : []),
                ...(!objectUsage.complete ? ['object-scan-incomplete'] : []),
                ...(references.limitHit ? ['reference-limit'] : []),
                ...(references.hasUncertainReferences ? ['uncertain-reference'] : []),
                ...(!report ? ['source-collection-incomplete'] : []),
            ];
            if (sourceReports.length > maxTargetUsageSources) {
                diagnostics.push('source-report-limit');
            }
            const sourceRows = sourceReports.slice(0, maxTargetUsageSources).map(source => ({
                sourceId: source.sourceId.slice(0, 128),
                instanceId: source.instanceId.slice(0, 160),
                coverage: source.coverage,
                diagnostics: source.diagnostics.map(diagnostic => diagnostic.code).slice(0, 8),
            }));
            return {
                coverage: complete ? 'complete' : 'partial',
                sources: [
                    ...sourceRows,
                    {
                        sourceId: 'object-configuration',
                        instanceId: '',
                        coverage: objectUsage.complete ? 'complete' : 'partial',
                        diagnostics: objectUsage.complete ? [] : ['object-scan-incomplete'],
                    },
                ],
                families: {
                    alias: {
                        coverage: familyStates.alias.coverage,
                        diagnostics: familyStates.alias.diagnostics,
                    },
                    'user-data': {
                        coverage: familyStates['user-data'].coverage,
                        diagnostics: familyStates['user-data'].diagnostics,
                    },
                    'custom-data': {
                        coverage: objectUsage.complete && !customTargetLimit ? 'complete' : 'partial',
                        diagnostics: [
                            ...(!objectUsage.complete ? ['object-scan-incomplete'] : []),
                            ...(customTargetLimit ? ['state-list-limit'] : []),
                        ],
                    },
                },
                items: references.rows([
                    ...familyResults.flatMap(result => result.objects),
                    ...objectUsage.objects.filter(object => object.type === 'state' && customTargetIds.has(object._id)),
                ]),
                diagnostics,
            };
        } finally {
            clearTimer?.();
            this.lifecycle.signal.removeEventListener('abort', stop);
        }
    }

    private targetUsageReferences(data: Record<string, unknown>): Promise<TargetUsageReferencesResponse> {
        const targetId = data.targetId;
        if (!isTargetUsageId(targetId)) {
            badRequest('Invalid target ID');
        }
        const reportId = data.reportId === undefined ? this.targetUsageCache?.reportId : actionId(data.reportId);
        if (!reportId || this.targetUsageCache?.reportId !== reportId) {
            badRequest('Target usage report expired');
        }
        const offset = integer(data.offset, 0, 0, maxTargetUsageReferenceOffset);
        const limit = integer(data.limit, 50, 1, maxTargetUsageReferencePageSize);
        const key = JSON.stringify([reportId, targetId]);
        this.pruneTargetUsageReferenceCaches();
        const cached = this.targetUsageReferenceCaches.get(key);
        if (cached) {
            if (cached.reportId !== reportId || cached.targetId !== targetId) {
                badRequest('Target usage references expired');
            }
            this.targetUsageReferenceCaches.delete(key);
            this.targetUsageReferenceCaches.set(key, cached);
            return Promise.resolve(this.targetUsageReferenceResponse(cached, offset, limit));
        }
        if (offset !== 0) {
            badRequest('Target usage references expired; request page 0 again');
        }
        const generation = this.targetUsageGeneration;
        return this.runUsageScan(async () => {
            const snapshot = await this.collectTargetUsageReferences(reportId, targetId);
            if (generation !== this.targetUsageGeneration || this.targetUsageCache?.reportId !== reportId) {
                badRequest('Target usage report expired');
            }
            this.pruneTargetUsageReferenceCaches();
            this.targetUsageReferenceCaches.set(key, snapshot);
            this.pruneTargetUsageReferenceCaches();
            return this.targetUsageReferenceResponse(snapshot, offset, limit);
        });
    }

    private async collectTargetUsageReferences(reportId: string, targetId: string): Promise<TargetUsageReferenceCache> {
        const abort = new AbortController();
        const stop = (): void => abort.abort(new Error('Adapter stopping'));
        this.lifecycle.signal.addEventListener('abort', stop, { once: true });
        let clearTimer: (() => void) | undefined;
        const page = new TargetUsageReferencePage(targetId, 0, maxCachedTargetUsageReferences);
        let sources: Source[] = [];
        let report: Report | undefined;
        try {
            const ctx = this.context(abort.signal);
            clearTimer = ctx.timeout(() => abort.abort(new Error('Target usage check time limit')), scanTimeout);
            const target = await abortable(abort.signal, () => ctx.object(targetId));
            if (
                !target ||
                target._id !== targetId ||
                target.type !== 'state' ||
                (!targetFamily(targetId) && findCustomDataPointCandidates([target]).length === 0)
            ) {
                badRequest('Unknown target state');
            }
            const objectUsage = await collectObjectUsage(ctx, abort.signal, [targetId]);
            objectUsage.candidates.forEach(candidate => page.add(candidate));
            try {
                sources = await abortable(abort.signal, () => this.activeSources());
                report = await abortable(abort.signal, () =>
                    scan(ctx, sources, undefined, undefined, {
                        collectOnly: true,
                        targetUsageIds: [targetId],
                        onCandidate: candidate => page.add(candidate),
                    }),
                );
            } catch {
                if (this.lifecycle.signal.aborted) {
                    throw new Error('Adapter stopping');
                }
            }

            const sourceReports =
                report?.sources ??
                sources.slice(0, maxTargetUsageSources).map(source => ({
                    sourceId: source.id,
                    instanceId: '',
                    coverage: 'skipped' as const,
                    checked: 0,
                    diagnostics: [{ code: 'target-usage-time-limit' }],
                }));
            const sourceComplete =
                sourceReports.length > 0 &&
                sourceReports.length <= maxTargetUsageSources &&
                sourceReports.every(source => source.coverage === 'complete' || source.coverage === 'not-installed');
            const complete = sourceComplete && objectUsage.complete && !page.hasUncertainReference;
            const diagnostics = [
                ...(!sourceComplete ? ['source-coverage-incomplete'] : []),
                ...(!objectUsage.complete ? ['object-scan-incomplete'] : []),
                ...(page.hasUncertainReference ? ['uncertain-reference'] : []),
                ...(!report ? ['source-collection-incomplete'] : []),
                ...(sourceReports.length > maxTargetUsageSources ? ['source-report-limit'] : []),
            ];
            const sourceRows = sourceReports.slice(0, maxTargetUsageSources).map(source => ({
                sourceId: source.sourceId.slice(0, 128),
                instanceId: source.instanceId.slice(0, 160),
                coverage: source.coverage,
                diagnostics: source.diagnostics.map(diagnostic => diagnostic.code).slice(0, 8),
            }));
            return {
                reportId,
                targetId,
                referenceCount: page.referenceCount,
                references: page.references,
                coverage: complete ? 'complete' : 'partial',
                sources: [
                    ...sourceRows,
                    {
                        sourceId: 'object-configuration',
                        instanceId: '',
                        coverage: objectUsage.complete ? 'complete' : 'partial',
                        diagnostics: objectUsage.complete ? [] : ['object-scan-incomplete'],
                    },
                ],
                diagnostics,
                createdAt: Date.now(),
            };
        } finally {
            clearTimer?.();
            this.lifecycle.signal.removeEventListener('abort', stop);
        }
    }

    private pruneTargetUsageReferenceCaches(now = Date.now()): void {
        let cachedReferenceCount = 0;
        for (const [key, cache] of this.targetUsageReferenceCaches) {
            if (now - cache.createdAt > scanTimeout) {
                this.targetUsageReferenceCaches.delete(key);
            } else {
                cachedReferenceCount += cache.references.length;
            }
        }
        while (
            this.targetUsageReferenceCaches.size > maxTargetUsageReferenceCaches ||
            cachedReferenceCount > maxCachedTargetUsageReferences
        ) {
            const oldest = this.targetUsageReferenceCaches.keys().next().value;
            if (!oldest) {
                break;
            }
            cachedReferenceCount -= this.targetUsageReferenceCaches.get(oldest)?.references.length ?? 0;
            this.targetUsageReferenceCaches.delete(oldest);
        }
    }

    private targetUsageReferenceResponse(
        cached: TargetUsageReferenceCache,
        offset: number,
        limit: number,
    ): TargetUsageReferencesResponse {
        const truncated = cached.referenceCount > maxTargetUsageReferenceOffset + targetUsageReferenceClientPageSize;
        return {
            reportId: cached.reportId,
            targetId: cached.targetId,
            offset,
            limit,
            maxOffset: maxTargetUsageReferenceOffset,
            referenceCount: cached.referenceCount,
            coverage: cached.coverage === 'complete' && truncated ? 'partial' : cached.coverage,
            sources: cached.sources,
            references: cached.references.slice(offset, offset + limit),
            diagnostics: [...cached.diagnostics, ...(truncated ? ['reference-limit'] : [])],
        };
    }

    private pruneReferenceSearchCaches(now = Date.now()): void {
        for (const [scanId, cache] of this.referenceSearchCaches) {
            if (now - cache.createdAt > scanTimeout) {
                this.referenceSearchCaches.delete(scanId);
            }
        }
        while (this.referenceSearchCaches.size > maxReferenceSearchCaches) {
            const oldest = this.referenceSearchCaches.keys().next().value;
            if (!oldest) {
                break;
            }
            this.referenceSearchCaches.delete(oldest);
        }
    }

    private referenceSearchRequest(data: Record<string, unknown>): Promise<ReferenceSearchPage> {
        const targetId = data.targetId;
        if (!isReferenceId(targetId)) {
            badRequest('Invalid reference target ID');
        }
        const sourceId = text(data.sourceId, 128);
        if (sourceId && !/^[a-z0-9][a-z0-9:._-]*$/iu.test(sourceId)) {
            badRequest('Invalid source filter');
        }
        const usage = text(data.usage, 16);
        if (usage && !referenceUsages.has(usage)) {
            badRequest('Invalid usage filter');
        }
        const query = text(data.query, 200)?.trim() ?? '';
        const sort = (text(data.sort, 16) ?? 'source') as ReferenceSearchSort;
        if (!referenceSearchSorts.has(sort)) {
            badRequest('Invalid reference sort');
        }
        const offset = integer(data.offset, 0, 0, 20_000);
        const limit = integer(data.limit, 25, 1, 50);
        const scanId = text(data.scanId, 128);
        if (scanId) {
            this.pruneReferenceSearchCaches();
            const cached = this.referenceSearchCaches.get(scanId);
            if (!cached || cached.targetId !== targetId || cached.sourceId !== sourceId || cached.usage !== usage) {
                badRequest('Reference search expired; run it again');
            }
            this.referenceSearchCaches.delete(scanId);
            this.referenceSearchCaches.set(scanId, cached);
            return Promise.resolve(this.referenceSearchResponse(cached, offset, limit, query, sort));
        }
        if (offset !== 0) {
            badRequest('Start a reference search before requesting later pages');
        }
        return this.runUsageScan(() =>
            this.collectReferenceSearch(
                targetId,
                limit,
                sourceId,
                usage as Candidate['usage'] | undefined,
                query,
                sort,
            ),
        );
    }

    private async collectReferenceSearch(
        targetId: string,
        limit: number,
        sourceId: string | undefined,
        usage: Candidate['usage'] | undefined,
        query: string,
        sort: ReferenceSearchSort,
    ): Promise<ReferenceSearchPage> {
        const abort = new AbortController();
        const stop = (): void => abort.abort(new Error('Adapter stopping'));
        this.lifecycle.signal.addEventListener('abort', stop, { once: true });
        let clearTimer: (() => void) | undefined;
        const index = new ReferenceSearchIndex(targetId, 0, limit, sourceId, usage);
        try {
            const ctx = this.context(abort.signal);
            clearTimer = ctx.timeout(() => abort.abort(new Error('Reference search time limit')), scanTimeout);
            let target: ioBroker.Object | null = null;
            let targetLookupComplete = true;
            try {
                target = await abortable(abort.signal, () => ctx.object(targetId));
            } catch (error) {
                if (abort.signal.aborted) {
                    throw error;
                }
                targetLookupComplete = false;
            }
            const objectUsage = await collectObjectUsage(ctx, abort.signal, [targetId]);
            objectUsage.candidates.forEach(candidate => index.add(candidate));

            let sourceList: Source[] = [];
            let report: Report | undefined;
            let sourceListTruncated = false;
            try {
                const discovered = await abortable(abort.signal, () => this.activeSources());
                sourceListTruncated = discovered.length > maxTargetUsageSources;
                sourceList = discovered.slice(0, maxTargetUsageSources);
                report = await abortable(abort.signal, () =>
                    scan(ctx, sourceList, undefined, undefined, {
                        collectOnly: true,
                        targetUsage: false,
                        referenceSearch: true,
                        referenceSearchTargetId: targetId,
                        onCandidate: candidate => index.add(candidate),
                    }),
                );
            } catch (error) {
                if (abort.signal.aborted) {
                    throw error;
                }
            }
            abort.signal.throwIfAborted();

            const sourceReports =
                report?.sources ??
                sourceList.map(source => ({
                    sourceId: source.id,
                    instanceId: '',
                    coverage: 'skipped' as const,
                    checked: 0,
                    diagnostics: [{ code: 'reference-search-incomplete' }],
                }));
            const coverage: Coverage =
                !targetLookupComplete ||
                !objectUsage.complete ||
                !report ||
                sourceListTruncated ||
                index.truncated ||
                report.coverage === 'partial' ||
                report.coverage === 'skipped'
                    ? 'partial'
                    : report.coverage;
            const diagnostics = [
                ...(!targetLookupComplete ? ['target-lookup-incomplete'] : []),
                ...(!objectUsage.complete ? ['object-scan-incomplete'] : []),
                ...(!report ? ['source-collection-incomplete'] : []),
                ...(sourceListTruncated || sourceReports.length > maxTargetUsageSources ? ['source-report-limit'] : []),
                ...(index.truncated ? ['reference-limit'] : []),
                ...sourceReports.flatMap(item => item.diagnostics.map(diagnostic => diagnostic.code)),
            ];
            const uniqueDiagnostics = [...new Set(diagnostics)].slice(0, 64);
            const sources = [
                ...sourceReports.slice(0, maxTargetUsageSources).map(source => ({
                    sourceId: source.sourceId.slice(0, 128),
                    instanceId: source.instanceId.slice(0, 160),
                    coverage: source.coverage,
                    diagnostics: source.diagnostics.map(diagnostic => diagnostic.code).slice(0, 8),
                })),
                {
                    sourceId: 'object-configuration',
                    instanceId: '',
                    coverage: objectUsage.complete ? ('complete' as const) : ('partial' as const),
                    diagnostics: objectUsage.complete ? [] : ['object-scan-incomplete'],
                },
            ];
            const cached: ReferenceSearchCache = {
                scanId: report?.id ?? randomUUID(),
                targetId,
                sourceId,
                usage,
                index,
                targetExists: !!target,
                ...(target ? { targetType: target.type } : {}),
                coverage,
                sources,
                diagnostics: uniqueDiagnostics,
                truncated:
                    sourceListTruncated ||
                    sourceReports.length > maxTargetUsageSources ||
                    index.truncated ||
                    !objectUsage.complete,
                createdAt: report?.finishedAt ?? Date.now(),
            };
            this.pruneReferenceSearchCaches();
            this.referenceSearchCaches.delete(cached.scanId);
            this.referenceSearchCaches.set(cached.scanId, cached);
            this.pruneReferenceSearchCaches();
            return this.referenceSearchResponse(cached, 0, limit, query, sort);
        } finally {
            clearTimer?.();
            this.lifecycle.signal.removeEventListener('abort', stop);
        }
    }

    private referenceSearchResponse(
        cached: ReferenceSearchCache,
        offset: number,
        limit: number,
        query: string,
        sort: ReferenceSearchSort,
    ): ReferenceSearchPage {
        const page = cached.index.page(offset, limit, query, sort);
        const truncated = cached.truncated || page.truncated;
        return {
            scanId: cached.scanId,
            createdAt: cached.createdAt,
            targetId: cached.targetId,
            targetExists: cached.targetExists,
            ...(cached.targetType ? { targetType: cached.targetType } : {}),
            offset,
            limit,
            total: page.total,
            coverage: cached.coverage,
            sources: cached.sources,
            diagnostics: cached.diagnostics,
            references: page.references,
            graph: buildReferenceGraph(
                cached.targetId,
                page.references,
                cached.coverage,
                truncated,
                page.nextPage,
                cached.scanId,
                cached.createdAt,
            ),
            truncated,
            ...(page.nextPage === undefined ? {} : { nextPage: page.nextPage }),
        };
    }

    private referenceSuggestions(data: Record<string, unknown>): Promise<ReferenceSuggestionsResponse> {
        const prefix = text(data.prefix, 400);
        if (!prefix) {
            badRequest('Enter an object ID prefix');
        }
        const objectType = text(data.objectType, 32) ?? 'state';
        if (!objectTypes.has(objectType)) {
            badRequest('Invalid object type filter');
        }
        return this.runUsageScan(async () => {
            if (!this.context(this.lifecycle.signal).objectIds) {
                return { prefix, objectType, available: false, suggestions: [], truncated: false };
            }
            const abort = new AbortController();
            const stop = (): void => abort.abort(new Error('Adapter stopping'));
            this.lifecycle.signal.addEventListener('abort', stop, { once: true });
            let clearTimer: (() => void) | undefined;
            try {
                const ctx = this.context(abort.signal);
                clearTimer = ctx.timeout(() => abort.abort(new Error('Object ID suggestion time limit')), scanTimeout);
                try {
                    const ids = await abortable(abort.signal, () => ctx.objectIds!(objectType, prefix, 20));
                    return { prefix, objectType, available: true, suggestions: ids, truncated: ids.length === 20 };
                } catch (error) {
                    if (abort.signal.aborted) {
                        throw error;
                    }
                    return { prefix, objectType, available: true, suggestions: [], truncated: true };
                }
            } finally {
                clearTimer?.();
                this.lifecycle.signal.removeEventListener('abort', stop);
            }
        });
    }

    private compareScans(data: Record<string, unknown>): HistoryComparison {
        const fromId = actionId(data.fromId);
        const toId = actionId(data.toId);
        if (fromId === toId) {
            badRequest('Choose two different scans');
        }
        const from = this.storage.current.history.find(item => item.id === fromId);
        const to = this.storage.current.history.find(item => item.id === toId);
        if (!from || !to) {
            badRequest('Unknown scan history item');
        }
        const chronological =
            from.finishedAt - to.finishedAt || from.startedAt - to.startedAt || from.id.localeCompare(to.id);
        return chronological <= 0 ? compareHistory(from, to) : compareHistory(to, from);
    }

    start(): { running: true; scanId: string; alreadyRunning: boolean } {
        if (this.enumMemberRemovalInProgress) {
            throw new Error('Enum member removal in progress');
        }
        if (this.aliasDeletionPreparationInProgress || this.aliasDeletionInProgress) {
            throw new Error('Object change in progress');
        }
        if (this.closing) {
            throw new Error('Adapter stopping');
        }
        if (this.job) {
            return { running: true, scanId: this.job.scanId, alreadyRunning: true };
        }
        if (!this.usageCheck) {
            this.invalidateTargetUsageCache();
        }
        const scanId = randomUUID();
        const job: Job = { scanId, startedAt: Date.now(), abort: new AbortController(), done: Promise.resolve() };
        this.job = job;
        this.lastError = undefined;
        job.done = this.run(job, this.usageCheck);
        return { running: true, scanId, alreadyRunning: false };
    }

    private async run(job: Job, waitForUsage?: Promise<unknown>): Promise<void> {
        const { signal } = job.abort;
        let clearTimer: (() => void) | undefined;
        let saving = false;
        try {
            const ctx = this.context(signal);
            clearTimer = ctx.timeout(() => job.abort.abort(new Error('Scan time limit')), scanTimeout);
            await abortable(signal, this.changed);
            await abortable(signal, () => this.storage.drained());
            if (waitForUsage) {
                clearTimer();
                clearTimer = undefined;
                await abortable(signal, () =>
                    waitForUsage.then(
                        () => undefined,
                        () => undefined,
                    ),
                );
                this.invalidateTargetUsageCache();
                clearTimer = ctx.timeout(() => job.abort.abort(new Error('Scan time limit')), scanTimeout);
            }
            const { report: previous } = this.storage.current;
            const sources = await this.activeSources();
            const result = await abortable(signal, () =>
                scan(
                    ctx,
                    sources,
                    previous,
                    sourceId => {
                        job.sourceId = sourceId;
                    },
                    {
                        scope: this.storage.current.scanScope ?? defaultScanScope(),
                        ignoredKeys: this.storage.current.ignored,
                    },
                ),
            );
            signal.throwIfAborted();
            if (
                result.sources.some(source =>
                    source.diagnostics.some(item => item.code === 'javascript-identity-limit'),
                )
            ) {
                this.lastError = 'scan-failed';
                this.logScanError(
                    'Reference scan could not safely retain ignored JavaScript identities: the 2000-reference limit was reached. The previous report was retained; review the affected ignore rules or reduce duplicate references.',
                );
                return;
            }
            if (result.coverage === 'error') {
                this.lastError = 'source-failure';
                const failedSources = result.sources
                    .filter(source => source.coverage === 'error')
                    .slice(0, 10)
                    .map(source => {
                        const id = /^[a-z0-9_-]{1,64}$/i.test(source.sourceId) ? source.sourceId : 'unknown-source';
                        const reasons = source.diagnostics
                            .map(({ code }) => code)
                            .slice(0, 3)
                            .join(', ');
                        return reasons ? `${id} (${reasons})` : id;
                    });
                this.logScanError(
                    `Reference scan failed because no source could be checked${failedSources.length ? `: ${failedSources.join('; ')}` : ''}. The previous report was retained.`,
                );
                return;
            }
            const report = { ...result, id: job.scanId, startedAt: job.startedAt };
            saving = true;
            await this.storage.update(
                current => ({
                    ...current,
                    report,
                    history: [summarize(report, previous), ...current.history].slice(0, historyLimit),
                }),
                job.abort.signal,
            );
            saving = false;
            const messages = partialCoverageMessages(report);
            if (messages.warning) {
                this.warn?.(messages.warning);
            }
            if (messages.info) {
                this.info?.(messages.info);
            }
        } catch (error) {
            if (!this.closing) {
                this.lastError = saving ? 'storage-failure' : job.abort.signal.aborted ? 'scan-timeout' : 'scan-failed';
                if (job.abort.signal.aborted && !saving) {
                    this.logScanError('Reference scan timed out; the previous report was retained.');
                } else if (saving) {
                    let code = '';
                    try {
                        const value = (error as NodeJS.ErrnoException | null)?.code;
                        if (
                            typeof value === 'string' &&
                            [
                                'EACCES',
                                'EPERM',
                                'ENOSPC',
                                'EROFS',
                                'EDQUOT',
                                'EMFILE',
                                'ENFILE',
                                'ENOENT',
                                'EIO',
                            ].includes(value)
                        ) {
                            code = ` (${value})`;
                        }
                    } catch {
                        // Error objects can contain untrusted properties.
                    }
                    this.logScanError(
                        `Reference scan result could not be saved${code}; check the instance data directory. The previous report was retained.`,
                    );
                } else {
                    this.logScanError('Reference scan failed unexpectedly; the previous report was retained.');
                }
            }
        } finally {
            clearTimer?.();
            this.job = undefined;
            if (!this.closing) {
                await this.changed().catch(() => undefined);
            }
        }
    }

    async stop(): Promise<void> {
        this.closing = true;
        this.invalidateTargetUsageCache();
        this.lifecycle.abort();
        const job = this.job;
        const usageCheck = this.usageCheck;
        job?.abort.abort();
        await Promise.allSettled([job?.done, usageCheck]);
        await this.storage.drained();
    }

    async request(input: unknown, authorization?: AliasDeletionAuthorization): Promise<unknown> {
        this.lifecycle.signal.throwIfAborted();
        const data = parseObject(input);
        if (data.version !== 1) {
            badRequest('Unsupported request version');
        }
        switch (data.action) {
            case 'scanScope': {
                const ctx = this.context(this.lifecycle.signal);
                const instances = await ctx.objects('instance', 'system.adapter.');
                const sourceIds = new Set(this.builtIn.map(source => source.id));
                const ids = instances
                    .map(object => object._id.slice('system.adapter.'.length))
                    .filter(id => sourceIds.has(id.slice(0, id.lastIndexOf('.'))));
                if (sourceIds.has('alias')) {
                    ids.push('alias.0');
                }
                ids.push(...(this.storage.current.scanScope?.excludedInstances ?? []));
                const scripts = ids.some(id => id.startsWith('javascript.'))
                    ? await ctx.objects('object', 'script.js.')
                    : [];
                return {
                    scope: this.storage.current.scanScope ?? defaultScanScope(),
                    instances: [...new Set(ids)].sort(),
                    scripts: scripts
                        .filter(
                            script =>
                                script._id.startsWith('script.js.') &&
                                ['script', 'channel', 'folder'].includes(script.type),
                        )
                        .map(script => ({
                            id: script._id,
                            engine: script.type === 'script' ? script.common?.engine : undefined,
                            folder: script.type !== 'script',
                        })),
                };
            }
            case 'setScanScope': {
                if (!validScanScope(data.scope)) {
                    badRequest('Invalid scan scope');
                }
                const scope = data.scope;
                await this.storage.update(current => ({ ...current, scanScope: scope }));
                return scope;
            }
            case 'status':
                return this.status();
            case 'start':
                return this.start();
            case 'findings':
                return this.findings(data);
            case 'javascriptSourceLine':
                return this.javascriptSourceLine(data);
            case 'setAliasTarget':
                return this.setAliasTarget(data);
            case 'removeAlias':
                return badRequest('Alias deletion requires verified preparation and confirmation');
            case 'aliasDeletionCandidates':
                return this.aliasDeletionCandidates(data);
            case 'prepareAliasDeletion':
                return this.prepareAliasDeletion(data, authorization);
            case 'confirmAliasDeletion':
                return this.confirmAliasDeletion(data, authorization);
            case 'cancelAliasDeletion':
                return this.cancelAliasDeletion(data, authorization);
            case 'downloadAliasDeletionBackup':
                return this.downloadAliasDeletionBackup(data, authorization);
            case 'removeEnumMember':
                return this.removeEnumMemberFinding(data);
            case 'history':
                return this.storage.current.history;
            case 'targetUsage':
                return this.targetUsage(data);
            case 'targetUsagePage':
                return this.targetUsagePage(data);
            case 'targetUsageReferences':
                return this.targetUsageReferences(data);
            case 'searchReferences':
                return this.referenceSearchRequest(data);
            case 'referenceSuggestions':
                return this.referenceSuggestions(data);
            case 'compareScans':
                return this.compareScans(data);
            case 'ignore': {
                if (this.job || this.aliasDeletionPreparationInProgress || this.aliasDeletionInProgress) {
                    badRequest('A scan or alias deletion is running; retry after it completes');
                }
                const key = actionId(data.key);
                const ignored = data.ignored;
                if (typeof ignored !== 'boolean') {
                    badRequest('Expected an ignore flag');
                }
                await this.storage.update(current => {
                    if (this.job || this.aliasDeletionPreparationInProgress || this.aliasDeletionInProgress) {
                        badRequest('A scan or alias deletion is running; retry after it completes');
                    }
                    const next = new Set(current.ignored);
                    if (ignored) {
                        if (!current.report?.findings.some(f => f.key === key)) {
                            badRequest('Unknown finding');
                        }
                        next.add(key);
                    } else {
                        next.delete(key);
                    }
                    if (next.size > ignoreLimit) {
                        badRequest('Ignore rule limit reached');
                    }
                    return { ...current, ignored: [...next] };
                }, this.lifecycle.signal);
                await this.changed().catch(() => undefined);
                return { key, ignored };
            }
            default:
                return badRequest('Unknown action');
        }
    }

    private async setAliasTarget(data: Record<string, unknown>): Promise<object> {
        const key = actionId(data.key);
        const reportId = actionId(data.reportId);
        const targetId = data.targetId;
        if (
            typeof targetId !== 'string' ||
            targetId.length < 1 ||
            targetId.length > 400 ||
            targetId.trim() !== targetId ||
            Array.from(targetId).some(character => character.charCodeAt(0) < 32)
        ) {
            badRequest('Invalid alias target');
        }
        if (this.job) {
            badRequest('A scan is running');
        }
        if (
            this.aliasTargetUpdateInProgress ||
            this.enumMemberRemovalInProgress ||
            this.aliasDeletionPreparationInProgress ||
            this.aliasDeletionInProgress
        ) {
            badRequest('An object change is already in progress');
        }
        if (!this.updateAliasTarget) {
            badRequest('Alias repair is unavailable');
        }
        const report = this.storage.current.report;
        if (!report || report.id !== reportId) {
            badRequest('The report has changed');
        }
        const finding = report.findings.find(item => item.key === key);
        const aliasId = finding?.location.objectId;
        const path = finding?.location.path;
        const direction: AliasTargetDirection | undefined =
            path?.length === 3 && path[0] === 'common' && path[1] === 'alias' && path[2] === 'id'
                ? 'id'
                : path?.length === 4 && path[0] === 'common' && path[1] === 'alias' && path[2] === 'id'
                  ? path[3] === 'read' || path[3] === 'write'
                      ? path[3]
                      : undefined
                  : undefined;
        if (
            !finding ||
            finding.sourceId !== 'alias' ||
            finding.instanceId !== 'alias.0' ||
            (finding.kind !== 'alias-target' && finding.kind !== 'alias-target-unconfigured') ||
            (finding.outcome !== 'missing' && finding.outcome !== 'type-conflict' && finding.outcome !== 'invalid') ||
            finding.stale ||
            !aliasId?.startsWith('alias.0.') ||
            !direction
        ) {
            badRequest('This finding cannot be repaired as an alias target');
        }
        this.aliasTargetUpdateInProgress = true;
        try {
            const ctx = this.context(this.lifecycle.signal);
            const [aliasObject, targetObject] = await Promise.all([ctx.object(aliasId), ctx.object(targetId)]);
            const allowUnconfiguredDirectTarget =
                direction === 'id' && finding.kind === 'alias-target-unconfigured' && finding.targetId === '';
            if (
                !aliasObject ||
                aliasObject._id !== aliasId ||
                aliasObject.type !== 'state' ||
                !aliasTargetShapeMatches(aliasObject, direction, allowUnconfiguredDirectTarget) ||
                normalizedAliasTarget(aliasTargetValue(aliasObject, direction)) !== finding.targetId
            ) {
                badRequest('Alias changed since this scan');
            }
            const targetCommon = targetObject?.common as Record<string, unknown> | undefined;
            if (
                !targetObject ||
                targetObject._id !== targetId ||
                targetObject.type !== 'state' ||
                targetId.startsWith('alias.') ||
                isRecord(targetCommon?.alias)
            ) {
                badRequest('Choose an existing non-alias state');
            }
            await this.updateAliasTarget({ aliasId, direction, expectedTargetId: finding.targetId, targetId });
            while (true) {
                const job = this.activeJob();
                if (!job) {
                    break;
                }
                await job.done;
            }
        } finally {
            this.aliasTargetUpdateInProgress = false;
        }
        const scan = this.start();
        return { aliasId, direction, targetId, scanId: scan.scanId };
    }

    private requireAliasDeletionAuthorization(
        authorization: AliasDeletionAuthorization | undefined,
    ): AliasDeletionAuthorization {
        if (
            !this.aliasDeletionAccess ||
            !authorization ||
            typeof authorization.user !== 'string' ||
            !authorization.user.startsWith('system.user.') ||
            authorization.user.length <= 'system.user.'.length ||
            /[*?]/u.test(authorization.user) ||
            authorization.instanceId !== this.aliasDeletionAccess.instanceId
        ) {
            badRequest('Authorized Admin required');
        }
        return authorization;
    }

    private pruneAliasDeletionPreparations(now = Date.now()): void {
        for (const [id, preparation] of this.aliasDeletionPreparations) {
            if (preparation.expiresAt <= now) {
                this.aliasDeletionPreparations.delete(id);
            }
        }
    }

    private async getAuthorizedObject(id: string, user: string): Promise<ioBroker.Object | null> {
        const value = await this.aliasDeletionAccess!.getObject(id, user);
        if (value === null) {
            return null;
        }
        if (
            !isRecord(value) ||
            value._id !== id ||
            typeof value.type !== 'string' ||
            !isRecord(value.common) ||
            !isRecord(value.native)
        ) {
            throw new Error('Authorized object lookup returned an invalid object');
        }
        return value as unknown as ioBroker.Object;
    }

    private async collectAliasInboundReferences(aliasIds: readonly string[]): Promise<{
        summaries: Map<string, AliasInboundSummary>;
        fingerprints: Map<string, string>;
        coverage: 'partial';
        diagnostics: string[];
    }> {
        const summaries = new Map<string, AliasInboundSummary>();
        const seen = new Map<string, Set<string>>();
        for (const id of aliasIds) {
            summaries.set(id, { count: 0, references: [], truncated: false, uncertain: false });
            seen.set(id, new Set());
        }
        const diagnostics = new Set<string>(['reference-visibility-not-guaranteed']);
        let observed = 0;
        const add = (candidate: Candidate): void => {
            const summary = summaries.get(candidate.targetId);
            if (!summary) {
                return;
            }
            const key = JSON.stringify([
                candidate.sourceId,
                candidate.instanceId,
                candidate.kind,
                candidate.usage,
                candidate.location,
                candidate.inactive === true,
                candidate.uncertain === true,
                candidate.invalid === true,
            ]);
            const keys = seen.get(candidate.targetId)!;
            if (keys.has(key)) {
                return;
            }
            if (observed >= maxAliasInboundReferences) {
                summary.truncated = true;
                diagnostics.add('reference-limit');
                return;
            }
            observed++;
            keys.add(key);
            if (candidate.uncertain || candidate.invalid) {
                summary.uncertain = true;
                diagnostics.add('uncertain-reference');
                return;
            }
            summary.count++;
            if (summary.references.length < maxAliasInboundReferencesPerAlias) {
                summary.references.push({
                    sourceId: candidate.sourceId.slice(0, 128),
                    instanceId: candidate.instanceId.slice(0, 160),
                    kind: candidate.kind.slice(0, 80),
                    usage: candidate.usage,
                    location: candidate.location,
                    inactive: candidate.inactive === true,
                });
            } else {
                summary.truncated = true;
            }
        };
        const abort = new AbortController();
        const stop = (): void => abort.abort(new Error('Adapter stopping'));
        this.lifecycle.signal.addEventListener('abort', stop, { once: true });
        let clearTimer: (() => void) | undefined;
        try {
            const ctx = this.context(abort.signal);
            clearTimer = ctx.timeout(() => abort.abort(new Error('Alias reference check time limit')), scanTimeout);
            try {
                const collection = await abortable(abort.signal, () => ctx.allObjects());
                if (!collection.complete || collection.objects.length > maxAliasInboundObjectCount) {
                    diagnostics.add('object-scan-incomplete');
                }
                const objectResult = findObjectReferences(
                    collection.objects.slice(0, maxAliasInboundObjectCount),
                    aliasIds,
                    { maxObjects: maxAliasInboundObjectCount, maxCandidates: maxAliasInboundReferences },
                );
                objectResult.candidates.forEach(reference =>
                    add({
                        sourceId: reference.kind === 'enum' ? 'enum-reference' : 'object-configuration',
                        instanceId: '',
                        targetId: reference.targetId,
                        expected: ['state'],
                        usage: 'link',
                        kind: reference.kind === 'enum' ? 'enum-member' : 'object-reference',
                        location: { objectId: reference.objectId, path: reference.path },
                    }),
                );
                if (!objectResult.complete) {
                    diagnostics.add('object-scan-incomplete');
                }
            } catch (error) {
                if (abort.signal.aborted) {
                    throw error;
                }
                diagnostics.add('object-scan-incomplete');
            }

            let sourceList: Source[] = [];
            let report: Report | undefined;
            try {
                const discovered = await abortable(abort.signal, () => this.activeSources());
                if (discovered.length > maxTargetUsageSources) {
                    diagnostics.add('source-report-limit');
                }
                sourceList = discovered.slice(0, maxTargetUsageSources);
                report = await abortable(abort.signal, () =>
                    scan(ctx, sourceList, undefined, undefined, {
                        collectOnly: true,
                        targetUsage: true,
                        onCandidate: add,
                    }),
                );
            } catch (error) {
                if (abort.signal.aborted) {
                    throw error;
                }
                diagnostics.add('source-collection-incomplete');
            }
            if (
                !report ||
                report.sources.length > maxTargetUsageSources ||
                report.sources.some(source => source.coverage !== 'complete' && source.coverage !== 'not-installed')
            ) {
                diagnostics.add('source-coverage-incomplete');
            }
            return {
                summaries,
                fingerprints: new Map([...seen].map(([id, keys]) => [id, JSON.stringify([...keys].sort())])),
                coverage: 'partial',
                diagnostics: [...diagnostics].sort().slice(0, 16),
            };
        } finally {
            clearTimer?.();
            this.lifecycle.signal.removeEventListener('abort', stop);
        }
    }

    private aliasDeletionCandidates(data: Record<string, unknown>): object {
        if (this.job || this.aliasDeletionPreparationInProgress || this.aliasDeletionInProgress) {
            badRequest('A scan or object change is running');
        }
        const { report, ignored, findings } = this.filteredFindings(data);
        if (!report) {
            return { reportId: undefined, eligibleCount: 0, eligibleKeys: [], selectAllAcrossFilter: false };
        }
        const eligibleByAlias = new Map<string, AliasDeletionEvidence>();
        const ambiguousAliases = new Set<string>();
        for (const finding of findings) {
            if (ignored.has(finding.key)) {
                continue;
            }
            const evidence = aliasDeletionEvidence(finding);
            if (!evidence) {
                continue;
            }
            const existing = eligibleByAlias.get(evidence.aliasId);
            if (existing && !sameAliasDeletionEvidence(existing, evidence)) {
                ambiguousAliases.add(evidence.aliasId);
                eligibleByAlias.delete(evidence.aliasId);
            } else if (!existing && !ambiguousAliases.has(evidence.aliasId)) {
                eligibleByAlias.set(evidence.aliasId, evidence);
            }
        }
        const eligibleKeys = [...eligibleByAlias.values()].map(evidence => evidence.key);
        return {
            reportId: report.id,
            eligibleCount: eligibleKeys.length,
            eligibleKeys: eligibleKeys.slice(0, maxAliasDeletionSelection),
            selectAllAcrossFilter: eligibleKeys.length > 0 && eligibleKeys.length <= maxAliasDeletionSelection,
            selectionLimit: maxAliasDeletionSelection,
        };
    }

    private async prepareAliasDeletion(
        data: Record<string, unknown>,
        authorization: AliasDeletionAuthorization | undefined,
    ): Promise<object> {
        const { user, instanceId } = this.requireAliasDeletionAuthorization(authorization);
        if (!this.aliasDeletionAccess) {
            badRequest('Alias deletion is unavailable');
        }
        const reportId = actionId(data.reportId);
        if (
            !Array.isArray(data.keys) ||
            data.keys.length < 1 ||
            data.keys.length > maxAliasDeletionSelection ||
            !data.keys.every(key => typeof key === 'string' && /^[a-f0-9]{64}$/u.test(key)) ||
            new Set(data.keys).size !== data.keys.length
        ) {
            badRequest('Select between 1 and 25 unique current findings');
        }
        if (
            this.job ||
            this.usageCheck ||
            this.aliasDeletionPreparationInProgress ||
            this.aliasDeletionInProgress ||
            this.aliasTargetUpdateInProgress ||
            this.enumMemberRemovalInProgress
        ) {
            badRequest('A scan, usage check, or object change is running');
        }
        this.pruneAliasDeletionPreparations();
        if (this.aliasDeletionPreparations.size >= maxAliasDeletionPreparationTokens) {
            badRequest('Too many alias deletion preparations are active');
        }
        this.aliasDeletionPreparationInProgress = true;
        try {
            const report = this.storage.current.report;
            if (!report || report.id !== reportId) {
                badRequest('The report has changed');
            }
            const ignored = new Set(this.storage.current.ignored);
            const items: AliasDeletionPreparationItem[] = [];
            const itemsByAlias = new Map<string, AliasDeletionPreparationItem>();
            for (const key of data.keys) {
                const finding = report.findings.find(item => item.key === key);
                const evidence = aliasDeletionEvidence(finding);
                if (!finding || ignored.has(key) || !evidence) {
                    badRequest('The selection contains a finding that is not eligible for deletion');
                }
                const existing = itemsByAlias.get(evidence.aliasId);
                if (existing) {
                    if (!sameAliasDeletionEvidence(existing.finding, evidence)) {
                        badRequest('The selection contains conflicting evidence for the same alias');
                    }
                    continue;
                }
                const item = {
                    key,
                    aliasId: evidence.aliasId,
                    targetId: evidence.targetId,
                    finding: evidence,
                    fingerprint: '',
                };
                itemsByAlias.set(evidence.aliasId, item);
                items.push(item);
            }

            const backups: ioBroker.Object[] = [];
            for (const item of items) {
                let aliasObject: ioBroker.Object | null;
                let targetObject: ioBroker.Object | null = null;
                try {
                    aliasObject = await this.getAuthorizedObject(item.aliasId, user);
                    if (item.finding.outcome === 'missing') {
                        targetObject = await this.getAuthorizedObject(item.targetId, user);
                    }
                } catch {
                    badRequest('Alias and target objects could not be verified with the current user');
                }
                if (
                    !aliasObject ||
                    !aliasDeletionObjectMatches(aliasObject, item.finding) ||
                    (item.finding.outcome === 'missing' && targetObject)
                ) {
                    badRequest('An alias changed or no longer matches the current finding');
                }
                item.fingerprint = aliasObjectFingerprint(aliasObject);
                backups.push(aliasObject);
            }

            const inbound = await this.collectAliasInboundReferences(items.map(item => item.aliasId));
            let backup;
            try {
                backup = await this.storage.saveAliasDeletionBackup(backups);
                const verified = await this.storage.readAliasDeletionBackup(backup.backupId);
                if (verified.byteLength !== backup.byteLength || verified.fileName !== backup.fileName) {
                    throw new Error('Backup verification mismatch');
                }
            } catch {
                badRequest('A private, verified recovery backup could not be created; nothing was deleted');
            }

            const id = randomUUID();
            const expiresAt = Date.now() + aliasDeletionPreparationTtl;
            this.aliasDeletionPreparations.set(id, {
                id,
                reportId,
                user,
                instanceId,
                expiresAt,
                backupId: backup.backupId,
                backupFileName: backup.fileName,
                backupByteLength: backup.byteLength,
                items,
                inboundFingerprints: inbound.fingerprints,
                inboundDiagnostics: inbound.diagnostics,
            });
            const details = items.map(item => ({
                key: item.key,
                aliasId: item.aliasId,
                targetId: item.targetId,
                inbound: inbound.summaries.get(item.aliasId),
            }));
            return {
                preparationId: id,
                reportId,
                instanceId,
                reportCoverage: report.coverage,
                expiresAt,
                count: items.length,
                items: details,
                inboundCoverage: inbound.coverage,
                inboundDiagnostics: inbound.diagnostics,
                backup: {
                    ready: true,
                    backupId: backup.backupId,
                    fileName: backup.fileName,
                    byteLength: backup.byteLength,
                    format: 'ioBroker Admin Object Browser import map (object ID to full object definition)',
                    retention:
                        'Private instance-data backup retained until manually removed or the instance data is removed; maximum 32 files, no automatic cleanup.',
                    restore:
                        'Import this JSON through Admin > Objects > Import. This restores object definitions only, not state/history values, and can recreate the alias configuration that prompted deletion.',
                },
                confirmation:
                    'Review every ID and the incomplete reference-coverage warning. Enter the exact count and explicitly acknowledge possible dependent references before deletion.',
            };
        } finally {
            this.aliasDeletionPreparationInProgress = false;
        }
    }

    private async confirmAliasDeletion(
        data: Record<string, unknown>,
        authorization: AliasDeletionAuthorization | undefined,
    ): Promise<object> {
        const { user, instanceId } = this.requireAliasDeletionAuthorization(authorization);
        const id = actionId(data.preparationId);
        this.pruneAliasDeletionPreparations();
        const preparation = this.aliasDeletionPreparations.get(id);
        if (!preparation || preparation.user !== user || preparation.instanceId !== instanceId) {
            badRequest('Alias deletion preparation expired or is unavailable');
        }
        this.aliasDeletionPreparations.delete(id);
        const confirmedCount = data.confirmedCount;
        if (
            typeof confirmedCount !== 'number' ||
            !Number.isInteger(confirmedCount) ||
            confirmedCount !== preparation.items.length ||
            data.riskAcknowledged !== true
        ) {
            badRequest('Confirm the exact item count and acknowledge the reference risk');
        }
        if (
            this.job ||
            this.usageCheck ||
            this.aliasDeletionPreparationInProgress ||
            this.aliasDeletionInProgress ||
            this.aliasTargetUpdateInProgress ||
            this.enumMemberRemovalInProgress
        ) {
            badRequest('A scan, usage check, or object change is running; prepare the batch again');
        }
        this.aliasDeletionInProgress = true;
        let deleteAttempted = false;
        const outcomes: {
            aliasId: string;
            targetId: string;
            status: 'deleted' | 'skipped' | 'failed';
            reason?: string;
        }[] = preparation.items.map(item => ({ aliasId: item.aliasId, targetId: item.targetId, status: 'skipped' }));
        try {
            await this.storage.drained();
            const report = this.storage.current.report;
            if (!report || report.id !== preparation.reportId) {
                outcomes.forEach(outcome => {
                    outcome.reason = 'report-changed';
                    outcome.status = 'failed';
                });
                return {
                    reportId: preparation.reportId,
                    backupId: preparation.backupId,
                    outcomes,
                    followUpScan: undefined,
                };
            }
            const ignored = new Set(this.storage.current.ignored);
            const preflight: boolean[] = [];
            for (let index = 0; index < preparation.items.length; index++) {
                const item = preparation.items[index];
                const finding = report.findings.find(candidate => candidate.key === item.key);
                const evidence = aliasDeletionEvidence(finding);
                if (
                    !finding ||
                    ignored.has(item.key) ||
                    !evidence ||
                    !sameAliasDeletionEvidence(evidence, item.finding) ||
                    evidence.key !== item.key
                ) {
                    outcomes[index].reason = 'finding-changed';
                    continue;
                }
                let aliasObject: ioBroker.Object | null;
                let targetObject: ioBroker.Object | null = null;
                try {
                    aliasObject = await this.getAuthorizedObject(item.aliasId, user);
                    if (item.finding.outcome === 'missing') {
                        targetObject = await this.getAuthorizedObject(item.targetId, user);
                    }
                } catch {
                    outcomes.forEach(outcome => {
                        outcome.status = 'failed';
                        outcome.reason = 'object-authorization-or-lookup-failed';
                    });
                    return {
                        reportId: preparation.reportId,
                        backupId: preparation.backupId,
                        outcomes,
                        followUpScan: undefined,
                    };
                }
                if (!aliasObject) {
                    outcomes[index].reason = 'alias-missing';
                } else if (!aliasDeletionObjectMatches(aliasObject, item.finding)) {
                    outcomes[index].reason = 'alias-metadata-changed';
                } else if (aliasObjectFingerprint(aliasObject) !== item.fingerprint) {
                    outcomes[index].reason = 'alias-object-changed';
                } else if (item.finding.outcome === 'missing' && targetObject) {
                    outcomes[index].reason = 'target-present';
                } else {
                    outcomes[index].reason = undefined;
                    preflight[index] = true;
                }
            }

            let backupVerified = false;
            const deletedAliases = new Set<string>();
            for (let index = 0; index < preparation.items.length; index++) {
                if (!preflight[index]) {
                    continue;
                }
                const item = preparation.items[index];
                const currentReport = this.storage.current.report;
                const finding =
                    currentReport?.id === preparation.reportId
                        ? currentReport.findings.find(candidate => candidate.key === item.key)
                        : undefined;
                const evidence = aliasDeletionEvidence(finding);
                let aliasObject: ioBroker.Object | null;
                let targetObject: ioBroker.Object | null = null;
                try {
                    if (
                        !finding ||
                        new Set(this.storage.current.ignored).has(item.key) ||
                        !evidence ||
                        !sameAliasDeletionEvidence(evidence, item.finding) ||
                        evidence.key !== item.key
                    ) {
                        outcomes[index].reason = 'finding-changed';
                        continue;
                    }
                    aliasObject = await this.getAuthorizedObject(item.aliasId, user);
                    if (item.finding.outcome === 'missing') {
                        targetObject = await this.getAuthorizedObject(item.targetId, user);
                    }
                } catch {
                    outcomes[index].status = 'failed';
                    outcomes[index].reason = 'object-authorization-or-lookup-failed';
                    for (let rest = index + 1; rest < preparation.items.length; rest++) {
                        if (preflight[rest]) {
                            outcomes[rest].status = 'skipped';
                            outcomes[rest].reason = 'batch-stopped-after-validation-failure';
                        }
                    }
                    break;
                }
                if (!aliasObject) {
                    outcomes[index].reason = 'alias-missing';
                    continue;
                }
                if (
                    !aliasDeletionObjectMatches(aliasObject, item.finding) ||
                    aliasObjectFingerprint(aliasObject) !== item.fingerprint
                ) {
                    outcomes[index].reason = 'alias-object-changed';
                    continue;
                }
                if (item.finding.outcome === 'missing' && targetObject) {
                    outcomes[index].reason = 'target-present';
                    continue;
                }
                if (!backupVerified) {
                    try {
                        const backup = await this.storage.readAliasDeletionBackup(preparation.backupId);
                        const backupObjects = JSON.parse(backup.contents) as Record<string, ioBroker.Object>;
                        if (
                            backup.fileName !== preparation.backupFileName ||
                            backup.byteLength !== preparation.backupByteLength ||
                            Object.keys(backupObjects).length !== preparation.items.length ||
                            preparation.items.some(preparedItem => {
                                const backupObject = backupObjects[preparedItem.aliasId];
                                return (
                                    !backupObject || aliasObjectFingerprint(backupObject) !== preparedItem.fingerprint
                                );
                            })
                        ) {
                            throw new Error('Alias deletion backup changed after preparation');
                        }
                        backupVerified = true;
                    } catch {
                        outcomes.forEach(outcome => {
                            outcome.status = 'failed';
                            outcome.reason = 'backup-not-verified';
                        });
                        break;
                    }
                }
                let inbound;
                try {
                    inbound = await this.collectAliasInboundReferences(preparation.items.map(entry => entry.aliasId));
                } catch {
                    outcomes[index].status = 'failed';
                    outcomes[index].reason = 'inbound-reference-check-failed';
                    break;
                }
                const diagnosticsChanged =
                    inbound.diagnostics.includes('reference-limit') ||
                    preparation.inboundDiagnostics.includes('reference-limit') ||
                    JSON.stringify(inbound.diagnostics) !== JSON.stringify(preparation.inboundDiagnostics);
                const changed = preparation.items.map(
                    (entry, i) =>
                        i >= index &&
                        preflight[i] &&
                        (diagnosticsChanged ||
                            inbound.fingerprints.get(entry.aliasId) !==
                                withoutDeletedAliasReferences(
                                    preparation.inboundFingerprints.get(entry.aliasId),
                                    deletedAliases,
                                )),
                );
                if (changed.some(Boolean)) {
                    outcomes.forEach((outcome, i) => {
                        if (i >= index && preflight[i]) {
                            outcome.reason = changed[i]
                                ? 'inbound-references-changed'
                                : 'batch-stopped-after-reference-change';
                        }
                    });
                    break;
                }
                try {
                    aliasObject = await this.getAuthorizedObject(item.aliasId, user);
                    targetObject =
                        item.finding.outcome === 'missing' ? await this.getAuthorizedObject(item.targetId, user) : null;
                } catch {
                    outcomes[index].status = 'failed';
                    outcomes[index].reason = 'object-authorization-or-lookup-failed';
                    for (let rest = index + 1; rest < preparation.items.length; rest++) {
                        if (preflight[rest]) {
                            outcomes[rest].reason = 'batch-stopped-after-validation-failure';
                        }
                    }
                    break;
                }
                if (
                    !aliasObject ||
                    !aliasDeletionObjectMatches(aliasObject, item.finding) ||
                    aliasObjectFingerprint(aliasObject) !== item.fingerprint
                ) {
                    outcomes[index].reason = 'alias-object-changed';
                    continue;
                }
                if (item.finding.outcome === 'missing' && targetObject) {
                    outcomes[index].reason = 'target-present';
                    continue;
                }
                try {
                    deleteAttempted = true;
                    await this.aliasDeletionAccess!.deleteObject(item.aliasId, user);
                    deletedAliases.add(item.aliasId);
                    outcomes[index].status = 'deleted';
                    outcomes[index].reason = undefined;
                } catch {
                    outcomes[index].status = 'failed';
                    outcomes[index].reason = 'delete-failed';
                    for (let rest = index + 1; rest < preparation.items.length; rest++) {
                        if (preflight[rest]) {
                            outcomes[rest].status = 'skipped';
                            outcomes[rest].reason = 'batch-stopped-after-delete-failure';
                        }
                    }
                    break;
                }
            }
        } finally {
            this.aliasDeletionInProgress = false;
        }
        let followUpScan: { running: true; scanId: string; alreadyRunning: boolean } | undefined;
        if (deleteAttempted) {
            followUpScan = this.start();
        }
        return {
            reportId: preparation.reportId,
            backupId: preparation.backupId,
            outcomes,
            followUpScan,
        };
    }

    private cancelAliasDeletion(
        data: Record<string, unknown>,
        authorization: AliasDeletionAuthorization | undefined,
    ): object {
        const { user, instanceId } = this.requireAliasDeletionAuthorization(authorization);
        const id = actionId(data.preparationId);
        const preparation = this.aliasDeletionPreparations.get(id);
        if (!preparation || preparation.user !== user || preparation.instanceId !== instanceId) {
            badRequest('Alias deletion preparation expired or is unavailable');
        }
        this.aliasDeletionPreparations.delete(id);
        return { cancelled: true };
    }

    async downloadAliasDeletionBackup(
        data: Record<string, unknown>,
        authorization: AliasDeletionAuthorization | undefined,
    ): Promise<object> {
        this.requireAliasDeletionAuthorization(authorization);
        const backupId = actionId(data.backupId);
        try {
            return await this.storage.readAliasDeletionBackup(backupId);
        } catch {
            badRequest('Alias deletion backup is unavailable or invalid');
        }
    }

    private async removeEnumMemberFinding(data: Record<string, unknown>): Promise<object> {
        const key = actionId(data.key);
        const reportId = actionId(data.reportId);
        const targetId = data.targetId;
        if (
            typeof targetId !== 'string' ||
            targetId.length < 1 ||
            targetId.length > 2048 ||
            targetId.trim() !== targetId ||
            Array.from(targetId).some(character => character.charCodeAt(0) < 32)
        ) {
            badRequest('Invalid enum member target');
        }
        if (this.job) {
            badRequest('A scan is running');
        }
        if (
            this.aliasTargetUpdateInProgress ||
            this.enumMemberRemovalInProgress ||
            this.aliasDeletionPreparationInProgress ||
            this.aliasDeletionInProgress
        ) {
            badRequest('An object change is already in progress');
        }
        if (!this.removeEnumMember) {
            badRequest('Enum member removal is unavailable');
        }
        const report = this.storage.current.report;
        if (!report || report.id !== reportId) {
            badRequest('The report has changed');
        }
        const finding = report.findings.find(item => item.key === key);
        const enumId = finding?.location.objectId;
        const path = finding?.location.path;
        const index =
            path?.length === 3 &&
            path[0] === 'common' &&
            path[1] === 'members' &&
            typeof path[2] === 'number' &&
            Number.isSafeInteger(path[2]) &&
            path[2] >= 0
                ? path[2]
                : undefined;
        if (
            !finding ||
            finding.sourceId !== 'iot' ||
            !/^iot\.\d+$/u.test(finding.instanceId) ||
            finding.kind !== 'enum-member' ||
            finding.outcome !== 'missing' ||
            finding.stale ||
            finding.inactive ||
            finding.targetId !== targetId ||
            typeof enumId !== 'string' ||
            !safeEnumId.test(enumId) ||
            index === undefined
        ) {
            badRequest('This finding cannot remove an enum member');
        }
        this.enumMemberRemovalInProgress = true;
        try {
            await this.removeEnumMember({ enumId, index, targetId });
        } catch (error) {
            if (error instanceof EnumMemberChangedError) {
                badRequest(error.message);
            }
            throw error;
        } finally {
            this.enumMemberRemovalInProgress = false;
        }
        const scan = this.start();
        return { enumId, index, targetId, scanId: scan.scanId };
    }

    private async javascriptSourceLine(
        data: Record<string, unknown>,
    ): Promise<{ line: number; text: string; truncated: boolean }> {
        const key = actionId(data.key);
        const reportId = actionId(data.reportId);
        const report = this.storage.current.report;
        if (!report || report.id !== reportId) {
            badRequest('The report has changed');
        }
        const finding = report.findings.find(item => item.key === key);
        if (
            !finding ||
            finding.sourceId !== 'javascript' ||
            (finding.outcome !== 'missing' &&
                finding.outcome !== 'dynamic' &&
                !(finding.outcome === 'invalid' && finding.kind === 'javascript-target-unconfigured')) ||
            finding.stale
        ) {
            badRequest('Source line is unavailable');
        }
        const scriptId = finding.location.objectId;
        const line = finding.location.line;
        if (
            !scriptId?.startsWith('script.js.') ||
            !Number.isSafeInteger(line) ||
            line! < 1 ||
            line! > maxScriptLine ||
            !/^javascript\.\d+$/u.test(finding.instanceId)
        ) {
            badRequest('Source line is unavailable');
        }
        const object = await this.context(this.lifecycle.signal).object(scriptId);
        if (!object || object.type !== 'script' || object._id !== scriptId || object.native?.protected === true) {
            badRequest('Source line is unavailable');
        }
        const script = object;
        if (
            typeof script.common.source !== 'string' ||
            typeof script.ts !== 'number' ||
            !Number.isSafeInteger(script.ts) ||
            script.ts > report.startedAt ||
            Buffer.byteLength(script.common.source, 'utf8') > maxScriptSourceBytes
        ) {
            badRequest('Source line is unavailable');
        }
        const globalScript = scriptId === 'script.js.global' || scriptId.startsWith('script.js.global.');
        if (
            !globalScript &&
            script.common.engine !== finding.instanceId &&
            script.common.engine !== `system.adapter.${finding.instanceId}`
        ) {
            badRequest('Source line is unavailable');
        }
        const blockly = script.common.engineType === 'Blockly';
        if (blockly !== (finding.location.label === 'generated Blockly code')) {
            badRequest('Source line is unavailable');
        }
        const sourceLine = sourceLineAt(script.common.source, line!);
        if (sourceLine === undefined) {
            badRequest('Source line is unavailable');
        }
        return {
            line: line!,
            text: sourceLine.slice(0, maxScriptLineLength),
            truncated: sourceLine.length > maxScriptLineLength,
        };
    }

    private filteredFindings(data: Record<string, unknown>): {
        report?: Report;
        ignored: Set<string>;
        findings: Finding[];
    } {
        const query = text(data.query, 400)?.toLocaleLowerCase();
        const sourceId = text(data.sourceId, 128);
        const instanceId = text(data.instanceId, 128);
        const outcome = text(data.outcome, 32);
        const status = text(data.status, 16);
        if ((outcome && !outcomes.has(outcome)) || (status && !findingStatuses.has(status))) {
            badRequest('Unknown finding filter');
        }
        let selectedOutcomes = new Set<string>();
        if (data.outcomes !== undefined) {
            if (
                data.outcome !== undefined ||
                !Array.isArray(data.outcomes) ||
                data.outcomes.length > outcomes.size ||
                !data.outcomes.every(value => typeof value === 'string' && outcomes.has(value))
            ) {
                badRequest('Invalid outcome filter');
            }
            selectedOutcomes = new Set(data.outcomes);
        } else if (outcome) {
            selectedOutcomes.add(outcome);
        }
        const { report, ignored: rules } = this.storage.current;
        if (data.reportId !== undefined && data.reportId !== report?.id) {
            badRequest('The report has changed');
        }
        const ignored = new Set(rules);
        const findings = (report?.findings ?? [])
            .filter(f => {
                const fStatus = ignored.has(f.key) ? 'ignored' : f.stale ? 'stale' : f.inactive ? 'inactive' : 'active';
                return (
                    (!sourceId || sourceId === f.sourceId) &&
                    (!instanceId || instanceId === f.instanceId) &&
                    (!selectedOutcomes.size || selectedOutcomes.has(f.outcome)) &&
                    (!status || status === fStatus) &&
                    (!query ||
                        f.targetId.toLocaleLowerCase().includes(query) ||
                        JSON.stringify(f.location).toLocaleLowerCase().includes(query))
                );
            })
            .sort(compareFindings);
        return { report, ignored, findings };
    }

    private findings(data: Record<string, unknown>): object {
        const offset = integer(data.offset, 0, 0, 200_000);
        const limit = integer(data.limit, 50, 1, 100);
        const { report, ignored, findings } = this.filteredFindings(data);
        return {
            reportId: report?.id,
            total: findings.length,
            items: findings.slice(offset, offset + limit).map(f => ({ ...f, ignored: ignored.has(f.key) })),
        };
    }
}
