import { createHash } from 'node:crypto';
import type {
    Candidate,
    Coverage,
    Diagnostic,
    Finding,
    FindingKind,
    Report,
    ScanContext,
    Source,
    SourceReport,
} from './model';

const BATCH_SIZE = 32;
const MAX_CANDIDATES_PER_SOURCE = 80_000;
const MAX_CANDIDATES_TOTAL = 200_000;
const MAX_LOOKUPS_TOTAL = 50_000;
const MAX_FINDINGS = 50_000;

export interface ScanOptions {
    collectOnly?: boolean;
    targetUsage?: boolean;
    targetUsageIds?: readonly string[];
    referenceSearch?: boolean;
    referenceSearchTargetId?: string;
    onCandidate?: (candidate: Candidate) => void;
}

function stableKey(candidate: Candidate): string {
    const material = JSON.stringify([
        candidate.sourceId,
        candidate.instanceId,
        candidate.targetId,
        candidate.expected,
        candidate.usage,
        candidate.kind,
        candidate.location,
    ]);
    return createHash('sha256').update(material).digest('hex');
}

function coverageFor(reports: readonly SourceReport[]): Coverage {
    if (reports.length === 0) {
        return 'skipped';
    }
    const hasUsableSource = reports.some(entry => entry.coverage === 'complete' || entry.coverage === 'partial');
    const hasError = reports.some(entry => entry.coverage === 'error');
    if (hasError && !hasUsableSource) {
        return 'error';
    }
    if (hasError || reports.some(entry => entry.coverage === 'partial')) {
        return 'partial';
    }
    if (reports.length > 0 && reports.every(entry => entry.coverage === 'not-installed')) {
        return 'not-installed';
    }
    if (reports.length > 0 && reports.every(entry => entry.coverage === 'skipped')) {
        return 'skipped';
    }
    if (reports.some(entry => entry.coverage === 'not-installed' || entry.coverage === 'skipped')) {
        return 'partial';
    }
    return 'complete';
}

function normalizeExpected(
    expected: readonly Candidate['expected'][number][],
): readonly Candidate['expected'][number][] {
    return [...new Set(expected)].sort();
}

function finding(candidate: Candidate, outcome: FindingKind, stale = false, actualType?: string): Finding {
    return {
        ...candidate,
        expected: normalizeExpected(candidate.expected),
        key: stableKey(candidate),
        outcome,
        ...(actualType ? { actualType } : {}),
        ...(stale ? { stale: true } : {}),
    };
}

/**
 * Resolve extracted references and carry forward findings from sources that could not be fully checked.
 *
 * @param ctx Provides the scan-scoped ioBroker object and file APIs.
 * @param sources The enabled reference sources for this run.
 * @param previous A completed report used to preserve findings under incomplete coverage.
 * @param onProgress Called when each source begins.
 * @param options Enables candidate collection without the normal object-existence lookups.
 */
