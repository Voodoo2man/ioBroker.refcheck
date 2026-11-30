export function targetUsageFamilyDiagnostic(code: string, translatedStateListLimit: string): string {
    return code === 'state-list-limit' ? translatedStateListLimit : code;
}

export function targetUsageSourceDiagnostic(code: string, translatedDynamicTargetUsage: string): string {
    return code === 'dynamic-target-usage' ? translatedDynamicTargetUsage : code;
}
