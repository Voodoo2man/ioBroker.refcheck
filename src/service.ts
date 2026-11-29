import { randomUUID } from 'node:crypto';
import type { Finding, Report, ScanContext, Source } from './model';
import { profileSource, validateProfile } from './profiles';
import { scan } from './scan';
import { historyLimit, ignoreLimit, profileLimit, type HistoryItem, type Snapshot, type Storage } from './storage';

const scanTimeout = 120_000;
const maxScriptSourceBytes = 8 * 1024 * 1024;
const maxScriptLine = 100_000;
const maxScriptLineLength = 2000;
const outcomes = new Set(['missing', 'type-conflict', 'dynamic', 'unresolved', 'invalid']);
const findingStatuses = new Set(['active', 'inactive', 'stale', 'ignored']);
type AliasTargetDirection = 'id' | 'read' | 'write';
type AliasTargetUpdate = {
    aliasId: string;
    direction: AliasTargetDirection;
    expectedTargetId: string;
    targetId: string;
};
type AliasTargetUpdater = (update: AliasTargetUpdate) => Promise<void>;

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
        return alias == null || (isRecord(alias) && (alias.id == null || alias.id === ''));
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

function cleanProfile(input: unknown): ReturnType<typeof validateProfile> {
    try {
        return validateProfile(input);
    } catch (error) {
        return badRequest(error instanceof Error ? error.message.slice(0, 300) : 'Invalid profile');
    }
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
        if (ignored.has(f.key) || f.inactive) {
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

function discoveryFailureSource(): Source {
    return {
        id: 'adapter-profile-discovery',
        async *collect() {
            yield await Promise.resolve({
                instanceId: '',
                coverage: 'error',
                candidates: [],
                diagnostics: [{ code: 'adapter-profile-discovery-failed' }],
            });
        },
    };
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
        sources: sources.map(({ diagnostics: _diagnostics, ...source }) => source),
        count: issues.length,
        ...changes,
    };
}

export class ScanService {
    private job?: Job;
    private closing = false;
    private lastError?: string;
    private readonly lifecycle = new AbortController();

    private automaticProfileIds: string[] = [];

    constructor(
        private readonly storage: Storage,
        private readonly builtIn: readonly Source[],
        private readonly context: (signal: AbortSignal) => ScanContext,
        private readonly changed: () => Promise<void>,
        private readonly discoverProfiles: () => Promise<Source[]> = () => Promise.resolve([]),
        private readonly updateAliasTarget?: AliasTargetUpdater,
    ) {}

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

    private async loadDiscoveredProfiles(): Promise<Source[]> {
        try {
            const sources = await this.discoverProfiles();
            this.automaticProfileIds = sources
                .filter(source => source.id.startsWith('profile:'))
                .map(source => source.id.slice('profile:'.length));
            return sources;
        } catch {
            this.automaticProfileIds = [];
            return [discoveryFailureSource()];
        }
    }

    private activeJob(): Job | undefined {
        return this.job;
    }

    private async profileList(): Promise<object> {
        await this.loadDiscoveredProfiles();
        const custom = this.storage.current.custom;
        const customIds = new Set(custom.map(entry => entry.profile.id));
        return {
            builtIn: this.builtIn.map(source => source.id),
            automatic: this.automaticProfileIds.filter(id => !customIds.has(id)),
            custom,
        };
    }

    start(): { running: true; scanId: string; alreadyRunning: boolean } {
        if (this.closing) {
            throw new Error('Adapter stopping');
        }
        if (this.job) {
            return { running: true, scanId: this.job.scanId, alreadyRunning: true };
        }
        const scanId = randomUUID();
        const job: Job = { scanId, startedAt: Date.now(), abort: new AbortController(), done: Promise.resolve() };
        this.job = job;
        this.lastError = undefined;
        job.done = this.run(job);
        return { running: true, scanId, alreadyRunning: false };
    }

    private async run(job: Job): Promise<void> {
        const { signal } = job.abort;
        const timer = setTimeout(() => job.abort.abort(new Error('Scan time limit')), scanTimeout);
        try {
            await abortable(signal, this.changed);
            const { report: previous, custom } = this.storage.current;
            const discovered = await this.loadDiscoveredProfiles();
            const customIds = new Set(custom.map(entry => entry.profile.id));
            const automatic = discovered.filter(source => {
                if (!source.id.startsWith('profile:')) {
                    return true;
                }
                return !customIds.has(source.id.slice('profile:'.length));
            });
            const sources = [
                ...this.builtIn,
                ...automatic,
                ...custom.filter(p => p.enabled).map(p => profileSource(p.profile)),
            ];
            const result = await abortable(signal, () =>
                scan(this.context(signal), sources, previous, sourceId => {
                    job.sourceId = sourceId;
                }),
            );
            signal.throwIfAborted();
            if (result.coverage === 'error') {
                this.lastError = 'source-failure';
                return;
            }
            const report = { ...result, id: job.scanId, startedAt: job.startedAt };
            await this.storage.update(
                current => ({
                    ...current,
                    report,
                    history: [summarize(report, previous), ...current.history].slice(0, historyLimit),
                }),
                job.abort.signal,
            );
        } catch {
            if (!this.closing) {
                this.lastError = job.abort.signal.aborted ? 'scan-timeout' : 'scan-failed';
            }
        } finally {
            clearTimeout(timer);
            this.job = undefined;
            if (!this.closing) {
                await this.changed().catch(() => undefined);
            }
        }
    }

    async stop(): Promise<void> {
        this.closing = true;
        this.lifecycle.abort();
        const job = this.job;
        job?.abort.abort();
        await job?.done;
        await this.storage.drained();
    }

    async request(input: unknown): Promise<unknown> {
        this.lifecycle.signal.throwIfAborted();
        const data = parseObject(input);
        if (data.version !== 1) {
            badRequest('Unsupported request version');
        }
        switch (data.action) {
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
            case 'history':
                return this.storage.current.history;
            case 'profiles':
                return this.profileList();
            case 'importProfile': {
                const profile = cleanProfile(data.profile);
                await this.loadDiscoveredProfiles();
                if (this.builtIn.some(s => s.id === profile.id)) {
                    badRequest('Built-in profile ID is reserved');
                }
                if (this.automaticProfileIds.includes(profile.id)) {
                    badRequest('This profile is already provided by its adapter');
                }
                await this.storage.update(current => {
                    if (current.custom.some(p => p.profile.id === profile.id)) {
                        badRequest('A profile with this ID already exists');
                    }
                    if (current.custom.length >= profileLimit) {
                        badRequest('Profile limit reached');
                    }
                    return { ...current, custom: [...current.custom, { profile, enabled: false }] };
                }, this.lifecycle.signal);
                return { id: profile.id };
            }
            case 'setProfile':
            case 'removeProfile': {
                const id = actionId(data.id);
                const enabled = data.enabled;
                const remove = data.action === 'removeProfile';
                if (!remove && typeof enabled !== 'boolean') {
                    badRequest('Expected a profile enabled flag');
                }
                await this.storage.update(current => {
                    if (!current.custom.some(p => p.profile.id === id)) {
                        badRequest('Unknown custom profile');
                    }
                    const custom = current.custom.flatMap(entry =>
                        entry.profile.id !== id ? [entry] : remove ? [] : [{ ...entry, enabled: enabled === true }],
                    );
                    return { ...current, custom };
                }, this.lifecycle.signal);
                return { id };
            }
            case 'ignore': {
                const key = actionId(data.key);
                const ignored = data.ignored;
                if (typeof ignored !== 'boolean') {
                    badRequest('Expected an ignore flag');
                }
                await this.storage.update(current => {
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
        const scan = this.start();
        return { aliasId, direction, targetId, scanId: scan.scanId };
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

    private findings(data: Record<string, unknown>): object {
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
        const offset = integer(data.offset, 0, 0, 200_000);
        const limit = integer(data.limit, 50, 1, 100);
        const { report, ignored: rules } = this.storage.current;
        if (data.reportId !== undefined && data.reportId !== report?.id) {
            badRequest('The report has changed');
        }
        const ignored = new Set(rules);
        const filtered = (report?.findings ?? [])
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
        return {
            reportId: report?.id,
            total: filtered.length,
            items: filtered.slice(offset, offset + limit).map(f => ({ ...f, ignored: ignored.has(f.key) })),
        };
    }
}