export async function scan(
    ctx: ScanContext,
    sources: readonly Source[],
    previous?: Report,
    onProgress?: (sourceId: string) => void,
    options: ScanOptions = {},
): Promise<Report> {
    const startedAt = Date.now();
    const id = createHash('sha256').update(`${startedAt}:${Math.random()}`).digest('hex').slice(0, 24);
    const sourceReports: SourceReport[] = [];
    const findings = new Map<string, Finding>();
    const resolved = new Set<string>();
    const selected = new Set(sources.map(source => source.id));
    const completeness = new Map<string, Coverage>();
    const candidateCounts = new Map<string, number>();
    let totalCandidates = 0;
    let lookupCount = 0;
    const scopeKey = (sourceId: string, instanceId: string): string => `${sourceId}\u0000${instanceId}`;
    const objectCache = new Map<string, Promise<ioBroker.Object | null>>();
    const lookup = (targetId: string): Promise<ioBroker.Object | null> | undefined => {
        let pending = objectCache.get(targetId);
        if (!pending) {
            if (lookupCount >= MAX_LOOKUPS_TOTAL) {
                return undefined;
            }
            lookupCount++;
            pending = ctx.object(targetId);
            objectCache.set(targetId, pending);
        }
        return pending;
    };

    const addDiagnostic = (report: SourceReport, code: string): void => {
        if (!report.diagnostics.some(diagnostic => diagnostic.code === code)) {
            report.diagnostics.push({ code });
        }
    };
    const recordFinding = (
        candidate: Candidate,
        outcome: FindingKind,
        report?: SourceReport,
        stale = false,
        actualType?: string,
    ): void => {
        const key = stableKey(candidate);
        if (!findings.has(key) && findings.size >= MAX_FINDINGS) {
            if (report) {
                report.coverage = 'partial';
                completeness.set(scopeKey(report.sourceId, report.instanceId), 'partial');
                addDiagnostic(report, 'finding-limit');
            }
            return;
        }
        findings.set(key, finding(candidate, outcome, stale, actualType));
    };

    for (const source of sources) {
        if (ctx.signal.aborted) {
            sourceReports.push({
                sourceId: source.id,
                instanceId: '',
                coverage: 'skipped',
                checked: 0,
                diagnostics: [{ code: 'scan-aborted' }],
            });
            completeness.set(scopeKey(source.id, ''), 'skipped');
            continue;
        }
        onProgress?.(source.id);
        let produced = false;
        try {
            for await (const extraction of source.collect(ctx, {
                targetUsage: options.targetUsage ?? options.collectOnly === true,
                targetUsageIds: options.targetUsageIds,
                referenceSearch: options.referenceSearch === true,
                ...(options.referenceSearchTargetId
                    ? { referenceSearchTargetId: options.referenceSearchTargetId }
                    : {}),
            })) {
                produced = true;
                if (ctx.signal.aborted) {
                    sourceReports.push({
                        sourceId: source.id,
                        instanceId: '',
                        coverage: 'skipped',
                        checked: 0,
                        diagnostics: [{ code: 'scan-aborted' }],
                    });
                    completeness.set(scopeKey(source.id, ''), 'skipped');
                    break;
                }
                const usageUncertain = options.collectOnly && extraction.usageUncertain;
                const report: SourceReport = {
                    sourceId: source.id,
                    instanceId: extraction.instanceId,
                    coverage: usageUncertain ? 'partial' : extraction.coverage,
                    checked: 0,
                    diagnostics: [...extraction.diagnostics].map(({ code, location }) => {
                        const publicLocation = publicDiagnosticLocation(source.id, code, location);
                        return {
                            code: sanitizeCode(code),
                            ...(publicLocation ? { location: publicLocation } : {}),
                        };
                    }),
                };
                if (usageUncertain) {
                    report.diagnostics.push({ code: 'dynamic-target-usage' });
                }
                sourceReports.push(report);
                completeness.set(scopeKey(source.id, extraction.instanceId), report.coverage);

                const sourceCount = candidateCounts.get(source.id) ?? 0;
                const allowedCount = Math.max(
                    0,
                    Math.min(MAX_CANDIDATES_PER_SOURCE - sourceCount, MAX_CANDIDATES_TOTAL - totalCandidates),
                );
                const candidates = extraction.candidates.slice(0, allowedCount);
                candidateCounts.set(source.id, sourceCount + candidates.length);
                totalCandidates += candidates.length;
                if (candidates.length < extraction.candidates.length) {
                    report.coverage = 'partial';
                    completeness.set(scopeKey(source.id, extraction.instanceId), 'partial');
                    addDiagnostic(report, 'candidate-limit');
                }

                const actionable: Candidate[] = [];
                for (const candidate of candidates) {
                    const normalized = { ...candidate, expected: normalizeExpected(candidate.expected) };
                    if (
                        options.collectOnly &&
                        !normalized.targetId &&
                        (normalized.uncertain || normalized.kind.toLowerCase().includes('dynamic'))
                    ) {
                        report.coverage = 'partial';
                        completeness.set(scopeKey(source.id, extraction.instanceId), 'partial');
                        addDiagnostic(report, 'dynamic-target-usage');
                    }
                    options.onCandidate?.(normalized);
                    if (options.collectOnly) {
                        continue;
                    }
                    if (candidate.invalid) {
                        recordFinding(normalized, 'invalid', report);
                    } else if (
                        !candidate.targetId &&
                        (candidate.kind === 'dynamic' || candidate.kind.toLowerCase().includes('dynamic'))
                    ) {
                        recordFinding(normalized, 'dynamic', report);
                    } else if (!candidate.targetId) {
                        recordFinding(normalized, 'unresolved', report);
                    } else {
                        actionable.push(normalized);
                    }
                }

                for (let offset = 0; offset < actionable.length; offset += BATCH_SIZE) {
                    const batch = actionable.slice(offset, offset + BATCH_SIZE);
                    const results = await Promise.all(
                        batch.map(async candidate => {
                            try {
                                const pending = lookup(candidate.targetId);
                                if (!pending) {
                                    return { candidate, limit: true as const };
                                }
                                return { candidate, object: await pending };
                            } catch {
                                return { candidate, error: true as const };
                            }
                        }),
                    );
                    for (const result of results) {
                        if ('limit' in result) {
                            report.coverage = 'partial';
                            completeness.set(scopeKey(source.id, extraction.instanceId), 'partial');
                            addDiagnostic(report, 'lookup-limit');
                            continue;
                        }
                        report.checked++;
                        if ('error' in result) {
                            report.coverage = 'partial';
                            completeness.set(scopeKey(source.id, extraction.instanceId), 'partial');
                            addDiagnostic(report, 'object-lookup-error');
                            continue;
                        }
                        if (!result.object) {
                            recordFinding(
                                result.candidate,
                                result.candidate.uncertain ? 'unresolved' : 'missing',
                                report,
                            );
                            continue;
                        }
                        const expected = result.candidate.expected;
                        if (
                            !expected.includes('object') &&
                            !expected.includes(result.object.type as Candidate['expected'][number])
                        ) {
                            recordFinding(
                                result.candidate,
                                result.candidate.uncertain ? 'unresolved' : 'type-conflict',
                                report,
                                false,
                                result.candidate.uncertain ? undefined : result.object.type,
                            );
                        } else {
                            resolved.add(stableKey(result.candidate));
                        }
                    }
                }
            }
        } catch {
            const report: SourceReport = {
                sourceId: source.id,
                instanceId: '',
                coverage: 'error',
                checked: 0,
                diagnostics: [{ code: 'source-error' }],
            };
            sourceReports.push(report);
            completeness.set(scopeKey(source.id, ''), 'error');
            produced = true;
        }
        if (!produced) {
            sourceReports.push({
                sourceId: source.id,
                instanceId: '',
                coverage: 'not-installed',
                checked: 0,
                diagnostics: [],
            });
            completeness.set(scopeKey(source.id, ''), 'not-installed');
        }
    }

    if (previous) {
        for (const old of previous.findings) {
            if (old.sourceId === 'javascript' && old.outcome === 'dynamic') {
                continue;
            }
            const sourceCoverage = completeness.get(scopeKey(old.sourceId, ''));
            const instanceCoverage = completeness.get(scopeKey(old.sourceId, old.instanceId));
            if (
                selected.has(old.sourceId) &&
                ((sourceCoverage !== undefined && sourceCoverage !== 'complete') ||
                    (instanceCoverage !== undefined && instanceCoverage !== 'complete')) &&
                !findings.has(old.key) &&
                !resolved.has(old.key)
            ) {
                const report =
                    sourceReports.find(item => item.sourceId === old.sourceId && item.instanceId === old.instanceId) ??
                    sourceReports.find(item => item.sourceId === old.sourceId && item.instanceId === '');
                recordFinding(old, old.outcome, report, true);
            }
        }
    }

    const sortedFindings = [...findings.values()].sort((a, b) => a.key.localeCompare(b.key));
    return {
        id,
        startedAt,
        finishedAt: Date.now(),
        coverage: coverageFor(sourceReports),
        sources: sourceReports,
        findings: sortedFindings,
    };
}

