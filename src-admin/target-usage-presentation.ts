import type { TargetUsageStatus } from '../src/target-usage';

export function targetUsageFamilyDiagnostic(
    code: string,
    translatedStateListLimit: string,
    translatedObjectScanIncomplete = 'object-scan-incomplete',
): string {
    if (code === 'state-list-limit') {
        return translatedStateListLimit;
    }
    return code === 'object-scan-incomplete' ? translatedObjectScanIncomplete : code;
}

export function targetUsageSourceDiagnostic(
    code: string,
    translatedDynamicTargetUsage: string,
    translatedObjectScanIncomplete = 'object-scan-incomplete',
    translatedUnsupportedTarget = 'unsupported-target-id',
): string {
    if (code === 'unsupported-target-id') {
        return translatedUnsupportedTarget;
    }
    if (code === 'dynamic-target-usage') {
        return translatedDynamicTargetUsage;
    }
    return code === 'object-scan-incomplete' ? translatedObjectScanIncomplete : code;
}

export type TargetUsageFilter = 'review' | TargetUsageStatus;

export function targetUsageFilterMatches(status: TargetUsageStatus, filter: TargetUsageFilter): boolean {
    return filter === 'review' ? status !== 'used' : status === filter;
}
