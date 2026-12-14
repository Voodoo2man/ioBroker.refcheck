/** Only known codes are persisted; source-provided text and locations may contain secrets. */
const groups: Record<string, readonly string[]> = {
    instanceExcluded: ['instance-excluded'],
    scriptsExcluded: ['scripts-excluded'],
    auraProtected: ['aura-pin-vault-not-scanned'],
    scriptParse: ['script-parse-error'],
    scriptSize: ['script-byte-limit'],
    scriptCount: ['script-list-limit'],
    protectedScript: ['protected-script'],
    listFailed: [
        'instance-list-failed',
        'script-list-failed',
        'iqontrol-object-list-failed',
        'eventlist-object-list-failed',
    ],
    readFailed: [
        'source-read-failed',
        'script-source-failed',
        'alexa-state-read-failed',
        'eventlist-history-read-failed',
    ],
    limit: [
        'candidate-limit',
        'lookup-limit',
        'javascript-identity-limit',
        'iqontrol-candidate-limit',
        'aura-candidate-limit',
        'aura-config-depth-limit',
        'aura-widget-limit',
        'scene-candidate-limit',
        'scheduler-candidate-limit',
        'alexa-csv-token-cap',
    ],
    interrupted: ['scan-aborted'],
    failed: ['source-error'],
    incomplete: ['source-coverage-incomplete', 'object-list-incomplete', 'iqontrol-object-list-incomplete'],
    dynamic: ['dynamic-target-usage', 'dynamic-aura-reference', 'unsupported-target-id'],
    invalid: [
        'invalid-command-rules',
        'invalid-vis-project',
        'unsupported-vis-project',
        'unsupported-vis-view',
        'unrecognized-chart-data',
        'unrecognized-chart-lines',
        'invalid-chart-line',
        'unsupported-chart-selector',
        'unresolved-history-provider',
        'alexa-invalid-csv-state',
        'alexa-invalid-serial-shape',
        'unresolved-aura-reference',
        'unrecognized-aura-reference',
        'unrecognized-aura-widget',
        'unrecognized-scene-configuration',
        'unrecognized-scene-member',
        'unrecognized-eventlist-history',
        'malformed-matter-entry',
        'malformed-matter-enabled',
        'malformed-matter-deleted',
        'malformed-matter-oid',
        'unknown-matter-object-kind',
        'malformed-matter-object-id',
        'malformed-matter-native',
        'malformed-yahka-device',
        'unknown-yahka-device-enabled',
        'malformed-yahka-services',
        'malformed-yahka-service',
        'unknown-yahka-service-enabled',
        'malformed-yahka-characteristics',
        'malformed-yahka-characteristic',
        'unsupported-yahka-function',
        'unknown-yahka-characteristic-enabled',
        'missing-yahka-function',
        'malformed-yahka-parameters',
        'malformed-yahka-config',
        'missing-yahka-topology',
        'malformed-yahka-bridge',
        'malformed-yahka-devices',
    ],
};

export const historyDiagnosticLimit = 16;
export function historyDiagnosticCategory(code: string): string {
    return Object.entries(groups).find(([, codes]) => codes.includes(code))?.[0] ?? 'other';
}

export function validHistoryReasons(value: unknown): value is string[] {
    return (
        Array.isArray(value) &&
        value.length <= historyDiagnosticLimit &&
        value.every(reason => typeof reason === 'string' && (reason === 'other' || Object.hasOwn(groups, reason)))
    );
}
