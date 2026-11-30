export interface CoverageDiagnostic {
    code: string;
    location?: {
        path?: readonly (string | number)[];
        label?: string;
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
    const label = typeof diagnostic.location?.label === 'string' ? diagnostic.location.label.trim() : '';
    const path = formatPath(diagnostic.location?.path);
    const context = [label, path].filter(Boolean).join(' · ');
    return `${instanceId}: ${diagnostic.code}${context ? ` — ${context}` : ''}`;
}
