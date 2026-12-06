export interface CoverageDiagnostic {
    code: string;
    location?: {
        objectId?: string;
        path?: readonly (string | number)[];
        line?: number;
        column?: number;
        label?: string;
    };
}

export type IntegrationCoverage = 'complete' | 'partial' | 'not-installed' | 'skipped' | 'error';

export interface IntegrationSourceStatus {
    coverage: IntegrationCoverage;
    diagnostics?: readonly Pick<CoverageDiagnostic, 'code'>[];
}

export type IntegrationStatus = 'succeeded' | 'failed' | 'skipped';

export function integrationStatus(source: IntegrationSourceStatus): IntegrationStatus {
    if (source.coverage === 'complete') {
        return 'succeeded';
    }
    if (source.coverage === 'not-installed') {
        return 'skipped';
    }
    const diagnostics = source.diagnostics ?? [];
    const intentionallyExcluded =
        diagnostics.length > 0 &&
        ((source.coverage === 'skipped' && diagnostics.every(diagnostic => diagnostic.code === 'instance-excluded')) ||
            (source.coverage === 'partial' && diagnostics.every(diagnostic => diagnostic.code === 'scripts-excluded')));
    return intentionallyExcluded ? 'skipped' : 'failed';
}

export function integrationStatusCounts(sources: readonly IntegrationSourceStatus[]): {
    succeeded: number;
    failed: number;
} {
    return sources.reduce(
        (counts, source) => {
            if (source.coverage === 'not-installed') {
                return counts;
            }
            const status = integrationStatus(source);
            if (status === 'succeeded') {
                counts.succeeded++;
            } else if (status === 'failed') {
                counts.failed++;
            }
            return counts;
        },
        { succeeded: 0, failed: 0 },
    );
}

export function integrationStatusPillCounts(counts: { succeeded: number; failed: number }): {
    succeeded: number;
    failed?: number;
} {
    return {
        succeeded: counts.succeeded,
        ...(counts.failed > 0 ? { failed: counts.failed } : {}),
    };
}

function formatPath(path?: readonly (string | number)[]): string | undefined {
    if (!path?.length) {
        return undefined;
    }
    let result = '';
    for (const segment of path) {
        if (typeof segment === 'number' && Number.isSafeInteger(segment) && segment >= 0) {
            result += `[${segment}]`;
        } else if (typeof segment === 'string' && /^[A-Za-z_$][A-Za-z0-9_$-]*$/.test(segment)) {
            result += `${result ? '.' : ''}${segment}`;
        } else {
            return undefined;
        }
    }
    return result || undefined;
}

export function formatCoverageDiagnostic(instanceId: string, diagnostic: CoverageDiagnostic): string {
    const location = diagnostic.location;
    const objectId = typeof location?.objectId === 'string' ? location.objectId.trim() : '';
    const label = typeof location?.label === 'string' ? location.label.trim() : '';
    const path = formatPath(location?.path);
    const lineValue = location?.line;
    const columnValue = location?.column;
    const line =
        typeof lineValue === 'number' && Number.isSafeInteger(lineValue) && lineValue > 0 ? lineValue : undefined;
    const column =
        typeof columnValue === 'number' && Number.isSafeInteger(columnValue) && columnValue > 0
            ? columnValue
            : undefined;
    const position = line === undefined ? '' : `line ${line}${column === undefined ? '' : `:${column}`}`;
    const context = [label, path, position].filter(Boolean).join(' · ');
    const owner = objectId && objectId !== instanceId ? `${instanceId} · ${objectId}` : instanceId;
    return `${owner}: ${diagnostic.code}${context ? ` — ${context}` : ''}`;
}