function publicDiagnosticLocation(
    sourceId: string,
    code: string,
    location: Diagnostic['location'],
): Diagnostic['location'] | undefined {
    if (!location) {
        return undefined;
    }
    if (sourceId === 'yahka') {
        return {
            ...(location.path ? { path: location.path } : {}),
            ...(location.label ? { label: location.label } : {}),
        };
    }
    if (sourceId === 'javascript' && (code === 'script-byte-limit' || code === 'script-parse-error')) {
        const objectId =
            typeof location.objectId === 'string' &&
            location.objectId.startsWith('script.js.') &&
            location.objectId.length <= 512 &&
            !containsControlCharacters(location.objectId)
                ? location.objectId
                : undefined;
        const line = Number.isSafeInteger(location.line) && (location.line ?? 0) > 0 ? location.line : undefined;
        const column =
            Number.isSafeInteger(location.column) && (location.column ?? 0) > 0 ? location.column : undefined;
        const label = sanitizeDiagnosticLabel(location.label);
        return {
            ...(objectId ? { objectId } : {}),
            ...(line ? { line } : {}),
            ...(column ? { column } : {}),
            ...(label ? { label } : {}),
        };
    }
    if (sourceId === 'echarts' && code === 'invalid-chart-line') {
        const objectId =
            typeof location.objectId === 'string' &&
            location.objectId.startsWith('echarts.') &&
            location.objectId.length <= 512 &&
            !containsControlCharacters(location.objectId)
                ? location.objectId
                : undefined;
        const path = sanitizeDiagnosticPath(location.path);
        const label = sanitizeDiagnosticLabel(location.label);
        return {
            ...(objectId ? { objectId } : {}),
            ...(path ? { path } : {}),
            ...(label ? { label } : {}),
        };
    }
    return undefined;
}

function containsControlCharacters(value: string): boolean {
    for (const character of value) {
        const code = character.charCodeAt(0);
        if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) {
            return true;
        }
    }
    return false;
}

function sanitizeDiagnosticLabel(value: string | undefined): string | undefined {
    if (typeof value !== 'string') {
        return undefined;
    }
    const clean = [...value]
        .map(character => {
            const code = character.charCodeAt(0);
            return code <= 0x1f || (code >= 0x7f && code <= 0x9f) ? ' ' : character;
        })
        .join('');
    const label = clean.replace(/\s+/gu, ' ').trim().slice(0, 200);
    return label || undefined;
}

function sanitizeDiagnosticPath(
    path: readonly (string | number)[] | undefined,
): readonly (string | number)[] | undefined {
    if (!Array.isArray(path) || path.length > 32) {
        return undefined;
    }
    return path.every(
        segment =>
            (typeof segment === 'number' && Number.isSafeInteger(segment) && segment >= 0) ||
            (typeof segment === 'string' && /^[A-Za-z_$][A-Za-z0-9_$-]*$/u.test(segment)),
    )
        ? [...path]
        : undefined;
}

function sanitizeCode(code: string): string {
    return /^[a-z0-9][a-z0-9-]{0,63}$/i.test(code) ? code : 'source-diagnostic';
}
