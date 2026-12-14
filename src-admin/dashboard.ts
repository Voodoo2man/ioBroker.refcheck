import { validHistoryReasons } from '../src/history-diagnostics';
import { AdminConnection, isPermissionError } from '@iobroker/socket-client';
import { REFERENCE_SOURCE_IDS } from './reference-search-filters';
import { branchExcluded, hasMixedBranchState, setBranchExcluded, setBranchState } from './scan-scope-selection';
import { closeObjectPicker, isObjectPickerOpen, openAdminObjectPicker, openAliasTargetPicker } from './alias-picker';
import {
    formatCoverageDiagnostic,
    integrationStatus,
    integrationStatusCounts,
    integrationStatusPillCounts,
} from './coverage-presentation';
import {
    aliasBatchSelectable,
    validAliasDeletionPreparation,
    aliasDeletionId,
    enumMemberDetails,
    enumMemberRemovable,
    findingAdminDestination,
    findingDetailAdminDestination,
    findingId,
    resolveAuraFrontendUrl,
    resolveVis2EditorUrl,
    findingSecondaryField,
    opensAdminDestinationInNewTab,
    renderPreservingPageScroll,
} from './finding-actions';
import {
    findingActionKey,
    findingGuidanceKeys,
    findingLabelKey,
    formatJavaScriptScriptPath,
    javascriptSourceLineLocation,
} from './finding-presentation';
import {
    targetUsageFamilyDiagnostic,
    targetUsageSourceDiagnostic,
    type TargetUsageFilter,
} from './target-usage-presentation';
import {
    clampReferenceNodeX,
    formatReferenceGraphSummary,
    REFERENCE_GRAPH_NODE_HEIGHT,
    REFERENCE_GRAPH_NODE_WIDTH,
    REFERENCE_GRAPH_WIDTH,
    referenceEdgeRoute,
} from './reference-graph-layout';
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
    actualType?: string;
    usage: string;
    kind: string;
    location: FindingLocation;
    inactive?: boolean;
    stale?: boolean;
    ignored?: boolean;
};
type AliasDeletionBatchPreparation = {
    preparationId: string;
    reportId: string;
    instanceId: string;
    reportCoverage: Coverage;
    expiresAt: number;
    count: number;
    items: {
        key: string;
        aliasId: string;
        targetId: string;
        inbound?: {
            count: number;
            references: {
                sourceId: string;
                instanceId: string;
                kind: string;
                usage: string;
                location: FindingLocation;
                inactive: boolean;
            }[];
            truncated: boolean;
            uncertain: boolean;
        };
    }[];
    inboundCoverage: Coverage;
    inboundDiagnostics: string[];
    backup: {
        ready: boolean;
        backupId: string;
        fileName: string;
        byteLength: number;
        format: string;
        retention: string;
        restore: string;
    };
    confirmation: string;
};
type AliasDeletionBatchResult = {
    reportId: string;
    backupId: string;
    outcomes: { aliasId: string; targetId: string; status: 'deleted' | 'skipped' | 'failed'; reason?: string }[];
    followUpScan?: { running: boolean; scanId?: string; alreadyRunning: boolean };
};
type AliasDeletionDialog =
    | { phase: 'confirm'; preparation: AliasDeletionBatchPreparation }
    | { phase: 'result'; preparation: AliasDeletionBatchPreparation; result: AliasDeletionBatchResult };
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
type SourceLineResponse = { line: number; text: string; truncated: boolean };
type TargetUsageState = 'used' | 'not-referenced' | 'unknown';
type TargetUsageLocation = FindingLocation;
type TargetUsageItem = {
    targetId: string;
    family: 'alias' | 'user-data' | 'custom-data';
    status: TargetUsageState;
    references: { sourceId: string; instanceId: string; location: TargetUsageLocation }[];
    referenceCount: number;
};
type TargetUsageReport = {
    reportId: string;
    offset: number;
    limit: number;
    total: number;
    matchedTotal: number;
    counts: { used: number; notReferenced: number; unknown: number };
    coverage: 'complete' | 'partial';
    sources: { sourceId: string; instanceId: string; coverage: Coverage; diagnostics: string[] }[];
    families: Record<
        'alias' | 'user-data' | 'custom-data',
        { coverage: 'complete' | 'partial' | 'error'; diagnostics: string[] }
    >;
    items: TargetUsageItem[];
    diagnostics: string[];
};
type TargetUsageReferencePage = {
    reportId: string;
    targetId: string;
    offset: number;
    limit: number;
    maxOffset: number;
    referenceCount: number;
    coverage: 'complete' | 'partial';
    sources: TargetUsageReport['sources'];
    references: TargetUsageItem['references'];
    diagnostics: string[];
};
type ReferenceHit = {
    id: string;
    targetId: string;
    sourceId: string;
    instanceId: string;
    usage: 'read' | 'write' | 'trigger' | 'link';
    kind: string;
    confidence: 'confirmed' | 'uncertain';
    inactive: boolean;
    location: FindingLocation;
};
type ReferenceNode = { id: string; kind: string; label: string; target: boolean };
type ReferenceEdge = {
    id: string;
    source: string;
    target: string;
    usage: ReferenceHit['usage'];
    confidence: ReferenceHit['confidence'];
    inactive: boolean;
    referenceCount: number;
    references: { id: string; location: FindingLocation }[];
};
type ReferenceSearchResult = {
    scanId: string;
    createdAt: number;
    targetId: string;
    targetExists: boolean;
    targetType?: string;
    offset: number;
    limit: number;
    total: number;
    coverage: Coverage;
    sources: TargetUsageReport['sources'];
    diagnostics: string[];
    references: ReferenceHit[];
    graph: {
        nodes: ReferenceNode[];
        edges: ReferenceEdge[];
        coverage: Coverage;
        truncated: boolean;
        nextPage?: number;
        scanId: string;
        createdAt: number;
    };
    truncated: boolean;
    nextPage?: number;
};
type ReferenceSearchView = {
    result: ReferenceSearchResult;
    targetQuery: string;
    sourceFilter: string;
    usageFilter: string;
    resultQuery: string;
    sort: string;
    selectedNode: string;
    selectedHit: string;
    zoom: number;
};
type ReferenceSuggestions = {
    prefix: string;
    objectType: string;
    available: boolean;
    suggestions: string[];
    truncated: boolean;
};
type FindingChange = {
    key: string;
    status: 'new' | 'resolved' | 'unchanged' | 'not-verifiable';
    sourceId?: string;
    targetId?: string;
    outcome?: string;
};
type HistoryComparison = {
    fromId: string;
    toId: string;
    fromFinishedAt: number;
    toFinishedAt: number;
    coverageComparable: boolean;
    historyDataAvailable: boolean;
    truncated: boolean;
    counts: Record<FindingChange['status'], number>;
    changes: FindingChange[];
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
        scanSettings: 'Scan settings',
        scanSettingsHelp:
            'Select instances and JavaScript folders or scripts excluded from reference issue scans. Other checks are unaffected.',
        excludeInstance: 'Exclude instance',
        excludeBranch: 'Exclude branch',
        saveScanSettings: 'Save settings',
        scanSettingsSaved: 'Settings saved',
        scanSettingsError: 'Could not load or save settings.',

        title: 'Reference check',
        subtitle: 'Find and follow broken references across your ioBroker setup.',
        targetUsage: 'Custom data points',
        referenceSearch: 'Reference search',
        referenceSearchIntro:
            'Search exact object IDs across stored configuration and supported static sources. Results describe inspected configuration, not runtime access. Partial coverage or no matches do not prove an object is unused.',
        referenceSearchTarget: 'Enter an exact object ID or prefix…',
        referenceSearchBrowse: 'Browse objects…',
        referencePickerUnavailable: 'The Admin object list is unavailable. Reconnect to Admin and try again.',
        referenceSearchType: 'Suggestion object type',
        referenceSearchRun: 'Search references',
        referenceSearchNoResults: 'No matching references were found in the inspected data.',
        referenceSearchConfirmed: 'Static reference',
        referenceSearchUncertain: 'Uncertain text match',
        referenceSearchGraph: 'Dependency explorer · known incoming references',
        referenceSearchZoomIn: 'Zoom in',
        referenceSearchZoomOut: 'Zoom out',
        referenceSearchZoomFit: 'Fit width',
        referenceSuggestionsLimited: 'Showing at most 20 object ID suggestions.',
        referenceSearchTargetMissing: 'This object ID does not currently resolve to an object.',
        historySources: 'Source coverage',
        historyOldReasons: 'Reasons were not saved for this scan.',
        historyNoReasons: 'No reason was reported for this source.',
        historyReasoninstanceExcluded: 'Instance excluded in scan settings',
        historyReasonscriptsExcluded: 'Scripts excluded in scan settings',
        historyReasonauraProtected: 'PIN-protected Aura content cannot be scanned',
        historyReasonscriptParse: 'Script could not be parsed; check its syntax',
        historyReasonscriptSize: 'Script exceeds the size limit',
        historyReasonscriptCount: 'Script count exceeds the scan limit',
        historyReasonprotectedScript: 'Protected script cannot be scanned',
        historyReasonlistFailed: 'Could not list instances or source objects',
        historyReasonreadFailed: 'Could not read source data',
        historyReasonlimit: 'A scan limit was reached',
        historyReasoninterrupted: 'Scan was interrupted',
        historyReasonfailed: 'Source scan failed',
        historyReasonincomplete: 'Source data could not be scanned completely',
        historyReasondynamic: 'Dynamic references cannot be verified completely',
        historyReasoninvalid: 'Source configuration contains unsupported or invalid data',
        historyReasonother: 'Other source limitation',
        historyCompare: 'Compare scans',
        historyCompareFrom: 'Earlier scan',
        historyCompareTo: 'Later scan',
        historyCompareRun: 'Compare selected scans',
        historyUnchanged: 'Unchanged',
        historyNotVerifiable: 'Not verifiable',
        targetUsageIntro:
            'Checks saved configurations and scripts, not runtime access. Partial coverage may miss matches.',
        targetUsageCheck: 'Check configuration',
        targetUsageLoading: 'Checking configuration…',
        targetUsageAwaiting:
            'Run a check to see current objects and the configuration locations where their IDs are found.',
        targetUsageIncompleteSummary: 'Partial coverage notice',
        targetUsageIncomplete:
            'Overall coverage is partial. “Unknown” marks an item that may have an unconfirmed reference. Other items without an exact match show “No reference found”; this does not prove they are unused. Partial coverage is shown separately, and listed matches may also be incomplete.',
        targetUsageUnsupportedTarget: 'Some target IDs cannot be searched in script text.',
        targetUsageDynamicTargetUsage:
            'Some JavaScript/Blockly IDs are built at runtime (for example, getState(prefix + name)). A targetless dynamic candidate stays unknown because it may point to an ID that cannot be determined.',
        targetUsageSources: 'Source coverage',
        targetUsageStates: 'Review items',
        targetUsageNotReferenced: 'No reference found',
        targetUsageUsed: 'Referenced (confirmed)',
        targetUsageUnknown: 'Unknown (review)',
        targetUsageNotReferencedBadge: 'No match',
        targetUsageUsedBadge: 'Referenced',
        targetUsageUnknownBadge: 'Unclear',
        targetUsageStatus: 'Reference status',
        targetUsageSearch: 'Search state ID or location…',
        targetUsageReview: 'Review candidates',
        targetUsagePrevious: 'Previous',
        targetUsageNext: 'Next',
        targetUsagePage: 'Page',
        targetUsageNoStates: 'No state objects are available in the returned result.',
        targetUsageNoMatches: 'No data points match the selected filter.',
        targetUsageScanRunning: 'Wait for the missing-reference scan to finish before checking configuration.',
        targetUsageFailure: 'The configuration listing check could not be completed.',
        targetUsageMoreLocations: 'more matches',
        targetUsageReferenceDetails: 'Configuration matches for data point',
        targetUsageReferenceSearch: 'Show in reference search',
        targetUsageReferenceCount: 'Known configuration matches',
        targetUsageObjectConfiguration: 'Object configuration',
        targetUsageObjectScanIncomplete: 'Object configuration scan is incomplete; some matches may be missing.',
        targetUsageNoReferences: 'No matching IDs were found in the inspected configuration.',
        targetUsageStateListLimit: 'The state list was limited to 100,000 items; counts include only returned items.',
        targetUsageManualObjects: 'Manually created custom data points',
        referenceIssuesTab: 'Reference issues',
        findings: 'Findings',
        history: 'History',
        historyIntro: 'Review completed scans and compare saved finding summaries.',
        start: 'Start scan',
        scanning: 'Scan in progress',
        lastScan: 'Last scan',
        coverage: 'Coverage',
        sources: 'Sources',
        integrationSucceeded: 'succeeded',
        integrationFailed: 'failed',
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
        outcomeMenuLabel: 'Choose finding types',
        outcomeMenuHint: 'Select any combination. No selected types shows all findings.',
        outcomeSelectionClear: 'All finding types',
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
        details: 'Finding details',
        copy: 'Copy ID',
        copied: 'ID copied to clipboard.',
        copyFailed: 'Could not copy the ID. Select and copy it manually from the details above.',
        repairAlias: 'Repair alias target',
        findingPrimaryActions: 'Fix or open',
        findingOtherActions: 'Other actions',
        findingIgnoreActions: 'Ignore',
        findingDestructiveActions: 'Destructive actions',
        removeAliasObject: 'Delete alias object',
        aliasObjectStale: 'The alias or report changed. Refresh the finding and try again.',
        aliasBatchTitle: 'Review alias deletion',
        aliasBatchSelectOne: 'Select alias',
        aliasBatchSelectHint:
            'Use the checkboxes beside eligible alias findings to select their Alias objects for deletion review.',
        aliasBatchSelectAll: 'Select up to 25 eligible aliases in the filter',
        aliasBatchFirst25Selected: 'More than 25 eligible aliases match. The first 25 were selected.',
        aliasBatchClear: 'Clear selection',
        aliasBatchSelected: 'Selected aliases',
        aliasBatchPrepare: 'Review deletion',
        aliasBatchPreparing: 'Preparing alias deletion…',
        aliasBatchBackupReady: 'Verified private backup is ready',
        aliasBatchBackupPreview: 'Preview: simulated backup',
        aliasBatchBackupDownload: 'Download backup copy',
        aliasBatchBackupFormat: 'Admin Object Browser JSON import map with complete object definitions.',
        aliasBatchBackupRetention:
            'Stored privately in the instance data directory; retained until manually removed or instance data is removed. Up to 32 backups; no automatic cleanup.',
        aliasBatchBackupRestore:
            'Restore through Admin > Objects > Import. This restores object definitions only, not state/history values, and may recreate the alias configuration that prompted deletion. Review Admin’s import preview first: an existing object with the same ID may be overwritten.',
        aliasBatchCoverageWarning:
            'Inbound-reference coverage is incomplete. No-reference results do not prove safety or non-use. Deletion may break dependent configuration.',
        aliasBatchKnownReferences: 'Known incoming references found',
        aliasBatchNoReferences:
            'No exact incoming references were found in inspected configuration; this does not prove there are no dependents.',

        aliasBatchRiskAcknowledgement:
            'I reviewed the listed IDs and known references and understand incomplete coverage may hide dependents.',
        aliasBatchReviewWarning:
            'Review the complete alias/target list, verified backup, and coverage warning before confirming.',
        aliasBatchConfirm: 'Delete selected aliases',
        aliasBatchDeleting: 'Deleting…',
        aliasBatchResult: 'Deletion results',
        aliasBatchDeleted: 'Deleted',
        aliasBatchSkipped: 'Skipped',
        aliasBatchFailed: 'Failed',
        aliasBatchReferencesChanged: 'Incoming references changed. Prepare the deletion again.',
        aliasBatchStoppedAfterReferenceChange:
            'Deletion stopped after incoming references changed. Prepare the deletion again.',
        aliasBatchReferenceCheckFailed: 'Incoming references could not be checked. Prepare the deletion again.',
        aliasBatchError: 'The batch could not be prepared or confirmed. Refresh the findings and try again.',
        aliasBatchSelectLimitExceeded: 'The batch limit is 25. Narrow the filter or select fewer shown findings.',
        aliasBatchNoEligible: 'No eligible alias findings are in this filter.',
        aliasObjectForbidden: 'Admin denied the request. Log in to Admin as an administrator to use dashboard actions.',
        enumSource: 'Enum',
        enumMemberError: 'Enum error',
        enumMember: 'Enum member',
        meaningEnumMemberMissing:
            'The IoT enum references a target that no longer exists. The error is on this enum member, not on an IoT device.',
        actionEnumMemberMissing:
            'Check the enum ID and member value. If this stale entry is no longer needed, remove only this member below; Refcheck asks for confirmation and rescans.',
        removeEnumMember: 'Remove stale enum member',
        confirmRemoveEnumMember: 'Remove this exact member from the enum? This cannot be undone.',
        enumMemberRemoving: 'Removing enum member…',
        enumMemberSuccess: 'Stale enum member removed. A new scan has started.',
        enumMemberStale: 'The report or enum member changed. Refresh the finding and try again.',
        enumMemberFailure: 'Could not remove this enum member. It may have changed; refresh the finding and retry.',
        aliasPickerTitle: 'Select alias target',
        aliasRepairLoading: 'Loading data points…',
        aliasRepairSaving: 'Updating alias target…',
        aliasRepairSuccess: 'Alias target updated. A new scan has started.',
        aliasRepairStale: 'The alias or scan changed. Refresh the finding and try again.',
        aliasPickerFailure:
            "Could not open Admin's object picker. Refresh the Refcheck tab; if it repeats, check the browser console for picker asset errors.",
        aliasRepairFailure:
            'Could not save the alias target. Confirm the target is an existing non-alias state, then refresh and retry.',
        aliasRepairForbidden: 'Admin denied the save. Log in to Admin as an administrator to use dashboard actions.',
        aliasRepairOffline:
            'The Admin connection or Refcheck instance is unavailable. Refresh Admin and confirm Refcheck is running.',
        aliasRepairTargetInvalid:
            'The selected target is not an existing non-alias state. Choose a valid state and retry.',
        sourceLine: 'Show source line',
        sourceLineReload: 'Refresh source line',
        sourceLineTitle: 'JavaScript source line',
        sourceLineNumber: 'Line',
        sourceLineLoading: 'Loading source line…',
        sourceLineUnavailable: 'The source line is unavailable or the script changed after this scan.',
        sourceLineTruncated: 'The displayed line is shortened.',
        sourceLineBlockly: 'Blockly line numbers refer to the generated JavaScript code.',
        ignore: 'Ignore finding',
        unignore: 'Unignore finding',
        export: 'Export JSON',
        retry: 'Retry',
        incomparable: 'No comparable previous scan',
        offline: 'No Refcheck instance is available. Enable or start the instance in ioBroker Admin.',
        acl: 'Access denied. Log in to Admin as an administrator to use dashboard actions.',
        failed: 'Request failed. Please try again.',
        loading: 'Loading Refcheck…',
        started: 'Scan started.',
        already: 'A scan is already running.',
        new: 'new',
        resolved: 'resolved',
        historyEmpty: 'Completed scans will appear here.',
        settings: 'Choose an instance',
        noFindings: 'No findings in this report.',
        scanError: 'The last scan reported an error.',
        scanSourceFailure: 'Scan source failed',
        scanTimeout: 'Scan timed out',
        scanFailed: 'Scan failed',
        scanStorageFailure: 'Saving scan results failed',
        download: 'Download report',
        instance: 'Instance',
        kind: 'Reference',
        usage: 'Usage',
        expected: 'Expected',
        actualType: 'Found type',
        guidanceToggle: 'Show guidance',
        meaningTitle: 'What does this mean?',
        actionTitle: 'What can I do?',
        meaningMissing:
            'No object was found at this ID during the scan. If this active reference should point to a local object, it is likely broken.',
        actionMissing:
            'Check the ID and setting shown above. If the target was renamed or removed, select the correct object or restore it. For an intentionally remote target, first verify that this source supports remote references.',
        meaningTypeConflict:
            'The scan found an object at this ID, but its actual ioBroker object type did not match any of the expected types.',
        actionTypeConflict:
            'Compare Expected with Found type. If Expected is right, choose an object of that type; if the target is right, check whether the source setting or reference was interpreted correctly.',
        meaningDynamic:
            'This reference is built at runtime or contains a placeholder that cannot be reduced to one fixed ID from saved configuration. It is a static-check hint, not an automatic error or a failed object lookup.',
        actionDynamic:
            'If the automation or view works, no change may be needed. Otherwise, inspect the expression or runtime value and verify the resulting ID manually.',
        meaningUnresolved:
            'Refcheck could not determine or confidently verify a local target. The stored value may be incomplete, uncertain, or outside the checked object tree; this alone does not prove the reference is broken.',
        actionUnresolved:
            'Review the indicated setting and source coverage. Verify intentional remote or optional references at their source. If a local target is required, provide or select an explicit ID and scan again.',
        meaningInvalid:
            'The source-specific parser recognized an invalid or incomplete reference configuration. This was not classified by a normal target-existence lookup.',
        actionInvalid:
            'Inspect the exact field shown and correct it according to the source adapter configuration. Do not create a target just to clear this finding; use the source-specific guidance when available.',
        javascriptTargetUnconfigured: 'JavaScript target not configured',
        meaningJavascriptTargetUnconfigured:
            'This JavaScript or Blockly API call has no explicit data-point ID, so there is no target object to check.',
        actionJavascriptTargetUnconfigured:
            'Enter the intended data-point ID in the script or Blockly block, or remove the call if it should not target a data point.',
        aliasToAlias: 'Alias points to another alias',
        meaningAliasWithoutTarget:
            'The alias target field shown here is empty or unusable. For a read/write alias, only the indicated direction may be missing; there is no usable target to check for this entry.',
        actionAliasWithoutTarget:
            'Configure the intended target for the direction shown in the path (read or write). If the alias is unused, remove it rather than assigning a dummy target.',
        meaningAliasToAlias:
            'The configured alias target is itself another alias. Alias-to-alias links are not supported by this check.',
        actionAliasToAlias:
            'Point the alias directly to the intended non-alias object. If the chain is intentional, verify that it is supported by your ioBroker controller version.',
        meaningAliasTargetMissing: 'The alias itself exists, but Refcheck could not find the configured target state.',
        actionAliasTargetMissing:
            'Check the target ID. Restore the missing state or use “Repair alias target” to select an existing non-alias state.',
        meaningYahkaUnbound:
            'This Yahka switch has no active ioBroker state binding for its On characteristic. No target ID was available to check, so this setup hint is not evidence of a missing object.',
        actionYahkaUnbound:
            'If the switch should reflect or control an ioBroker state, configure the On characteristic with that state in Yahka. If it is intentionally unbound, no repair is needed.',
        meaningYahkaTargetUnconfigured:
            'This Yahka binding has no usable target ID, so Refcheck could not look up an ioBroker object.',
        actionYahkaTargetUnconfigured:
            'If this characteristic should use an ioBroker state, configure its state ID in Yahka. Otherwise, adjust or disable the characteristic instead of entering a placeholder ID.',
        location: 'Location',
        text2commandGlobalSetting: 'Global setting',
        aliasTarget: 'Alias target',
        openScriptObject: 'Open script object in Admin',
        openScriptsTab: 'Open JavaScript Scripts tab',
        openYahkaSettings: 'Open Yahka settings in Admin',
        openSourceSettings: 'Open source settings in Admin',
        openFindingObject: 'Open finding object in Admin',
        openVis2Editor: 'Open vis-2 editor',
        openAuraFrontend: 'Open Aura frontend',
        auraFrontendUnavailable: 'Could not safely resolve the Aura frontend link from the selected instance.',
        vis2EditorUnavailable:
            'Could not resolve a unique web instance for the vis-2 editor. Check the web adapter and host configuration.',
        close: 'Close',
        openFinding: 'Open details',
        loadingMore: 'Loading more…',
        allLoaded: 'All findings loaded',
        selected: 'Selected instance',
        durationSeconds: 's',
        exportFailure: 'Export could not be completed because scan results changed or a request failed.',
        unknown: 'Unknown',
    },
    de: {
        scanSettings: 'Scan-Einstellungen',
        scanSettingsHelp:
            'Instanzen und JavaScript-Ordner oder Skripte vom Scan auf Referenzprobleme ausschließen. Andere Prüfungen bleiben unverändert.',
        excludeInstance: 'Instanz ausschließen',
        excludeBranch: 'Zweig ausschließen',
        saveScanSettings: 'Einstellungen speichern',
        scanSettingsSaved: 'Einstellungen gespeichert',
        scanSettingsError: 'Einstellungen konnten nicht geladen oder gespeichert werden.',

        title: 'Referenzprüfung',
        subtitle: 'Finde und verfolge fehlerhafte Referenzen in deinem ioBroker-System.',
        targetUsage: 'Custom Datenpunkte',
        referenceSearch: 'Referenzsuche',
        referenceSearchIntro:
            'Suche exakte Objekt-IDs in gespeicherten Konfigurationen und unterstützten statischen Quellen. Die Ergebnisse zeigen geprüfte Konfiguration, nicht Laufzeit-Zugriffe. Teilabdeckung oder fehlende Treffer beweisen nicht, dass ein Objekt unbenutzt ist.',
        referenceSearchTarget: 'Exakte Objekt-ID oder Präfix eingeben…',
        referenceSearchBrowse: 'Objekte durchsuchen…',
        referencePickerUnavailable:
            'Die Admin-Objektliste ist nicht verfügbar. Stelle die Verbindung zu Admin wieder her und versuche es erneut.',
        referenceSearchType: 'Objekttyp für Vorschläge',
        referenceSearchRun: 'Referenzen suchen',
        referenceSearchNoResults: 'In den geprüften Daten wurden keine passenden Referenzen gefunden.',
        referenceSearchConfirmed: 'Statische Referenz',
        referenceSearchUncertain: 'Unsicherer Texttreffer',
        referenceSearchGraph: 'Dependency Explorer · bekannte eingehende Referenzen',
        referenceSearchZoomIn: 'Vergrößern',
        referenceSearchZoomOut: 'Verkleinern',
        referenceSearchZoomFit: 'Breite einpassen',
        referenceSuggestionsLimited: 'Es werden höchstens 20 Objekt-ID-Vorschläge angezeigt.',
        referenceSearchTargetMissing: 'Unter dieser Objekt-ID ist derzeit kein Objekt vorhanden.',
        historySources: 'Abdeckung nach Quelle',
        historyOldReasons: 'Für diesen Scan wurden keine Gründe gespeichert.',
        historyNoReasons: 'Für diese Quelle wurde kein Grund gemeldet.',
        historyReasoninstanceExcluded: 'Instanz in den Scan-Einstellungen ausgeschlossen',
        historyReasonscriptsExcluded: 'Skripte in den Scan-Einstellungen ausgeschlossen',
        historyReasonauraProtected: 'PIN-geschützte Aura-Inhalte können nicht geprüft werden',
        historyReasonscriptParse: 'Skript konnte nicht analysiert werden; Syntax prüfen',
        historyReasonscriptSize: 'Skript überschreitet die Größenbegrenzung',
        historyReasonscriptCount: 'Skriptanzahl überschreitet die Scanbegrenzung',
        historyReasonprotectedScript: 'Geschütztes Skript kann nicht geprüft werden',
        historyReasonlistFailed: 'Instanzen oder Quellobjekte konnten nicht aufgelistet werden',
        historyReasonreadFailed: 'Quelldaten konnten nicht gelesen werden',
        historyReasonlimit: 'Eine Scanbegrenzung wurde erreicht',
        historyReasoninterrupted: 'Scan wurde unterbrochen',
        historyReasonfailed: 'Prüfung der Quelle fehlgeschlagen',
        historyReasonincomplete: 'Quelldaten konnten nicht vollständig geprüft werden',
        historyReasondynamic: 'Dynamische Referenzen können nicht vollständig geprüft werden',
        historyReasoninvalid: 'Quellkonfiguration enthält ungültige oder nicht unterstützte Daten',
        historyReasonother: 'Sonstige Einschränkung der Quelle',
        historyCompare: 'Scans vergleichen',
        historyCompareFrom: 'Früherer Scan',
        historyCompareTo: 'Späterer Scan',
        historyCompareRun: 'Ausgewählte Scans vergleichen',
        historyUnchanged: 'Unverändert',
        historyNotVerifiable: 'Nicht verifizierbar',
        targetUsageIntro:
            'Prüft gespeicherte Konfigurationen und Skripte, nicht die Laufzeit. Teilabdeckung kann Treffer übersehen.',
        targetUsageCheck: 'Referenzen prüfen',
        targetUsageLoading: 'Referenzen werden geprüft…',
        targetUsageAwaiting: 'Starte eine Prüfung, um aktuelle Objekte und Fundorte der Referenzen anzuzeigen.',
        targetUsageIncompleteSummary: 'Hinweis zur Teilabdeckung',
        targetUsageIncomplete:
            'Die Gesamtabdeckung ist teilweise. „Unbekannt“ kennzeichnet einen möglichen, nicht bestätigten Treffer. Andere Einträge ohne exakten Treffer werden als „Keine Referenz/Verbindung gefunden“ angezeigt; das bestätigt keine Nichtnutzung. Die Teilabdeckung wird separat angezeigt; auch angezeigte Treffer können unvollständig sein.',
        targetUsageUnsupportedTarget: 'Einige Ziel-IDs können im Skripttext nicht gesucht werden.',
        targetUsageDynamicTargetUsage:
            'Einige JavaScript-/Blockly-Ziel-IDs werden zur Laufzeit zusammengesetzt (z. B. getState(prefix + name)). Eine dynamische Referenz ohne konkretes Ziel bleibt unbekannt, weil die tatsächliche ID nicht ermittelt werden kann.',
        targetUsageSources: 'Quellenabdeckung',
        targetUsageStates: 'Prüffälle',
        targetUsageNotReferenced: 'Keine Referenz/Verbindung gefunden',
        targetUsageUsed: 'Verwendet (bestätigt)',
        targetUsageUnknown: 'Unbekannt (prüfen)',
        targetUsageNotReferencedBadge: 'Kein Treffer',
        targetUsageUsedBadge: 'Verwendet',
        targetUsageUnknownBadge: 'Unklar',
        targetUsageStatus: 'Referenzstatus',
        targetUsageSearch: 'Datenpunkt-ID oder Fundort suchen…',
        targetUsageReview: 'Prüffälle',
        targetUsagePrevious: 'Zurück',
        targetUsageNext: 'Weiter',
        targetUsagePage: 'Seite',
        targetUsageNoStates: 'Im zurückgegebenen Ergebnis sind keine Datenpunkte vorhanden.',
        targetUsageNoMatches: 'Keine Datenpunkte entsprechen dem gewählten Filter.',
        targetUsageScanRunning: 'Warte, bis der Scan fehlender Referenzen abgeschlossen ist.',
        targetUsageFailure: 'Die Prüfung der Zielreferenzen konnte nicht abgeschlossen werden.',
        targetUsageMoreLocations: 'weitere Referenzen',
        targetUsageReferenceDetails: 'Referenzen für Datenpunkt',
        targetUsageReferenceSearch: 'In Referenzsuche anzeigen',
        targetUsageReferenceCount: 'Bekannte Anzahl der Referenzen',
        targetUsageObjectConfiguration: 'Objektkonfiguration',
        targetUsageObjectScanIncomplete:
            'Die Prüfung der Objektkonfiguration ist unvollständig; einige Treffer können fehlen.',
        targetUsageNoReferences: 'In den geprüften Quellen wurden keine Referenzen gefunden.',
        targetUsageStateListLimit:
            'Die Objektliste wurde auf 100.000 Einträge begrenzt; die Zählung umfasst nur zurückgegebene Einträge.',
        targetUsageManualObjects: 'Manuell erzeugte Custom-Datenpunkte',
        referenceIssuesTab: 'Referenzprobleme',
        findings: 'Befunde',
        history: 'Verlauf',
        historyIntro: 'Prüfe abgeschlossene Scans und vergleiche gespeicherte Befundübersichten.',
        start: 'Scan starten',
        scanning: 'Scan läuft',
        lastScan: 'Letzter Scan',
        coverage: 'Abdeckung',
        sources: 'Quellen',
        integrationSucceeded: 'erfolgreich',
        integrationFailed: 'fehlgeschlagen',
        all: 'Alle Befunde',
        noReport: 'Starte deinen ersten Scan für eine Übersicht der Referenzen.',
        partial: 'Einige Quellen konnten nicht vollständig geprüft werden. Prüfe die Abdeckung vor der Auswertung.',
        empty: 'Keine Befunde für diese Filter.',
        search: 'ID oder Fundort suchen…',
        source: 'Alle Quellen',
        sourceName: 'Quelle',
        aliases: 'Alias',
        generatedBlockly: 'Generierter Blockly-Code',
        outcome: 'Alle Befundarten',
        outcomeMenuLabel: 'Befundarten auswählen',
        outcomeMenuHint: 'Beliebige Kombination wählen. Ohne Auswahl werden alle Befunde angezeigt.',
        outcomeSelectionClear: 'Alle Befundarten',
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
        details: 'Befunddetails',
        copy: 'ID kopieren',
        copied: 'ID wurde in die Zwischenablage kopiert.',
        copyFailed: 'ID konnte nicht kopiert werden. Bitte oben in den Details manuell markieren und kopieren.',
        repairAlias: 'Alias-Ziel korrigieren',
        findingPrimaryActions: 'Reparatur und Navigation',
        findingOtherActions: 'Weitere Aktionen',
        findingIgnoreActions: 'Ignorieren',
        findingDestructiveActions: 'Löschen',
        removeAliasObject: 'Alias-Objekt löschen',
        aliasObjectStale:
            'Das Alias oder der Bericht hat sich geändert. Aktualisiere den Befund und versuche es erneut.',
        aliasBatchTitle: 'Alias-Löschung prüfen',
        aliasBatchSelectOne: 'Alias auswählen',
        aliasBatchSelectHint:
            'Verwenden Sie die Kontrollkästchen neben geeigneten Alias-Befunden, um die zugehörigen Alias-Objekte zur Löschprüfung auszuwählen.',
        aliasBatchSelectAll: 'Bis zu 25 geeignete Aliase im Filter auswählen',
        aliasBatchFirst25Selected:
            'Mehr als 25 geeignete Aliase entsprechen dem Filter. Die ersten 25 wurden ausgewählt.',
        aliasBatchClear: 'Auswahl aufheben',
        aliasBatchSelected: 'Ausgewählte Aliase',
        aliasBatchPrepare: 'Objekt/e löschen',
        aliasBatchPreparing: 'Alias-Löschung wird vorbereitet…',
        aliasBatchBackupReady: 'Verifiziertes privates Backup ist bereit',
        aliasBatchBackupPreview: 'Vorschau: simuliertes Backup',
        aliasBatchBackupDownload: 'Backup-Kopie herunterladen',
        aliasBatchBackupFormat: 'JSON-Importformat des Admin-Objektbrowsers mit vollständigen Objektdefinitionen.',
        aliasBatchBackupRetention:
            'Privat im Instanzdatenverzeichnis gespeichert; bleibt bis zur manuellen Löschung oder Entfernung der Instanzdaten erhalten. Maximal 32 Backups, keine automatische Bereinigung.',
        aliasBatchBackupRestore:
            'Wiederherstellung über Admin > Objekte > Import. Enthält nur Objektdefinitionen, keine Zustands-/Verlaufswerte, und kann die gelöschte Alias-Konfiguration wiederherstellen. Prüfe vorher die Admin-Importvorschau: Ein vorhandenes Objekt mit derselben ID kann überschrieben werden.',
        aliasBatchCoverageWarning:
            'Die Abdeckung eingehender Referenzen ist unvollständig. Keine Treffer beweisen weder Sicherheit noch Nichtverwendung. Das Löschen kann abhängige Konfigurationen beeinträchtigen.',
        aliasBatchKnownReferences: 'Bekannte eingehende Referenzen',
        aliasBatchNoReferences:
            'In der geprüften Konfiguration wurden keine exakten Referenzen gefunden; das beweist nicht, dass keine Abhängigkeiten bestehen.',

        aliasBatchRiskAcknowledgement:
            'Ich habe IDs und Referenzen geprüft und verstanden, dass unvollständige Abdeckung Abhängigkeiten übersehen kann.',
        aliasBatchReviewWarning:
            'Prüfe vor der Bestätigung alle Alias-/Ziel-IDs, das verifizierte Backup und den Abdeckungshinweis.',
        aliasBatchConfirm: 'Ausgewählte Aliase löschen',
        aliasBatchDeleting: 'Wird gelöscht…',
        aliasBatchResult: 'Löschresultate',
        aliasBatchDeleted: 'Gelöscht',
        aliasBatchSkipped: 'Übersprungen',
        aliasBatchFailed: 'Fehlgeschlagen',
        aliasBatchReferencesChanged: 'Eingehende Referenzen haben sich geändert. Bereiten Sie die Löschung erneut vor.',
        aliasBatchStoppedAfterReferenceChange:
            'Die Löschung wurde wegen geänderter eingehender Referenzen gestoppt. Bereiten Sie sie erneut vor.',
        aliasBatchReferenceCheckFailed:
            'Eingehende Referenzen konnten nicht geprüft werden. Bereiten Sie die Löschung erneut vor.',
        aliasBatchError:
            'Der Stapel konnte nicht vorbereitet oder bestätigt werden. Aktualisiere die Befunde und versuche es erneut.',
        aliasBatchSelectLimitExceeded:
            'Das Stapellimit beträgt 25. Grenze den Filter ein oder wähle weniger angezeigte Befunde.',
        aliasBatchNoEligible: 'Dieser Filter enthält keine geeigneten Alias-Befunde.',
        aliasObjectForbidden:
            'Admin hat die Anfrage abgelehnt. Melde dich als Administrator in Admin an, um Dashboard-Aktionen zu verwenden.',
        enumSource: 'Enum',
        enumMemberError: 'Enum-Fehler',
        enumMember: 'Enum-Mitglied',
        meaningEnumMemberMissing:
            'Das IoT-Enum verweist auf ein Ziel, das nicht mehr existiert. Der Fehler betrifft diesen Enum-Eintrag, nicht ein IoT-Gerät.',
        actionEnumMemberMissing:
            'Prüfe Enum-ID und Mitgliedswert. Wenn der veraltete Eintrag nicht mehr benötigt wird, entferne unten genau dieses Mitglied; Refcheck fragt nach Bestätigung und startet einen neuen Scan.',
        removeEnumMember: 'Veraltetes Enum-Mitglied entfernen',
        confirmRemoveEnumMember:
            'Dieses genaue Mitglied aus dem Enum entfernen? Dieser Schritt kann nicht rückgängig gemacht werden.',
        enumMemberRemoving: 'Enum-Mitglied wird entfernt…',
        enumMemberSuccess: 'Veraltetes Enum-Mitglied entfernt. Ein neuer Scan wurde gestartet.',
        enumMemberStale:
            'Der Bericht oder das Enum-Mitglied wurde geändert. Aktualisiere den Befund und versuche es erneut.',
        enumMemberFailure:
            'Enum-Mitglied konnte nicht entfernt werden. Möglicherweise wurde es geändert; aktualisiere den Befund und versuche es erneut.',
        aliasPickerTitle: 'Alias-Ziel auswählen',
        aliasRepairLoading: 'Datenpunkte werden geladen…',
        aliasRepairSaving: 'Alias-Ziel wird angepasst…',
        aliasRepairSuccess: 'Alias-Ziel angepasst. Ein neuer Scan wurde gestartet.',
        aliasRepairStale: 'Alias oder Scan wurde geändert. Aktualisiere den Befund und versuche es erneut.',
        aliasPickerFailure:
            'Der Admin-Objektpicker konnte nicht geöffnet werden. Lade den Refcheck-Tab neu und prüfe bei erneutem Fehler die Browserkonsole auf Picker-Assetfehler.',
        aliasRepairFailure:
            'Alias-Ziel konnte nicht gespeichert werden. Prüfe, ob das Ziel ein vorhandener Nicht-Alias-Datenpunkt ist, und versuche es erneut.',
        aliasRepairForbidden:
            'Admin hat das Speichern abgelehnt. Melde dich als Administrator in Admin an, um Dashboard-Aktionen zu verwenden.',
        aliasRepairOffline:
            'Die Admin-Verbindung oder Refcheck-Instanz ist nicht verfügbar. Lade Admin neu und prüfe, ob Refcheck läuft.',
        aliasRepairTargetInvalid:
            'Das ausgewählte Ziel ist kein vorhandener Nicht-Alias-Datenpunkt. Wähle einen gültigen Datenpunkt und versuche es erneut.',
        sourceLine: 'Quelltextzeile anzeigen',
        sourceLineReload: 'Quelltextzeile neu laden',
        sourceLineTitle: 'JavaScript-Quelltextzeile',
        sourceLineNumber: 'Zeile',
        sourceLineLoading: 'Quelltextzeile wird geladen…',
        sourceLineUnavailable:
            'Die Quelltextzeile ist nicht verfügbar oder das Script wurde seit diesem Scan geändert.',
        sourceLineTruncated: 'Die angezeigte Zeile wurde gekürzt.',
        sourceLineBlockly: 'Blockly-Zeilennummern beziehen sich auf den generierten JavaScript-Code.',
        ignore: 'Befund ignorieren',
        unignore: 'Ignorieren aufheben',
        export: 'JSON exportieren',
        retry: 'Erneut versuchen',
        incomparable: 'Kein vergleichbarer vorheriger Scan',
        offline: 'Keine Refcheck-Instanz verfügbar. Aktiviere oder starte die Instanz in ioBroker Admin.',
        acl: 'Zugriff verweigert. Melde dich als Administrator in Admin an, um Dashboard-Aktionen zu verwenden.',
        failed: 'Anfrage fehlgeschlagen. Bitte erneut versuchen.',
        loading: 'Refcheck wird geladen…',
        started: 'Scan gestartet.',
        already: 'Ein Scan läuft bereits.',
        new: 'neu',
        resolved: 'behoben',
        historyEmpty: 'Abgeschlossene Scans erscheinen hier.',
        settings: 'Instanz wählen',
        noFindings: 'Keine Befunde in diesem Bericht.',
        scanError: 'Der letzte Scan meldete einen Fehler.',
        scanSourceFailure: 'Scanquelle fehlgeschlagen',
        scanTimeout: 'Zeitüberschreitung beim Scan',
        scanFailed: 'Scan fehlgeschlagen',
        scanStorageFailure: 'Speichern der Scanergebnisse fehlgeschlagen',
        download: 'Bericht herunterladen',
        instance: 'Instanz',
        kind: 'Referenz',
        usage: 'Verwendung',
        expected: 'Erwartet',
        actualType: 'Gefundener Typ',
        guidanceToggle: 'Hinweise anzeigen',
        meaningTitle: 'Was bedeutet das?',
        actionTitle: 'Was kann ich tun?',
        meaningMissing:
            'Beim Scan wurde unter dieser ID kein Objekt gefunden. Wenn diese aktive Referenz auf ein lokales Objekt zeigen soll, ist sie wahrscheinlich defekt.',
        actionMissing:
            'Prüfe die ID und die oben angezeigte Einstellung. Wurde das Ziel umbenannt oder gelöscht, wähle das richtige Objekt oder lege es wieder an. Bei einem absichtlich externen Ziel prüfe zuerst, ob diese Quelle externe Referenzen unterstützt.',
        meaningTypeConflict:
            'Der Scan hat unter dieser ID ein Objekt gefunden, dessen tatsächlicher ioBroker-Objekttyp nicht zu den erwarteten Typen gehört.',
        actionTypeConflict:
            'Vergleiche „Erwartet“ mit „Gefundener Typ“. Ist der erwartete Typ richtig, wähle ein Objekt dieses Typs. Ist das Ziel richtig, prüfe die Quelleneinstellung und wie die Referenz interpretiert wurde.',
        meaningDynamic:
            'Diese Referenz wird zur Laufzeit gebildet oder enthält einen Platzhalter, der sich aus der gespeicherten Konfiguration nicht auf eine feste ID reduzieren lässt. Das ist ein statischer Prüfhinweis, kein automatischer Fehler und kein fehlgeschlagener Objekt-Lookup.',
        actionDynamic:
            'Wenn Automatisierung oder Ansicht funktionieren, ist möglicherweise nichts zu ändern. Prüfe andernfalls den Ausdruck oder Laufzeitwert und verifiziere die daraus entstehende ID manuell.',
        meaningUnresolved:
            'Refcheck konnte kein lokales Ziel bestimmen oder zuverlässig prüfen. Der gespeicherte Wert kann unvollständig oder unsicher sein oder außerhalb der geprüften Objekte liegen. Das allein beweist keine defekte Referenz.',
        actionUnresolved:
            'Prüfe die angezeigte Einstellung und die Quellenabdeckung. Verifiziere absichtlich externe oder optionale Referenzen in der jeweiligen Quelle. Wird ein lokales Ziel benötigt, trage eine konkrete ID ein und starte den Scan erneut.',
        meaningInvalid:
            'Der quellenspezifische Parser hat eine ungültige oder unvollständige Referenzkonfiguration erkannt. Dieser Befund stammt nicht aus einem normalen Lookup auf ein fehlendes Ziel.',
        actionInvalid:
            'Prüfe das angezeigte Feld und korrigiere es gemäß der Adapterkonfiguration. Lege kein Objekt nur an, um diesen Befund zu entfernen; beachte nach Möglichkeit den Sonderhinweis für die Quelle.',
        javascriptTargetUnconfigured: 'JavaScript-Ziel nicht eingetragen',
        meaningJavascriptTargetUnconfigured:
            'Dieser JavaScript- oder Blockly-Aufruf enthält keine konkrete Datenpunkt-ID. Deshalb gibt es kein Zielobjekt, das geprüft werden kann.',
        actionJavascriptTargetUnconfigured:
            'Trage die gewünschte Datenpunkt-ID im Script oder Blockly-Block ein oder entferne den Aufruf, wenn er keinen Datenpunkt ansprechen soll.',
        aliasToAlias: 'Alias verweist auf ein anderes Alias',
        meaningAliasWithoutTarget:
            'Das hier angezeigte Alias-Zielfeld ist leer oder unbrauchbar. Bei einem Lese-/Schreib-Alias kann nur die angegebene Richtung fehlen; für diesen Eintrag gibt es kein prüfbares Ziel.',
        actionAliasWithoutTarget:
            'Konfiguriere das gewünschte Ziel für die im Pfad angegebene Richtung (read oder write). Wird das Alias nicht verwendet, entferne es, statt ein Scheinziel einzutragen.',
        meaningAliasToAlias:
            'Das konfigurierte Aliasziel ist selbst ein weiteres Alias. Alias-zu-Alias-Verknüpfungen werden von dieser Prüfung nicht unterstützt.',
        actionAliasToAlias:
            'Verweise direkt auf das gewünschte Nicht-Alias-Objekt. Wenn die Verkettung beabsichtigt ist, prüfe, ob sie von deiner ioBroker-Controller-Version unterstützt wird.',
        meaningAliasTargetMissing:
            'Das Alias selbst ist vorhanden, aber Refcheck konnte den konfigurierten Ziel-Datenpunkt nicht finden.',
        actionAliasTargetMissing:
            'Prüfe die Ziel-ID. Stelle den fehlenden Datenpunkt wieder her oder wähle über „Alias-Ziel korrigieren“ einen vorhandenen Nicht-Alias-Datenpunkt aus.',
        meaningYahkaUnbound:
            'Für den Ein-Schalter dieses Yahka-Geräts gibt es keine aktive ioBroker-Datenpunktbindung. Es wurde keine Ziel-ID gefunden; der Einrichtungshinweis belegt daher kein fehlendes Objekt.',
        actionYahkaUnbound:
            'Soll der Schalter einen ioBroker-Datenpunkt abbilden oder steuern, konfiguriere diesen beim Ein-Schalter in Yahka. Ist die fehlende Bindung beabsichtigt, ist keine Reparatur nötig.',
        meaningYahkaTargetUnconfigured:
            'Für diese Yahka-Bindung ist keine brauchbare Ziel-ID konfiguriert. Deshalb konnte Refcheck kein ioBroker-Objekt nachschlagen.',
        actionYahkaTargetUnconfigured:
            'Soll dieses Merkmal einen ioBroker-Datenpunkt verwenden, konfiguriere dessen ID in Yahka. Andernfalls passe das Merkmal an oder deaktiviere es, statt eine Platzhalter-ID einzutragen.',
        location: 'Fundort',
        text2commandGlobalSetting: 'Globale Einstellung',
        aliasTarget: 'Alias-Ziel',
        openScriptObject: 'Skriptobjekt in Admin öffnen',
        openScriptsTab: 'JavaScript-Skripte in Admin öffnen',
        openYahkaSettings: 'Yahka-Einstellungen in Admin öffnen',
        openSourceSettings: 'Quelleneinstellungen in Admin öffnen',
        openFindingObject: 'Objekte in Admin öffnen',
        openVis2Editor: 'vis-2-Editor öffnen',
        openAuraFrontend: 'Aura-Frontend öffnen',
        auraFrontendUnavailable: 'Der Aura-Frontend-Link der ausgewählten Instanz ließ sich nicht sicher auflösen.',
        vis2EditorUnavailable:
            'Der Editor-Link ließ sich nicht eindeutig auflösen. Prüfe die Web- und Host-Konfiguration.',
        close: 'Schließen',
        openFinding: 'Details öffnen',
        loadingMore: 'Weitere werden geladen…',
        allLoaded: 'Alle Befunde geladen',
        selected: 'Ausgewählte Instanz',
        durationSeconds: 's',
        exportFailure: 'Export fehlgeschlagen oder Scan-Ergebnisse haben sich geändert.',
        unknown: 'Unbekannt',
    },
    ru: {
        historySources: 'Source coverage',
        historyOldReasons: 'Reasons were not saved for this scan.',
        historyNoReasons: 'No reason was reported for this source.',
        historyReasoninstanceExcluded: 'Instance excluded in scan settings',
        historyReasonscriptsExcluded: 'Scripts excluded in scan settings',
        historyReasonauraProtected: 'PIN-protected Aura content cannot be scanned',
        historyReasonscriptParse: 'Script could not be parsed; check its syntax',
        historyReasonscriptSize: 'Script exceeds the size limit',
        historyReasonscriptCount: 'Script count exceeds the scan limit',
        historyReasonprotectedScript: 'Protected script cannot be scanned',
        historyReasonlistFailed: 'Could not list instances or source objects',
        historyReasonreadFailed: 'Could not read source data',
        historyReasonlimit: 'A scan limit was reached',
        historyReasoninterrupted: 'Scan was interrupted',
        historyReasonfailed: 'Source scan failed',
        historyReasonincomplete: 'Source data could not be scanned completely',
        historyReasondynamic: 'Dynamic references cannot be verified completely',
        historyReasoninvalid: 'Source configuration contains unsupported or invalid data',
        historyReasonother: 'Other source limitation',
        scanSettings: 'Настройки сканирования',
        scanSettingsHelp:
            'Исключите экземпляры и папки или скрипты JavaScript из поиска проблем. Другие проверки не изменятся.',
        excludeInstance: 'Исключить экземпляр',
        excludeBranch: 'Исключить ветвь',
        saveScanSettings: 'Сохранить настройки',
        scanSettingsSaved: 'Настройки сохранены',
        scanSettingsError: 'Не удалось загрузить или сохранить настройки.',

        title: 'Проверка ссылок',
        subtitle: 'Найдите и отслеживайте повреждённые ссылки в вашей системе ioBroker.',
        targetUsage: 'Пользовательские точки данных',
        referenceSearch: 'Поиск ссылок',
        referenceSearchIntro:
            'Поиск точных ID объектов в сохранённой конфигурации и поддерживаемых статических источниках. Результаты показывают проверенную конфигурацию, а не обращения во время выполнения. Частичное покрытие или отсутствие совпадений не доказывают, что объект не используется.',
        referenceSearchTarget: 'Введите точный ID объекта или префикс…',
        referenceSearchBrowse: 'Обзор объектов…',
        referencePickerUnavailable:
            'Список объектов Admin недоступен. Восстановите подключение к Admin и повторите попытку.',
        referenceSearchType: 'Тип объекта для подсказок',
        referenceSearchRun: 'Найти ссылки',
        referenceSearchNoResults: 'В проверенных данных ссылки не найдены.',
        referenceSearchConfirmed: 'Статическая ссылка',
        referenceSearchUncertain: 'Неуверенное текстовое совпадение',
        referenceSearchGraph: 'Обозреватель зависимостей · известные входящие ссылки',
        referenceSearchZoomIn: 'Увеличить',
        referenceSearchZoomOut: 'Уменьшить',
        referenceSearchZoomFit: 'По ширине',
        referenceSuggestionsLimited: 'Показано не более 20 вариантов ID объектов.',
        referenceSearchTargetMissing: 'Объект с таким ID сейчас не найден.',
        historyCompare: 'Сравнить сканирования',
        historyCompareFrom: 'Предыдущее сканирование',
        historyCompareTo: 'Последующее сканирование',
        historyCompareRun: 'Сравнить выбранные сканирования',
        historyUnchanged: 'Без изменений',
        historyNotVerifiable: 'Нельзя проверить',
        targetUsageIntro:
            'Проверяет сохранённые конфигурации и скрипты, а не доступ во время работы. Частичное покрытие может пропустить совпадения.',
        targetUsageCheck: 'Проверить ссылки',
        targetUsageLoading: 'Проверка ссылок…',
        targetUsageAwaiting: 'Запустите проверку, чтобы увидеть текущие объекты и места ссылок.',
        targetUsageIncompleteSummary: 'Уведомление о частичном покрытии',
        targetUsageIncomplete:
            'Общее покрытие частичное. Статус «Неизвестно» означает возможную неподтверждённую ссылку. Для других элементов без точного совпадения отображается «Ссылка не найдена»; это не доказывает, что они не используются. Частичное покрытие показано отдельно; список найденных ссылок тоже может быть неполным.',
        targetUsageUnsupportedTarget: 'Некоторые ID нельзя найти в тексте скрипта.',
        targetUsageDynamicTargetUsage:
            'Некоторые ID JavaScript/Blockly формируются во время выполнения (например, getState(prefix + name)). Динамический кандидат без конкретной цели остаётся неизвестным, поскольку фактический ID определить нельзя.',
        targetUsageSources: 'Покрытие источников',
        targetUsageStates: 'Объекты состояний',
        targetUsageNotReferenced: 'Ссылка не найдена',
        targetUsageUsed: 'Используется (подтверждено)',
        targetUsageUnknown: 'Неизвестно',
        targetUsageNotReferencedBadge: 'Нет совпадения',
        targetUsageUsedBadge: 'Используется',
        targetUsageUnknownBadge: 'Неясно',
        targetUsageStatus: 'Статус ссылки',
        targetUsageSearch: 'Поиск по ID состояния или месту…',
        targetUsageReview: 'Кандидаты для проверки',
        targetUsagePrevious: 'Назад',
        targetUsageNext: 'Далее',
        targetUsagePage: 'Страница',
        targetUsageNoStates: 'В полученном результате нет объектов состояний.',
        targetUsageNoMatches: 'Нет точек данных, соответствующих выбранному фильтру.',
        targetUsageScanRunning: 'Дождитесь завершения проверки отсутствующих ссылок.',
        targetUsageFailure: 'Не удалось завершить проверку ссылок на объекты.',
        targetUsageMoreLocations: 'других ссылок',
        targetUsageReferenceDetails: 'Ссылки на точку данных',
        targetUsageReferenceSearch: 'Показать в поиске ссылок',
        targetUsageReferenceCount: 'Количество найденных ссылок',
        targetUsageObjectConfiguration: 'Конфигурация объектов',
        targetUsageObjectScanIncomplete:
            'Проверка конфигурации объектов не завершена; некоторые совпадения могут отсутствовать.',
        targetUsageNoReferences: 'В проверенных источниках ссылки не найдены.',
        targetUsageStateListLimit:
            'Список состояний ограничен 100 000 элементами; подсчёты включают только возвращённые элементы.',
        targetUsageManualObjects: 'Вручную созданные пользовательские точки данных',
        referenceIssuesTab: 'Проблемы со ссылками',
        findings: 'Результаты',
        history: 'История',
        historyIntro: 'Просматривайте завершённые сканирования и сравнивайте сохранённые сводки результатов.',
        start: 'Начать сканирование',
        scanning: 'Сканирование выполняется',
        lastScan: 'Последнее сканирование',
        coverage: 'Охват проверки',
        sources: 'Источники',
        integrationSucceeded: 'успешно',
        integrationFailed: 'с ошибкой',
        all: 'Все результаты',
        noReport: 'Запустите первое сканирование, чтобы проверить ссылки в системе.',
        partial: 'Не все источники удалось проверить полностью. Оцените охват проверки перед анализом результатов.',
        empty: 'Нет результатов, соответствующих фильтрам.',
        search: 'Поиск по ID или расположению…',
        source: 'Все источники',
        sourceName: 'Источник',
        aliases: 'Псевдонимы',
        generatedBlockly: 'Сгенерированный код Blockly',
        outcome: 'Все типы результатов',
        outcomeMenuLabel: 'Выберите типы результатов',
        outcomeMenuHint: 'Выберите любое сочетание. Если не выбран ни один тип, будут показаны все результаты.',
        outcomeSelectionClear: 'Все типы результатов',
        status: 'Все статусы',
        active: 'Активные',
        inactive: 'Неактивные',
        stale: 'Устаревшие',
        ignored: 'Игнорируемые',
        missing: 'Цель отсутствует',
        typeConflict: 'Несовпадение типов',
        dynamic: 'Динамическая ссылка',
        unresolved: 'Не удалось определить',
        invalid: 'Недопустимая ссылка',
        aliasWithoutTarget: 'Псевдоним без цели',
        yahkaWithoutBinding: 'Устройство Yahka без привязки к точке данных',
        yahkaWithoutTarget: 'Привязка Yahka без цели',
        complete: 'Полная проверка',
        partialCoverage: 'Частичная проверка',
        notInstalled: 'Не установлено',
        skipped: 'Пропущено',
        error: 'Ошибка',
        found: 'результатов',
        details: 'Подробности результата',
        copy: 'Копировать ID',
        copied: 'ID скопирован в буфер обмена.',
        copyFailed: 'Не удалось скопировать ID. Выделите и скопируйте его вручную из сведений выше.',
        repairAlias: 'Исправить цель псевдонима',
        findingPrimaryActions: 'Исправление и переход',
        findingOtherActions: 'Другие действия',
        findingIgnoreActions: 'Игнорировать',
        findingDestructiveActions: 'Удаление',
        removeAliasObject: 'Удалить объект псевдонима',
        aliasObjectStale: 'Псевдоним или отчёт изменился. Обновите результат и повторите попытку.',
        aliasBatchTitle: 'Проверка удаления псевдонимов',
        aliasBatchSelectOne: 'Выбрать алиас',
        aliasBatchSelectHint:
            'Используйте флажки рядом с подходящими результатами по псевдонимам, чтобы выбрать соответствующие объекты Alias для проверки перед удалением.',
        aliasBatchSelectAll: 'Выбрать до 25 подходящих алиасов по фильтру',
        aliasBatchFirst25Selected: 'Найдено более 25 подходящих алиасов. Выбраны первые 25.',
        aliasBatchClear: 'Сбросить выбор',
        aliasBatchSelected: 'Выбрано псевдонимов',
        aliasBatchPrepare: 'Проверить удаление',
        aliasBatchPreparing: 'Подготовка удаления алиасов…',
        aliasBatchBackupReady: 'Проверенная приватная резервная копия готова',
        aliasBatchBackupPreview: 'Предпросмотр: имитация резервной копии',
        aliasBatchBackupDownload: 'Скачать копию резервной копии',
        aliasBatchBackupFormat: 'Формат импорта JSON из браузера объектов Admin с полными определениями объектов.',
        aliasBatchBackupRetention:
            'Хранится приватно в каталоге данных экземпляра до ручного удаления или удаления данных экземпляра. До 32 копий; автоматической очистки нет.',
        aliasBatchBackupRestore:
            'Восстановление через Admin > Объекты > Импорт. Сохраняются только определения объектов, не значения состояний и история; импорт может восстановить удалённую конфигурацию псевдонима. Перед импортом проверьте его предварительный просмотр: существующий объект с тем же ID может быть перезаписан.',
        aliasBatchCoverageWarning:
            'Покрытие входящих ссылок неполное. Отсутствие найденных ссылок не доказывает безопасность или неиспользование. Удаление может нарушить зависимую конфигурацию.',
        aliasBatchKnownReferences: 'Найденные известные входящие ссылки',
        aliasBatchNoReferences:
            'В проверенной конфигурации точные ссылки не найдены; это не доказывает отсутствие зависимостей.',

        aliasBatchRiskAcknowledgement:
            'Я проверил список ID и ссылки и понимаю, что неполное покрытие может скрыть зависимости.',
        aliasBatchReviewWarning:
            'Перед подтверждением проверьте все ID псевдонимов и целей, резервную копию и предупреждение о покрытии.',
        aliasBatchConfirm: 'Удалить выбранные псевдонимы',
        aliasBatchDeleting: 'Удаление…',
        aliasBatchResult: 'Результаты удаления',
        aliasBatchDeleted: 'Удалён',
        aliasBatchSkipped: 'Пропущен',
        aliasBatchFailed: 'Ошибка',
        aliasBatchReferencesChanged: 'Входящие ссылки изменились. Подготовьте удаление заново.',
        aliasBatchStoppedAfterReferenceChange:
            'Удаление остановлено из-за изменения входящих ссылок. Подготовьте его заново.',
        aliasBatchReferenceCheckFailed: 'Не удалось проверить входящие ссылки. Подготовьте удаление заново.',
        aliasBatchError: 'Не удалось подготовить или подтвердить пакет. Обновите результаты и повторите попытку.',
        aliasBatchSelectLimitExceeded: 'Лимит пакета — 25. Уточните фильтр или выберите меньше видимых результатов.',
        aliasBatchNoEligible: 'В этом фильтре нет подходящих результатов по псевдонимам.',
        aliasObjectForbidden:
            'Admin отклонил запрос. Войдите в Admin как администратор, чтобы использовать действия панели.',
        enumSource: 'Перечисление',
        enumMemberError: 'Ошибка перечисления',
        enumMember: 'Элемент перечисления',
        meaningEnumMemberMissing:
            'Перечисление IoT ссылается на цель, которая больше не существует. Ошибка относится к этому элементу перечисления, а не к устройству IoT.',
        actionEnumMemberMissing:
            'Проверьте ID перечисления и значение элемента. Если устаревшая запись больше не нужна, удалите только этот элемент ниже; Refcheck запросит подтверждение и повторит сканирование.',
        removeEnumMember: 'Удалить устаревший элемент перечисления',
        confirmRemoveEnumMember: 'Удалить именно этот элемент из перечисления? Это действие нельзя отменить.',
        enumMemberRemoving: 'Удаление элемента перечисления…',
        enumMemberSuccess: 'Устаревший элемент перечисления удалён. Запущено новое сканирование.',
        enumMemberStale: 'Отчёт или элемент перечисления изменился. Обновите результат и повторите попытку.',
        enumMemberFailure:
            'Не удалось удалить элемент перечисления. Возможно, он изменился; обновите результат и повторите попытку.',
        aliasPickerTitle: 'Выберите цель псевдонима',
        aliasRepairLoading: 'Загрузка точек данных…',
        aliasRepairSaving: 'Обновление цели псевдонима…',
        aliasRepairSuccess: 'Цель псевдонима обновлена. Запущено новое сканирование.',
        aliasRepairStale: 'Псевдоним или результаты сканирования изменились. Обновите результат и повторите попытку.',
        aliasPickerFailure:
            'Не удалось открыть выбор объектов Admin. Обновите вкладку Refcheck; если ошибка повторится, проверьте консоль браузера на ошибки ресурсов средства выбора.',
        aliasRepairFailure:
            'Не удалось сохранить цель псевдонима. Убедитесь, что цель — существующее состояние, не являющееся псевдонимом, затем обновите страницу и повторите попытку.',
        aliasRepairForbidden:
            'Admin отклонил сохранение. Войдите в Admin как администратор, чтобы использовать действия панели.',
        aliasRepairOffline:
            'Подключение Admin или экземпляр Refcheck недоступны. Обновите Admin и убедитесь, что Refcheck запущен.',
        aliasRepairTargetInvalid:
            'Выбранная цель не является существующим состоянием без псевдонима. Выберите допустимое состояние и повторите попытку.',
        sourceLine: 'Показать строку исходного кода',
        sourceLineReload: 'Обновить строку исходного кода',
        sourceLineTitle: 'Строка исходного кода JavaScript',
        sourceLineNumber: 'Строка',
        sourceLineLoading: 'Загрузка строки исходного кода…',
        sourceLineUnavailable: 'Строка исходного кода недоступна или скрипт изменился после этого сканирования.',
        sourceLineTruncated: 'Показанная строка сокращена.',
        sourceLineBlockly: 'Номера строк Blockly относятся к сгенерированному коду JavaScript.',
        ignore: 'Игнорировать результат',
        unignore: 'Перестать игнорировать',
        export: 'Экспорт JSON',
        retry: 'Повторить',
        incomparable: 'Нет сопоставимого предыдущего сканирования',
        offline: 'Нет доступного экземпляра Refcheck. Включите или запустите его в ioBroker Admin.',
        acl: 'Доступ запрещён. Войдите в Admin как администратор, чтобы использовать действия панели.',
        failed: 'Запрос не выполнен. Повторите попытку.',
        loading: 'Загрузка Refcheck…',
        started: 'Сканирование запущено.',
        already: 'Сканирование уже выполняется.',
        new: 'новых',
        resolved: 'устранено',
        historyEmpty: 'Завершённые сканирования появятся здесь.',
        settings: 'Выберите экземпляр',
        noFindings: 'В этом отчёте нет результатов.',
        scanError: 'При последнем сканировании произошла ошибка.',
        scanSourceFailure: 'Ошибка источника сканирования',
        scanTimeout: 'Время сканирования истекло',
        scanFailed: 'Ошибка сканирования',
        scanStorageFailure: 'Ошибка сохранения результатов',
        download: 'Скачать отчёт',
        instance: 'Экземпляр',
        kind: 'Ссылка',
        usage: 'Использование',
        expected: 'Ожидается',
        actualType: 'Найденный тип',
        guidanceToggle: 'Показать пояснения',
        meaningTitle: 'Что это означает?',
        actionTitle: 'Что можно сделать?',
        meaningMissing:
            'Во время сканирования объект с этим ID не найден. Если эта активная ссылка должна указывать на локальный объект, вероятно, она повреждена.',
        actionMissing:
            'Проверьте ID и указанную выше настройку. Если цель переименовали или удалили, выберите правильный объект или восстановите его. Для намеренно удалённой цели сначала убедитесь, что этот источник поддерживает такие ссылки.',
        meaningTypeConflict:
            'Сканирование обнаружило объект с этим ID, но его фактический тип ioBroker не совпадает ни с одним из ожидаемых типов.',
        actionTypeConflict:
            'Сравните значения «Ожидается» и «Найденный тип». Если ожидаемый тип верен, выберите объект этого типа; если верна цель, проверьте настройку источника и правильность разбора ссылки.',
        meaningDynamic:
            'Эта ссылка формируется во время выполнения или содержит шаблон, который нельзя преобразовать в один фиксированный ID по сохранённой конфигурации. Это подсказка статической проверки, а не автоматическая ошибка и не неудачный поиск объекта.',
        actionDynamic:
            'Если автоматизация или представление работает, менять ничего не нужно. В противном случае проверьте выражение или значение во время выполнения и вручную убедитесь в правильности полученного ID.',
        meaningUnresolved:
            'Refcheck не удалось определить или надёжно проверить локальную цель. Сохранённое значение может быть неполным, неоднозначным или находиться вне проверяемого дерева объектов; это само по себе не доказывает, что ссылка повреждена.',
        actionUnresolved:
            'Проверьте указанную настройку и охват источников. Проверьте намеренные внешние или необязательные ссылки в их источнике. Если нужна локальная цель, укажите явный ID или выберите его и запустите сканирование снова.',
        meaningInvalid:
            'Парсер для этого источника обнаружил недопустимую или неполную конфигурацию ссылки. Результат получен не обычной проверкой существования цели.',
        actionInvalid:
            'Проверьте указанное поле и исправьте его согласно настройкам исходного адаптера. Не создавайте цель только ради исчезновения результата; при наличии следуйте рекомендациям для конкретного источника.',
        javascriptTargetUnconfigured: 'Цель JavaScript не настроена',
        meaningJavascriptTargetUnconfigured:
            'В этом вызове API JavaScript или Blockly не указан ID точки данных, поэтому проверить целевой объект невозможно.',
        actionJavascriptTargetUnconfigured:
            'Укажите нужный ID точки данных в скрипте или блоке Blockly либо удалите вызов, если точка данных не требуется.',
        aliasToAlias: 'Псевдоним указывает на другой псевдоним',
        meaningAliasWithoutTarget:
            'Поле цели псевдонима пусто или содержит непригодное значение. У псевдонима для чтения и записи может отсутствовать только указанное направление; для этой записи нет цели, которую можно проверить.',
        actionAliasWithoutTarget:
            'Настройте нужную цель для направления, указанного в пути (чтение или запись). Если псевдоним не используется, удалите его вместо назначения фиктивной цели.',
        meaningAliasToAlias:
            'Настроенная цель псевдонима сама является другим псевдонимом. Эта проверка не поддерживает цепочки псевдонимов.',
        actionAliasToAlias:
            'Укажите для псевдонима непосредственно нужный объект, не являющийся псевдонимом. Если такая цепочка задана намеренно, проверьте её поддержку в вашей версии контроллера ioBroker.',
        meaningAliasTargetMissing: 'Псевдоним существует, но Refcheck не удалось найти настроенное целевое состояние.',
        actionAliasTargetMissing:
            'Проверьте ID цели. Восстановите отсутствующее состояние или выберите существующее состояние без псевдонима с помощью «Исправить цель псевдонима».',
        meaningYahkaUnbound:
            'У этого переключателя Yahka нет активной привязки к состоянию ioBroker для характеристики On. Целевой ID для проверки отсутствует, поэтому эта подсказка не означает, что объект потерян.',
        actionYahkaUnbound:
            'Если переключатель должен отражать состояние ioBroker или управлять им, настройте для характеристики On это состояние в Yahka. Если привязки намеренно нет, исправления не требуется.',
        meaningYahkaTargetUnconfigured:
            'Для этой привязки Yahka не задан пригодный целевой ID, поэтому Refcheck не смог найти объект ioBroker.',
        actionYahkaTargetUnconfigured:
            'Если для этой характеристики нужно состояние ioBroker, настройте его ID в Yahka. Иначе измените или отключите характеристику, а не задавайте фиктивный ID.',
        location: 'Расположение',
        text2commandGlobalSetting: 'Глобальная настройка',
        aliasTarget: 'Цель псевдонима',
        openScriptObject: 'Открыть объект скрипта в Admin',
        openScriptsTab: 'Открыть вкладку скриптов JavaScript в Admin',
        openYahkaSettings: 'Открыть настройки Yahka в Admin',
        openSourceSettings: 'Открыть настройки источника в Admin',
        openFindingObject: 'Открыть объект с проблемой в Admin',
        openVis2Editor: 'Открыть редактор vis-2',
        openAuraFrontend: 'Открыть фронтенд Aura',
        auraFrontendUnavailable: 'Не удалось безопасно определить ссылку на фронтенд Aura выбранного экземпляра.',
        vis2EditorUnavailable:
            'Не удалось однозначно определить веб-экземпляр для редактора vis-2. Проверьте конфигурацию веб-адаптера и хоста.',
        close: 'Закрыть',
        openFinding: 'Открыть подробности',
        loadingMore: 'Загрузка…',
        allLoaded: 'Все результаты загружены',
        selected: 'Выбранный экземпляр',
        durationSeconds: 'с',
        exportFailure: 'Не удалось завершить экспорт: результаты сканирования изменились или произошла ошибка запроса.',
        unknown: 'Неизвестно',
    },
    pt: {
        historySources: 'Source coverage',
        historyOldReasons: 'Reasons were not saved for this scan.',
        historyNoReasons: 'No reason was reported for this source.',
        historyReasoninstanceExcluded: 'Instance excluded in scan settings',
        historyReasonscriptsExcluded: 'Scripts excluded in scan settings',
        historyReasonauraProtected: 'PIN-protected Aura content cannot be scanned',
        historyReasonscriptParse: 'Script could not be parsed; check its syntax',
        historyReasonscriptSize: 'Script exceeds the size limit',
        historyReasonscriptCount: 'Script count exceeds the scan limit',
        historyReasonprotectedScript: 'Protected script cannot be scanned',
        historyReasonlistFailed: 'Could not list instances or source objects',
        historyReasonreadFailed: 'Could not read source data',
        historyReasonlimit: 'A scan limit was reached',
        historyReasoninterrupted: 'Scan was interrupted',
        historyReasonfailed: 'Source scan failed',
        historyReasonincomplete: 'Source data could not be scanned completely',
        historyReasondynamic: 'Dynamic references cannot be verified completely',
        historyReasoninvalid: 'Source configuration contains unsupported or invalid data',
        historyReasonother: 'Other source limitation',
        scanSettings: 'Configurações de análise',
        scanSettingsHelp:
            'Exclua instâncias e pastas ou scripts JavaScript da análise de problemas. Outras verificações não são afetadas.',
        excludeInstance: 'Excluir instância',
        excludeBranch: 'Excluir ramo',
        saveScanSettings: 'Salvar configurações',
        scanSettingsSaved: 'Configurações salvas',
        scanSettingsError: 'Não foi possível carregar ou salvar as configurações.',

        title: 'Verificação de referências',
        subtitle: 'Encontre e acompanhe referências quebradas em todo o seu sistema ioBroker.',
        targetUsage: 'Pontos de dados personalizados',
        referenceSearch: 'Pesquisa de referências',
        referenceSearchIntro:
            'Pesquise IDs exatos de objetos em configurações armazenadas e fontes estáticas compatíveis. Os resultados mostram a configuração inspecionada, não o acesso em tempo de execução. Cobertura parcial ou ausência de resultados não prova que um objeto não é usado.',
        referenceSearchTarget: 'Insira um ID de objeto exato ou prefixo…',
        referenceSearchBrowse: 'Procurar objetos…',
        referencePickerUnavailable:
            'A lista de objetos do Admin não está disponível. Restabeleça a ligação ao Admin e tente novamente.',
        referenceSearchType: 'Tipo de objeto das sugestões',
        referenceSearchRun: 'Pesquisar referências',
        referenceSearchNoResults: 'Nenhuma referência correspondente foi encontrada nos dados inspecionados.',
        referenceSearchConfirmed: 'Referência estática',
        referenceSearchUncertain: 'Correspondência de texto incerta',
        referenceSearchGraph: 'Explorador de dependências · referências recebidas conhecidas',
        referenceSearchZoomIn: 'Ampliar',
        referenceSearchZoomOut: 'Reduzir',
        referenceSearchZoomFit: 'Ajustar largura',
        referenceSuggestionsLimited: 'São apresentadas no máximo 20 sugestões de IDs de objetos.',
        referenceSearchTargetMissing: 'Este ID de objeto não corresponde atualmente a um objeto.',
        historyCompare: 'Comparar verificações',
        historyCompareFrom: 'Verificação anterior',
        historyCompareTo: 'Verificação posterior',
        historyCompareRun: 'Comparar verificações selecionadas',
        historyUnchanged: 'Sem alterações',
        historyNotVerifiable: 'Não verificável',
        targetUsageIntro:
            'Verifica referências em configurações e scripts. A cobertura parcial pode omitir resultados.',
        targetUsageCheck: 'Verificar referências',
        targetUsageLoading: 'A verificar referências…',
        targetUsageAwaiting: 'Execute uma verificação para ver os objetos atuais e a localização das referências.',
        targetUsageIncompleteSummary: 'Aviso de cobertura parcial',
        targetUsageIncomplete:
            'A cobertura geral é parcial. “Desconhecido” indica uma possível referência não confirmada. Os demais itens sem correspondência exata são mostrados como “Nenhuma referência encontrada”; isso não prova que estejam sem uso. A cobertura parcial é mostrada separadamente; as referências listadas também podem estar incompletas.',
        targetUsageUnsupportedTarget: 'Alguns IDs não podem ser pesquisados no texto do script.',
        targetUsageDynamicTargetUsage:
            'Alguns IDs JavaScript/Blockly são construídos durante a execução (por exemplo, getState(prefix + name)). Um candidato dinâmico sem destino concreto permanece desconhecido, pois o ID real não pode ser determinado.',
        targetUsageSources: 'Cobertura das fontes',
        targetUsageStates: 'Estados',
        targetUsageNotReferenced: 'Nenhuma referência encontrada',
        targetUsageUsed: 'Referenciado (confirmado)',
        targetUsageUnknown: 'Desconhecido',
        targetUsageNotReferencedBadge: 'Sem correspondência',
        targetUsageUsedBadge: 'Usado',
        targetUsageUnknownBadge: 'Incerto',
        targetUsageStatus: 'Estado da referência',
        targetUsageSearch: 'Pesquisar ID do estado ou localização…',
        targetUsageReview: 'Casos para revisão',
        targetUsagePrevious: 'Anterior',
        targetUsageNext: 'Seguinte',
        targetUsagePage: 'Página',
        targetUsageNoStates: 'Não existem estados no resultado devolvido.',
        targetUsageNoMatches: 'Nenhum ponto de dados corresponde ao filtro selecionado.',
        targetUsageScanRunning: 'Aguarde que a verificação de referências em falta termine.',
        targetUsageFailure: 'Não foi possível concluir a verificação de referências.',
        targetUsageMoreLocations: 'mais referências',
        targetUsageReferenceDetails: 'Referências do ponto de dados',
        targetUsageReferenceSearch: 'Mostrar na pesquisa de referências',
        targetUsageReferenceCount: 'Número de referências encontradas',
        targetUsageObjectConfiguration: 'Configuração de objetos',
        targetUsageObjectScanIncomplete:
            'A verificação da configuração dos objetos está incompleta; podem faltar correspondências.',
        targetUsageNoReferences: 'Não foram encontradas referências nas fontes verificadas.',
        targetUsageStateListLimit:
            'A lista de estados foi limitada a 100.000 itens; as contagens incluem apenas os itens devolvidos.',
        targetUsageManualObjects: 'Pontos de dados personalizados criados manualmente',
        referenceIssuesTab: 'Problemas de referência',
        findings: 'Resultados',
        history: 'Histórico',
        historyIntro: 'Consulte as análises concluídas e compare os resumos guardados dos resultados.',
        start: 'Iniciar análise',
        scanning: 'Análise em curso',
        lastScan: 'Última análise',
        coverage: 'Cobertura',
        sources: 'Fontes',
        integrationSucceeded: 'concluídas',
        integrationFailed: 'com falha',
        all: 'Ver todos os resultados',
        noReport: 'Inicie a primeira análise para ver a integridade das referências do sistema.',
        partial:
            'Não foi possível verificar algumas fontes por completo. Reveja a cobertura antes de interpretar os resultados.',
        empty: 'Nenhum resultado corresponde a estes filtros.',
        search: 'Pesquisar ID ou localização…',
        source: 'Todas as fontes',
        sourceName: 'Fonte',
        aliases: 'Aliases',
        generatedBlockly: 'Código Blockly gerado',
        outcome: 'Todos os tipos de resultado',
        outcomeMenuLabel: 'Escolher tipos de resultado',
        outcomeMenuHint: 'Selecione qualquer combinação. Sem tipos selecionados, são apresentados todos os resultados.',
        outcomeSelectionClear: 'Todos os tipos de resultado',
        status: 'Todos os estados',
        active: 'Ativo',
        inactive: 'Inativo',
        stale: 'Desatualizado',
        ignored: 'Ignorado',
        missing: 'Destino em falta',
        typeConflict: 'Conflito de tipo',
        dynamic: 'Referência dinâmica',
        unresolved: 'Não resolvido',
        invalid: 'Referência inválida',
        aliasWithoutTarget: 'Alias sem destino',
        yahkaWithoutBinding: 'Dispositivo Yahka sem ligação a um ponto de dados',
        yahkaWithoutTarget: 'Ligação Yahka sem destino',
        complete: 'Completa',
        partialCoverage: 'Parcial',
        notInstalled: 'Não instalado',
        skipped: 'Ignorado',
        error: 'Erro',
        found: 'resultados',
        details: 'Detalhes do resultado',
        copy: 'Copiar ID',
        copied: 'ID copiado para a área de transferência.',
        copyFailed: 'Não foi possível copiar o ID. Selecione-o e copie-o manualmente nos detalhes acima.',
        repairAlias: 'Corrigir destino do alias',
        findingPrimaryActions: 'Corrigir ou abrir',
        findingOtherActions: 'Outras ações',
        findingIgnoreActions: 'Ignorar',
        findingDestructiveActions: 'Ações destrutivas',
        removeAliasObject: 'Eliminar objeto de alias',
        aliasObjectStale: 'O alias ou o relatório foi alterado. Atualize o resultado e tente novamente.',
        aliasBatchTitle: 'Rever eliminação de aliases',
        aliasBatchSelectOne: 'Selecionar alias',
        aliasBatchSelectHint:
            'Use as caixas ao lado dos resultados elegíveis de aliases para selecionar os objetos Alias correspondentes para revisão da exclusão.',
        aliasBatchSelectAll: 'Selecionar até 25 aliases elegíveis no filtro',
        aliasBatchFirst25Selected:
            'Mais de 25 aliases elegíveis correspondem ao filtro. Os primeiros 25 foram selecionados.',
        aliasBatchClear: 'Limpar seleção',
        aliasBatchSelected: 'Aliases selecionados',
        aliasBatchPrepare: 'Rever eliminação',
        aliasBatchPreparing: 'A preparar eliminação de aliases…',
        aliasBatchBackupReady: 'Cópia de segurança privada verificada pronta',
        aliasBatchBackupPreview: 'Pré-visualização: cópia de segurança simulada',
        aliasBatchBackupDownload: 'Transferir cópia de segurança',
        aliasBatchBackupFormat:
            'Formato de importação JSON do navegador de objetos do Admin, com definições completas dos objetos.',
        aliasBatchBackupRetention:
            'Guardada em privado na pasta de dados da instância até ser removida manualmente ou os dados da instância serem eliminados. Máximo de 32 cópias; sem limpeza automática.',
        aliasBatchBackupRestore:
            'Restaure através de Admin > Objetos > Importar. Inclui apenas definições de objetos, não valores/histórico de estados, e pode recriar a configuração do alias que motivou a eliminação. Antes, reveja a pré-visualização de importação do Admin: um objeto existente com o mesmo ID pode ser substituído.',
        aliasBatchCoverageWarning:
            'A cobertura das referências recebidas é incompleta. A ausência de resultados não prova segurança nem falta de utilização. A eliminação pode afetar configurações dependentes.',
        aliasBatchKnownReferences: 'Referências recebidas conhecidas',
        aliasBatchNoReferences:
            'Não foram encontradas referências exatas na configuração inspecionada; isto não prova que não existam dependências.',

        aliasBatchRiskAcknowledgement:
            'Revisei os IDs e referências e compreendo que a cobertura incompleta pode ocultar dependências.',
        aliasBatchReviewWarning:
            'Antes de confirmar, reveja todos os IDs de alias/destino, a cópia verificada e o aviso de cobertura.',
        aliasBatchConfirm: 'Eliminar aliases selecionados',
        aliasBatchDeleting: 'A eliminar…',
        aliasBatchResult: 'Resultados da eliminação',
        aliasBatchDeleted: 'Eliminado',
        aliasBatchSkipped: 'Ignorado',
        aliasBatchFailed: 'Falhou',
        aliasBatchReferencesChanged: 'As referências de entrada mudaram. Prepare a eliminação novamente.',
        aliasBatchStoppedAfterReferenceChange:
            'A eliminação foi interrompida porque as referências de entrada mudaram. Prepare-a novamente.',
        aliasBatchReferenceCheckFailed:
            'Não foi possível verificar as referências de entrada. Prepare a eliminação novamente.',
        aliasBatchError: 'Não foi possível preparar ou confirmar o lote. Atualize os resultados e tente novamente.',
        aliasBatchSelectLimitExceeded:
            'O limite do lote é 25. Restrinja o filtro ou selecione menos resultados visíveis.',
        aliasBatchNoEligible: 'Este filtro não contém resultados elegíveis de aliases.',
        aliasObjectForbidden:
            'O Admin recusou o pedido. Inicie sessão no Admin como administrador para usar as ações do painel.',
        enumSource: 'Enumeração',
        enumMemberError: 'Erro de enumeração',
        enumMember: 'Membro da enumeração',
        meaningEnumMemberMissing:
            'A enumeração do IoT referencia um destino que já não existe. O erro está neste membro da enumeração, não num dispositivo IoT.',
        actionEnumMemberMissing:
            'Verifique o ID da enumeração e o valor do membro. Se esta entrada obsoleta já não for necessária, remova apenas este membro abaixo; o Refcheck pedirá confirmação e fará uma nova análise.',
        removeEnumMember: 'Remover membro obsoleto da enumeração',
        confirmRemoveEnumMember: 'Remover exatamente este membro da enumeração? Esta ação não pode ser anulada.',
        enumMemberRemoving: 'A remover membro da enumeração…',
        enumMemberSuccess: 'Membro obsoleto removido. Foi iniciada uma nova análise.',
        enumMemberStale: 'O relatório ou o membro da enumeração foi alterado. Atualize o resultado e tente novamente.',
        enumMemberFailure:
            'Não foi possível remover este membro da enumeração. Pode ter sido alterado; atualize o resultado e tente novamente.',
        aliasPickerTitle: 'Selecionar destino do alias',
        aliasRepairLoading: 'A carregar pontos de dados…',
        aliasRepairSaving: 'A atualizar destino do alias…',
        aliasRepairSuccess: 'Destino do alias atualizado. Foi iniciada uma nova análise.',
        aliasRepairStale: 'O alias ou a análise foi alterado. Atualize o resultado e tente novamente.',
        aliasPickerFailure:
            'Não foi possível abrir o seletor de objetos do Admin. Atualize o separador Refcheck; se o problema persistir, verifique na consola do navegador erros dos recursos do seletor.',
        aliasRepairFailure:
            'Não foi possível guardar o destino do alias. Confirme que o destino é um estado existente que não seja um alias e, em seguida, atualize e tente novamente.',
        aliasRepairForbidden:
            'O Admin recusou a gravação. Inicie sessão no Admin como administrador para usar as ações do painel.',
        aliasRepairOffline:
            'A ligação ao Admin ou a instância Refcheck está indisponível. Atualize o Admin e confirme que o Refcheck está em execução.',
        aliasRepairTargetInvalid:
            'O destino selecionado não é um estado existente sem alias. Escolha um estado válido e tente novamente.',
        sourceLine: 'Mostrar linha de código-fonte',
        sourceLineReload: 'Atualizar linha de código-fonte',
        sourceLineTitle: 'Linha de código-fonte JavaScript',
        sourceLineNumber: 'Linha',
        sourceLineLoading: 'A carregar linha de código-fonte…',
        sourceLineUnavailable:
            'A linha de código-fonte não está disponível ou o script foi alterado após esta análise.',
        sourceLineTruncated: 'A linha apresentada está abreviada.',
        sourceLineBlockly: 'Os números de linha do Blockly referem-se ao código JavaScript gerado.',
        ignore: 'Ignorar resultado',
        unignore: 'Deixar de ignorar',
        export: 'Exportar JSON',
        retry: 'Tentar novamente',
        incomparable: 'Não existe uma análise anterior comparável',
        offline: 'Não está disponível nenhuma instância Refcheck. Ative ou inicie a instância no ioBroker Admin.',
        acl: 'Acesso negado. Inicie sessão no Admin como administrador para usar as ações do painel.',
        failed: 'O pedido falhou. Tente novamente.',
        loading: 'A carregar Refcheck…',
        started: 'Análise iniciada.',
        already: 'Já existe uma análise em curso.',
        new: 'novos',
        resolved: 'resolvidos',
        historyEmpty: 'As análises concluídas serão apresentadas aqui.',
        settings: 'Escolher uma instância',
        noFindings: 'Não há resultados neste relatório.',
        scanError: 'A última análise comunicou um erro.',
        scanSourceFailure: 'Falha na fonte da análise',
        scanTimeout: 'Tempo da análise esgotado',
        scanFailed: 'Falha na análise',
        scanStorageFailure: 'Falha ao guardar resultados',
        download: 'Transferir relatório',
        instance: 'Instância',
        kind: 'Referência',
        usage: 'Utilização',
        expected: 'Esperado',
        actualType: 'Tipo encontrado',
        guidanceToggle: 'Mostrar orientações',
        meaningTitle: 'O que significa isto?',
        actionTitle: 'O que posso fazer?',
        meaningMissing:
            'A análise não encontrou nenhum objeto com este ID. Se esta referência ativa deveria apontar para um objeto local, é provável que esteja quebrada.',
        actionMissing:
            'Verifique o ID e a definição indicados acima. Se o destino foi renomeado ou removido, selecione o objeto correto ou restaure-o. Para um destino remoto intencional, confirme primeiro se esta fonte suporta referências remotas.',
        meaningTypeConflict:
            'A análise encontrou um objeto com este ID, mas o tipo real do objeto ioBroker não corresponde a nenhum dos tipos esperados.',
        actionTypeConflict:
            'Compare Esperado com Tipo encontrado. Se o tipo esperado estiver correto, escolha um objeto desse tipo; se o destino estiver correto, verifique se a definição da fonte ou a referência foi interpretada corretamente.',
        meaningDynamic:
            'Esta referência é construída durante a execução ou contém um marcador que não pode ser reduzido a um ID fixo a partir da configuração guardada. É uma indicação da verificação estática, não um erro automático nem uma pesquisa de objeto falhada.',
        actionDynamic:
            'Se a automatização ou a vista funcionar, talvez não seja necessário alterar nada. Caso contrário, inspecione a expressão ou o valor em execução e confirme manualmente o ID resultante.',
        meaningUnresolved:
            'O Refcheck não conseguiu determinar nem verificar com confiança um destino local. O valor guardado pode estar incompleto, ser incerto ou estar fora da árvore de objetos verificada; isto, por si só, não prova que a referência esteja quebrada.',
        actionUnresolved:
            'Reveja a definição indicada e a cobertura da fonte. Confirme na origem as referências remotas ou opcionais intencionais. Se for necessário um destino local, indique ou selecione um ID explícito e execute novamente a análise.',
        meaningInvalid:
            'O analisador específico da fonte identificou uma configuração de referência inválida ou incompleta. Este resultado não foi classificado por uma pesquisa normal de existência do destino.',
        actionInvalid:
            'Inspecione o campo indicado e corrija-o de acordo com a configuração do adaptador de origem. Não crie um destino apenas para eliminar este resultado; siga as orientações específicas da fonte, se disponíveis.',
        javascriptTargetUnconfigured: 'Destino JavaScript não configurado',
        meaningJavascriptTargetUnconfigured:
            'Esta chamada da API JavaScript ou Blockly não tem um ID explícito de ponto de dados, pelo que não existe um destino para verificar.',
        actionJavascriptTargetUnconfigured:
            'Introduza o ID pretendido do ponto de dados no script ou bloco Blockly, ou remova a chamada se não precisar de um destino.',
        aliasToAlias: 'O alias aponta para outro alias',
        meaningAliasWithoutTarget:
            'O campo de destino do alias apresentado está vazio ou é inutilizável. Num alias de leitura/escrita, pode faltar apenas a direção indicada; não há um destino utilizável para verificar nesta entrada.',
        actionAliasWithoutTarget:
            'Configure o destino pretendido para a direção indicada no caminho (leitura ou escrita). Se o alias não for utilizado, remova-o em vez de lhe atribuir um destino fictício.',
        meaningAliasToAlias:
            'O destino configurado do alias é, por sua vez, outro alias. Esta verificação não suporta ligações entre aliases.',
        actionAliasToAlias:
            'Aponte o alias diretamente para o objeto pretendido que não seja um alias. Se a cadeia for intencional, confirme se é suportada pela versão do controlador ioBroker que utiliza.',
        meaningAliasTargetMissing: 'O alias existe, mas o Refcheck não encontrou o estado de destino configurado.',
        actionAliasTargetMissing:
            'Verifique o ID do destino. Restaure o estado em falta ou utilize «Corrigir destino do alias» para selecionar um estado existente sem alias.',
        meaningYahkaUnbound:
            'Este interruptor Yahka não tem uma ligação ativa a um estado ioBroker para a característica On. Não havia ID de destino para verificar, pelo que esta indicação de configuração não prova que exista um objeto em falta.',
        actionYahkaUnbound:
            'Se o interruptor deve refletir ou controlar um estado ioBroker, configure esse estado para a característica On no Yahka. Se não tiver ligação intencionalmente, não é necessária qualquer correção.',
        meaningYahkaTargetUnconfigured:
            'Esta ligação Yahka não tem um ID de destino utilizável, pelo que o Refcheck não pôde procurar um objeto ioBroker.',
        actionYahkaTargetUnconfigured:
            'Se esta característica deve utilizar um estado ioBroker, configure o respetivo ID no Yahka. Caso contrário, ajuste ou desative a característica em vez de introduzir um ID fictício.',
        location: 'Localização',
        text2commandGlobalSetting: 'Configuração global',
        aliasTarget: 'Destino do alias',
        openScriptObject: 'Abrir objeto do script no Admin',
        openScriptsTab: 'Abrir a aba de scripts JavaScript no Admin',
        openYahkaSettings: 'Abrir configurações do Yahka no Admin',
        openSourceSettings: 'Abrir configurações da origem no Admin',
        openFindingObject: 'Abrir o objeto do problema no Admin',
        openVis2Editor: 'Abrir o editor vis-2',
        openAuraFrontend: 'Abrir o frontend do Aura',
        auraFrontendUnavailable:
            'Não foi possível resolver com segurança o link do frontend da instância Aura selecionada.',
        vis2EditorUnavailable:
            'Não foi possível determinar uma instância web única para o editor vis-2. Verifique a configuração do adaptador web e do host.',
        close: 'Fechar',
        openFinding: 'Abrir detalhes',
        loadingMore: 'A carregar mais…',
        allLoaded: 'Todos os resultados foram carregados',
        selected: 'Instância selecionada',
        durationSeconds: 's',
        exportFailure:
            'Não foi possível concluir a exportação porque os resultados da análise foram alterados ou ocorreu uma falha no pedido.',
        unknown: 'Desconhecido',
    },
    nl: {
        historySources: 'Source coverage',
        historyOldReasons: 'Reasons were not saved for this scan.',
        historyNoReasons: 'No reason was reported for this source.',
        historyReasoninstanceExcluded: 'Instance excluded in scan settings',
        historyReasonscriptsExcluded: 'Scripts excluded in scan settings',
        historyReasonauraProtected: 'PIN-protected Aura content cannot be scanned',
        historyReasonscriptParse: 'Script could not be parsed; check its syntax',
        historyReasonscriptSize: 'Script exceeds the size limit',
        historyReasonscriptCount: 'Script count exceeds the scan limit',
        historyReasonprotectedScript: 'Protected script cannot be scanned',
        historyReasonlistFailed: 'Could not list instances or source objects',
        historyReasonreadFailed: 'Could not read source data',
        historyReasonlimit: 'A scan limit was reached',
        historyReasoninterrupted: 'Scan was interrupted',
        historyReasonfailed: 'Source scan failed',
        historyReasonincomplete: 'Source data could not be scanned completely',
        historyReasondynamic: 'Dynamic references cannot be verified completely',
        historyReasoninvalid: 'Source configuration contains unsupported or invalid data',
        historyReasonother: 'Other source limitation',
        scanSettings: 'Scaninstellingen',
        scanSettingsHelp:
            'Sluit instanties en JavaScript-mappen of scripts uit van de probleemanalyse. Andere controles blijven ongewijzigd.',
        excludeInstance: 'Instantie uitsluiten',
        excludeBranch: 'Tak uitsluiten',
        saveScanSettings: 'Instellingen opslaan',
        scanSettingsSaved: 'Instellingen opgeslagen',
        scanSettingsError: 'Instellingen konden niet worden geladen of opgeslagen.',

        title: 'Referentiecontrole',
        subtitle: 'Vind en volg defecte verwijzingen in uw ioBroker-systeem.',
        targetUsage: 'Aangepaste gegevenspunten',
        referenceSearch: 'Referenties zoeken',
        referenceSearchIntro:
            'Zoek exacte object-ID’s in opgeslagen configuratie en ondersteunde statische bronnen. Resultaten tonen onderzochte configuratie, geen runtimegebruik. Gedeeltelijke dekking of geen treffers bewijst niet dat een object ongebruikt is.',
        referenceSearchTarget: 'Voer een exacte object-ID of prefix in…',
        referenceSearchBrowse: 'Objecten doorzoeken…',
        referencePickerUnavailable:
            'De Admin-objectenlijst is niet beschikbaar. Herstel de verbinding met Admin en probeer het opnieuw.',
        referenceSearchType: 'Objecttype voor suggesties',
        referenceSearchRun: 'Referenties zoeken',
        referenceSearchNoResults: 'Geen overeenkomende referenties gevonden in de onderzochte gegevens.',
        referenceSearchConfirmed: 'Statische referentie',
        referenceSearchUncertain: 'Onzekere teksttreffer',
        referenceSearchGraph: 'Dependency Explorer · bekende inkomende referenties',
        referenceSearchZoomIn: 'Inzoomen',
        referenceSearchZoomOut: 'Uitzoomen',
        referenceSearchZoomFit: 'Breedte passend maken',
        referenceSuggestionsLimited: 'Er worden maximaal 20 object-ID-suggesties getoond.',
        referenceSearchTargetMissing: 'Deze object-ID verwijst momenteel niet naar een object.',
        historyCompare: 'Scans vergelijken',
        historyCompareFrom: 'Eerdere scan',
        historyCompareTo: 'Latere scan',
        historyCompareRun: 'Geselecteerde scans vergelijken',
        historyUnchanged: 'Ongewijzigd',
        historyNotVerifiable: 'Niet verifieerbaar',
        targetUsageIntro:
            'Controleert configuraties en scripts op verwijzingen. Bij gedeeltelijke dekking kunnen treffers ontbreken.',
        targetUsageCheck: 'Referenties controleren',
        targetUsageLoading: 'Referenties controleren…',
        targetUsageAwaiting: 'Start een controle om de huidige objecten en locaties van verwijzingen te bekijken.',
        targetUsageIncompleteSummary: 'Melding over gedeeltelijke dekking',
        targetUsageIncomplete:
            'De totale dekking is gedeeltelijk. “Onbekend” duidt op een mogelijke, niet bevestigde verwijzing. Andere items zonder exacte overeenkomst worden getoond als “Geen verwijzing gevonden”; dit bewijst niet dat ze ongebruikt zijn. Gedeeltelijke dekking wordt apart getoond; ook de getoonde verwijzingen kunnen onvolledig zijn.',
        targetUsageUnsupportedTarget: 'Sommige doel-ID’s kunnen niet in scripttekst worden gezocht.',
        targetUsageDynamicTargetUsage:
            'Sommige JavaScript-/Blockly-ID’s worden tijdens runtime samengesteld (bijvoorbeeld getState(prefix + name)). Een dynamische kandidaat zonder concreet doel blijft onbekend omdat de werkelijke ID niet kan worden bepaald.',
        targetUsageSources: 'Brondekking',
        targetUsageStates: 'Statusobjecten',
        targetUsageNotReferenced: 'Geen verwijzing gevonden',
        targetUsageUsed: 'Gevonden (bevestigd)',
        targetUsageUnknown: 'Onbekend',
        targetUsageNotReferencedBadge: 'Geen treffer',
        targetUsageUsedBadge: 'Gebruikt',
        targetUsageUnknownBadge: 'Onzeker',
        targetUsageStatus: 'Referentiestatus',
        targetUsageSearch: 'Zoek status-ID of locatie…',
        targetUsageReview: 'Te beoordelen gevallen',
        targetUsagePrevious: 'Vorige',
        targetUsageNext: 'Volgende',
        targetUsagePage: 'Pagina',
        targetUsageNoStates: 'Er zijn geen statusobjecten in het resultaat.',
        targetUsageNoMatches: 'Geen gegevenspunten voldoen aan het geselecteerde filter.',
        targetUsageScanRunning: 'Wacht tot de controle op ontbrekende verwijzingen is voltooid.',
        targetUsageFailure: 'De controle van doelverwijzingen kon niet worden voltooid.',
        targetUsageMoreLocations: 'meer verwijzingen',
        targetUsageReferenceDetails: 'Verwijzingen naar gegevenspunt',
        targetUsageReferenceSearch: 'Tonen in referentiezoekopdracht',
        targetUsageReferenceCount: 'Aantal gevonden verwijzingen',
        targetUsageObjectConfiguration: 'Objectconfiguratie',
        targetUsageObjectScanIncomplete:
            'De controle van objectconfiguratie is onvolledig; sommige treffers kunnen ontbreken.',
        targetUsageNoReferences: 'Er zijn geen verwijzingen gevonden in de gecontroleerde bronnen.',
        targetUsageStateListLimit:
            'De lijst met statusobjecten is beperkt tot 100.000 items; de telling omvat alleen geretourneerde items.',
        targetUsageManualObjects: 'Handmatig aangemaakte aangepaste gegevenspunten',
        referenceIssuesTab: 'Referentieproblemen',
        findings: 'Bevindingen',
        history: 'Geschiedenis',
        historyIntro: 'Bekijk voltooide scans en vergelijk opgeslagen samenvattingen van bevindingen.',
        start: 'Scan starten',
        scanning: 'Scan wordt uitgevoerd',
        lastScan: 'Laatste scan',
        coverage: 'Dekking',
        sources: 'Bronnen',
        integrationSucceeded: 'geslaagd',
        integrationFailed: 'mislukt',
        all: 'Alle bevindingen bekijken',
        noReport: 'Voer de eerste scan uit om de status van verwijzingen in uw systeem te bekijken.',
        partial:
            'Sommige bronnen konden niet volledig worden gecontroleerd. Bekijk de dekking voordat u de resultaten beoordeelt.',
        empty: 'Geen bevindingen voldoen aan deze filters.',
        search: 'Zoek op ID of locatie…',
        source: 'Alle bronnen',
        sourceName: 'Bron',
        aliases: 'Aliassen',
        generatedBlockly: 'Gegenereerde Blockly-code',
        outcome: 'Alle bevindingstypen',
        outcomeMenuLabel: 'Bevindingstypen kiezen',
        outcomeMenuHint:
            'Selecteer een willekeurige combinatie. Zonder geselecteerde typen worden alle bevindingen getoond.',
        outcomeSelectionClear: 'Alle bevindingstypen',
        status: 'Alle statussen',
        active: 'Actief',
        inactive: 'Inactief',
        stale: 'Verouderd',
        ignored: 'Genegeerd',
        missing: 'Doel ontbreekt',
        typeConflict: 'Typeconflict',
        dynamic: 'Dynamische verwijzing',
        unresolved: 'Niet vastgesteld',
        invalid: 'Ongeldige verwijzing',
        aliasWithoutTarget: 'Alias zonder doel',
        yahkaWithoutBinding: 'Yahka-apparaat zonder gegevenspuntkoppeling',
        yahkaWithoutTarget: 'Yahka-koppeling zonder doel',
        complete: 'Volledig',
        partialCoverage: 'Gedeeltelijk',
        notInstalled: 'Niet geïnstalleerd',
        skipped: 'Overgeslagen',
        error: 'Fout',
        found: 'bevindingen',
        details: 'Details van bevinding',
        copy: 'ID kopiëren',
        copied: 'ID naar het klembord gekopieerd.',
        copyFailed:
            'Het ID kon niet worden gekopieerd. Selecteer en kopieer het handmatig uit de bovenstaande details.',
        repairAlias: 'Aliasdoel herstellen',
        findingPrimaryActions: 'Herstellen of openen',
        findingOtherActions: 'Overige acties',
        findingIgnoreActions: 'Negeren',
        findingDestructiveActions: 'Verwijderen',
        removeAliasObject: 'Aliasobject verwijderen',
        aliasObjectStale: 'Het alias of rapport is gewijzigd. Vernieuw de bevinding en probeer het opnieuw.',
        aliasBatchTitle: 'Verwijdering van aliassen controleren',
        aliasBatchSelectOne: 'Alias selecteren',
        aliasBatchSelectHint:
            'Gebruik de selectievakjes naast geschikte aliasbevindingen om de bijbehorende Alias-objecten te selecteren voor verwijderingscontrole.',
        aliasBatchSelectAll: 'Maximaal 25 geschikte aliassen in het filter selecteren',
        aliasBatchFirst25Selected:
            'Meer dan 25 geschikte aliassen voldoen aan het filter. De eerste 25 zijn geselecteerd.',
        aliasBatchClear: 'Selectie wissen',
        aliasBatchSelected: 'Geselecteerde aliassen',
        aliasBatchPrepare: 'Verwijdering controleren',
        aliasBatchPreparing: 'Aliasverwijdering voorbereiden…',
        aliasBatchBackupReady: 'Geverifieerde privéback-up is gereed',
        aliasBatchBackupPreview: 'Voorbeeld: gesimuleerde back-up',
        aliasBatchBackupDownload: 'Back-upkopie downloaden',
        aliasBatchBackupFormat: 'JSON-importformaat voor de Admin-objectbrowser met volledige objectdefinities.',
        aliasBatchBackupRetention:
            'Privé opgeslagen in de instantiemap totdat deze handmatig of samen met de instancedata wordt verwijderd. Maximaal 32 back-ups; geen automatische opschoning.',
        aliasBatchBackupRestore:
            'Herstel via Admin > Objecten > Importeren. Alleen objectdefinities worden hersteld, geen state-/historiewaarden; de verwijderde aliasconfiguratie kan terugkeren. Controleer eerst het importvoorbeeld in Admin: een bestaand object met dezelfde ID kan worden overschreven.',
        aliasBatchCoverageWarning:
            'De dekking van inkomende verwijzingen is onvolledig. Geen treffers bewijzen niet dat verwijderen veilig is of dat het object ongebruikt is. Verwijderen kan afhankelijke configuratie verbreken.',
        aliasBatchKnownReferences: 'Bekende inkomende verwijzingen',
        aliasBatchNoReferences:
            'Geen exacte verwijzingen gevonden in de onderzochte configuratie; dit bewijst niet dat er geen afhankelijkheden zijn.',

        aliasBatchRiskAcknowledgement:
            'Ik heb de ID’s en verwijzingen bekeken en begrijp dat onvolledige dekking afhankelijkheden kan missen.',
        aliasBatchReviewWarning:
            'Controleer vóór bevestiging alle alias-/doel-ID’s, de geverifieerde back-up en de dekkingswaarschuwing.',
        aliasBatchConfirm: 'Geselecteerde aliassen verwijderen',
        aliasBatchDeleting: 'Verwijderen…',
        aliasBatchResult: 'Verwijderresultaten',
        aliasBatchDeleted: 'Verwijderd',
        aliasBatchSkipped: 'Overgeslagen',
        aliasBatchFailed: 'Mislukt',
        aliasBatchReferencesChanged: 'Inkomende verwijzingen zijn gewijzigd. Bereid de verwijdering opnieuw voor.',
        aliasBatchStoppedAfterReferenceChange:
            'Verwijderen is gestopt omdat inkomende verwijzingen zijn gewijzigd. Bereid dit opnieuw voor.',
        aliasBatchReferenceCheckFailed:
            'Inkomende verwijzingen konden niet worden gecontroleerd. Bereid de verwijdering opnieuw voor.',
        aliasBatchError:
            'De batch kon niet worden voorbereid of bevestigd. Vernieuw de bevindingen en probeer het opnieuw.',
        aliasBatchSelectLimitExceeded:
            'De batchlimiet is 25. Verfijn het filter of selecteer minder zichtbare meldingen.',
        aliasBatchNoEligible: 'Dit filter bevat geen geschikte aliasbevindingen.',
        aliasObjectForbidden:
            'Admin heeft het verzoek geweigerd. Meld je bij Admin aan als beheerder om dashboardacties te gebruiken.',
        enumSource: 'Enum',
        enumMemberError: 'Enum-fout',
        enumMember: 'Enum-lid',
        meaningEnumMemberMissing:
            'De IoT-enum verwijst naar een doel dat niet meer bestaat. De fout zit in dit enum-lid, niet in een IoT-apparaat.',
        actionEnumMemberMissing:
            'Controleer de enum-ID en de waarde van het lid. Is deze verouderde vermelding niet meer nodig, verwijder dan hieronder alleen dit lid; Refcheck vraagt om bevestiging en scant opnieuw.',
        removeEnumMember: 'Verouderd enum-lid verwijderen',
        confirmRemoveEnumMember: 'Precies dit lid uit de enum verwijderen? Dit kan niet ongedaan worden gemaakt.',
        enumMemberRemoving: 'Enum-lid verwijderen…',
        enumMemberSuccess: 'Verouderd enum-lid verwijderd. Er is een nieuwe scan gestart.',
        enumMemberStale: 'Het rapport of enum-lid is gewijzigd. Vernieuw de bevinding en probeer het opnieuw.',
        enumMemberFailure:
            'Dit enum-lid kan niet worden verwijderd. Het is mogelijk gewijzigd; vernieuw de bevinding en probeer het opnieuw.',
        aliasPickerTitle: 'Aliasdoel selecteren',
        aliasRepairLoading: 'Gegevenspunten laden…',
        aliasRepairSaving: 'Aliasdoel bijwerken…',
        aliasRepairSuccess: 'Aliasdoel bijgewerkt. Er is een nieuwe scan gestart.',
        aliasRepairStale: 'De alias of scan is gewijzigd. Vernieuw de bevinding en probeer het opnieuw.',
        aliasPickerFailure:
            'De objectkiezer van Admin kon niet worden geopend. Vernieuw het Refcheck-tabblad; controleer bij herhaling de browserconsole op fouten met kiezerbronnen.',
        aliasRepairFailure:
            'Het aliasdoel kon niet worden opgeslagen. Controleer of het doel een bestaande toestand is die geen alias is, vernieuw daarna en probeer het opnieuw.',
        aliasRepairForbidden:
            'Admin heeft het opslaan geweigerd. Meld je bij Admin aan als beheerder om dashboardacties te gebruiken.',
        aliasRepairOffline:
            'De Admin-verbinding of Refcheck-instantie is niet beschikbaar. Vernieuw Admin en controleer of Refcheck actief is.',
        aliasRepairTargetInvalid:
            'Het geselecteerde doel is geen bestaande toestand zonder alias. Kies een geldige toestand en probeer het opnieuw.',
        sourceLine: 'Bronregel tonen',
        sourceLineReload: 'Bronregel vernieuwen',
        sourceLineTitle: 'JavaScript-bronregel',
        sourceLineNumber: 'Regel',
        sourceLineLoading: 'Bronregel laden…',
        sourceLineUnavailable: 'De bronregel is niet beschikbaar of het script is sinds deze scan gewijzigd.',
        sourceLineTruncated: 'De weergegeven regel is ingekort.',
        sourceLineBlockly: 'Blockly-regelnummers verwijzen naar de gegenereerde JavaScript-code.',
        ignore: 'Bevinding negeren',
        unignore: 'Bevinding niet meer negeren',
        export: 'JSON exporteren',
        retry: 'Opnieuw proberen',
        incomparable: 'Geen vergelijkbare vorige scan',
        offline: 'Er is geen Refcheck-instantie beschikbaar. Schakel de instantie in of start deze in ioBroker Admin.',
        acl: 'Toegang geweigerd. Meld je bij Admin aan als beheerder om dashboardacties te gebruiken.',
        failed: 'Verzoek mislukt. Probeer het opnieuw.',
        loading: 'Refcheck laden…',
        started: 'Scan gestart.',
        already: 'Er wordt al een scan uitgevoerd.',
        new: 'nieuw',
        resolved: 'opgelost',
        historyEmpty: 'Voltooide scans verschijnen hier.',
        settings: 'Een instantie kiezen',
        noFindings: 'Geen bevindingen in dit rapport.',
        scanError: 'De laatste scan heeft een fout gemeld.',
        scanSourceFailure: 'Scanbron mislukt',
        scanTimeout: 'Scantijd verstreken',
        scanFailed: 'Scan mislukt',
        scanStorageFailure: 'Opslaan van scanresultaten mislukt',
        download: 'Rapport downloaden',
        instance: 'Instantie',
        kind: 'Verwijzing',
        usage: 'Gebruik',
        expected: 'Verwacht',
        actualType: 'Gevonden type',
        guidanceToggle: 'Toelichting tonen',
        meaningTitle: 'Wat betekent dit?',
        actionTitle: 'Wat kan ik doen?',
        meaningMissing:
            'Tijdens de scan is geen object met dit ID gevonden. Als deze actieve verwijzing naar een lokaal object hoort te wijzen, is ze waarschijnlijk defect.',
        actionMissing:
            'Controleer het ID en de hierboven getoonde instelling. Als het doel is hernoemd of verwijderd, selecteer dan het juiste object of herstel het. Controleer bij een bewust extern doel eerst of deze bron externe verwijzingen ondersteunt.',
        meaningTypeConflict:
            'De scan heeft een object met dit ID gevonden, maar het werkelijke ioBroker-objecttype komt niet overeen met een van de verwachte typen.',
        actionTypeConflict:
            'Vergelijk Verwacht met Gevonden type. Kies een object van dat type als het verwachte type klopt; controleer de broninstelling of interpretatie van de verwijzing als het doel klopt.',
        meaningDynamic:
            'Deze verwijzing wordt tijdens uitvoering opgebouwd of bevat een tijdelijke aanduiding die niet kan worden herleid tot één vast ID uit de opgeslagen configuratie. Dit is een hint van de statische controle, geen automatische fout of mislukte objectzoekopdracht.',
        actionDynamic:
            'Als de automatisering of weergave werkt, is wijzigen mogelijk niet nodig. Controleer anders de expressie of runtimewaarde en verifieer het resulterende ID handmatig.',
        meaningUnresolved:
            'Refcheck kon geen lokaal doel vaststellen of betrouwbaar controleren. De opgeslagen waarde kan onvolledig of onzeker zijn, of buiten de gecontroleerde objectboom vallen; dit bewijst op zichzelf niet dat de verwijzing defect is.',
        actionUnresolved:
            'Controleer de genoemde instelling en de brondekking. Verifieer bewust externe of optionele verwijzingen bij de bron. Geef een expliciet ID op of selecteer er een en voer de scan opnieuw uit als een lokaal doel vereist is.',
        meaningInvalid:
            'De brongebonden parser heeft een ongeldige of onvolledige verwijzingsconfiguratie herkend. Deze bevinding is niet vastgesteld met een normale controle op het bestaan van het doel.',
        actionInvalid:
            'Bekijk het genoemde veld en corrigeer het volgens de configuratie van de bronadapter. Maak geen doel aan alleen om deze bevinding te verwijderen; volg waar beschikbaar de aanwijzingen voor de bron.',
        javascriptTargetUnconfigured: 'JavaScript-doel niet ingesteld',
        meaningJavascriptTargetUnconfigured:
            'Deze JavaScript- of Blockly-API-aanroep heeft geen expliciet gegevenspunt-ID en heeft daarom geen doelobject dat kan worden gecontroleerd.',
        actionJavascriptTargetUnconfigured:
            'Voer het gewenste gegevenspunt-ID in het script of Blockly-blok in, of verwijder de aanroep als die geen gegevenspunt moet gebruiken.',
        aliasToAlias: 'Alias verwijst naar een andere alias',
        meaningAliasWithoutTarget:
            'Het getoonde aliasdoelveld is leeg of onbruikbaar. Bij een lees-/schrijfalias kan alleen de aangegeven richting ontbreken; voor deze invoer is geen bruikbaar doel beschikbaar.',
        actionAliasWithoutTarget:
            'Stel het gewenste doel in voor de richting in het pad (lezen of schrijven). Verwijder een ongebruikte alias in plaats van een dummydoel toe te wijzen.',
        meaningAliasToAlias:
            'Het ingestelde aliasdoel is zelf een andere alias. Deze controle ondersteunt geen verwijzingen van alias naar alias.',
        actionAliasToAlias:
            'Laat de alias rechtstreeks verwijzen naar het gewenste object dat geen alias is. Controleer bij een bewuste keten of uw ioBroker-controller deze ondersteunt.',
        meaningAliasTargetMissing: 'De alias bestaat, maar Refcheck kon de ingestelde doeltoestand niet vinden.',
        actionAliasTargetMissing:
            'Controleer het doel-ID. Herstel de ontbrekende toestand of gebruik Aliasdoel herstellen om een bestaande toestand zonder alias te selecteren.',
        meaningYahkaUnbound:
            'Deze Yahka-schakelaar heeft geen actieve ioBroker-toestandskoppeling voor de On-eigenschap. Er was geen doel-ID om te controleren; deze instellingstip bewijst dus niet dat een object ontbreekt.',
        actionYahkaUnbound:
            'Configureer in Yahka de On-eigenschap met de ioBroker-toestand als de schakelaar die moet weergeven of bedienen. Is de ontbrekende koppeling bewust, dan is herstel niet nodig.',
        meaningYahkaTargetUnconfigured:
            'Deze Yahka-koppeling heeft geen bruikbaar doel-ID, waardoor Refcheck geen ioBroker-object kon opzoeken.',
        actionYahkaTargetUnconfigured:
            'Stel het toestand-ID in Yahka in als deze eigenschap een ioBroker-toestand moet gebruiken. Pas de eigenschap anders aan of schakel haar uit in plaats van een plaatsaanduiding in te voeren.',
        location: 'Locatie',
        text2commandGlobalSetting: 'Algemene instelling',
        aliasTarget: 'Aliasdoel',
        openScriptObject: 'Scriptobject openen in Admin',
        openScriptsTab: 'JavaScript-scripttab openen in Admin',
        openYahkaSettings: 'Yahka-instellingen openen in Admin',
        openSourceSettings: 'Broninstellingen openen in Admin',
        openFindingObject: 'Object met probleem openen in Admin',
        openVis2Editor: 'vis-2-editor openen',
        openAuraFrontend: 'Aura-frontend openen',
        auraFrontendUnavailable: 'De Aura-frontendlink van de geselecteerde instantie kon niet veilig worden opgelost.',
        vis2EditorUnavailable:
            'Er kon geen unieke webinstantie voor de vis-2-editor worden bepaald. Controleer de webadapter- en hostconfiguratie.',
        close: 'Sluiten',
        openFinding: 'Details openen',
        loadingMore: 'Meer laden…',
        allLoaded: 'Alle bevindingen geladen',
        selected: 'Geselecteerde instantie',
        durationSeconds: 's',
        exportFailure:
            'De export kon niet worden voltooid omdat de scanresultaten zijn gewijzigd of een verzoek is mislukt.',
        unknown: 'Onbekend',
    },
    fr: {
        historySources: 'Source coverage',
        historyOldReasons: 'Reasons were not saved for this scan.',
        historyNoReasons: 'No reason was reported for this source.',
        historyReasoninstanceExcluded: 'Instance excluded in scan settings',
        historyReasonscriptsExcluded: 'Scripts excluded in scan settings',
        historyReasonauraProtected: 'PIN-protected Aura content cannot be scanned',
        historyReasonscriptParse: 'Script could not be parsed; check its syntax',
        historyReasonscriptSize: 'Script exceeds the size limit',
        historyReasonscriptCount: 'Script count exceeds the scan limit',
        historyReasonprotectedScript: 'Protected script cannot be scanned',
        historyReasonlistFailed: 'Could not list instances or source objects',
        historyReasonreadFailed: 'Could not read source data',
        historyReasonlimit: 'A scan limit was reached',
        historyReasoninterrupted: 'Scan was interrupted',
        historyReasonfailed: 'Source scan failed',
        historyReasonincomplete: 'Source data could not be scanned completely',
        historyReasondynamic: 'Dynamic references cannot be verified completely',
        historyReasoninvalid: 'Source configuration contains unsupported or invalid data',
        historyReasonother: 'Other source limitation',
        scanSettings: 'Paramètres du scan',
        scanSettingsHelp:
            'Exclure des instances et des dossiers ou scripts JavaScript du scan des problèmes. Les autres contrôles ne sont pas modifiés.',
        excludeInstance: 'Exclure l’instance',
        excludeBranch: 'Exclure la branche',
        saveScanSettings: 'Enregistrer',
        scanSettingsSaved: 'Paramètres enregistrés',
        scanSettingsError: 'Impossible de charger ou enregistrer les paramètres.',

        title: 'Vérification des références',
        subtitle: 'Repérez et suivez les références rompues dans votre installation ioBroker.',
        targetUsage: 'Points de données personnalisés',
        referenceSearch: 'Recherche de références',
        referenceSearchIntro:
            'Recherchez des ID d’objet exacts dans les configurations enregistrées et les sources statiques prises en charge. Les résultats décrivent la configuration inspectée, pas l’accès à l’exécution. Une couverture partielle ou l’absence de résultat ne prouve pas qu’un objet est inutilisé.',
        referenceSearchTarget: 'Saisissez un ID d’objet exact ou un préfixe…',
        referenceSearchBrowse: 'Parcourir les objets…',
        referencePickerUnavailable:
            'La liste des objets Admin est indisponible. Rétablissez la connexion à Admin et réessayez.',
        referenceSearchType: 'Type d’objet pour les suggestions',
        referenceSearchRun: 'Rechercher des références',
        referenceSearchNoResults: 'Aucune référence correspondante dans les données inspectées.',
        referenceSearchConfirmed: 'Référence statique',
        referenceSearchUncertain: 'Correspondance textuelle incertaine',
        referenceSearchGraph: 'Explorateur de dépendances · références entrantes connues',
        referenceSearchZoomIn: 'Agrandir',
        referenceSearchZoomOut: 'Réduire',
        referenceSearchZoomFit: 'Ajuster à la largeur',
        referenceSuggestionsLimited: '20 suggestions d’ID d’objet au maximum sont affichées.',
        referenceSearchTargetMissing: 'Cet ID d’objet ne correspond actuellement à aucun objet.',
        historyCompare: 'Comparer les analyses',
        historyCompareFrom: 'Analyse précédente',
        historyCompareTo: 'Analyse suivante',
        historyCompareRun: 'Comparer les analyses sélectionnées',
        historyUnchanged: 'Inchangé',
        historyNotVerifiable: 'Non vérifiable',
        targetUsageIntro:
            'Recherche les références dans les configurations et les scripts. Une couverture partielle peut manquer des résultats.',
        targetUsageCheck: 'Vérifier les références',
        targetUsageLoading: 'Vérification des références…',
        targetUsageAwaiting:
            'Lancez une vérification pour afficher les objets actuels et les emplacements des références.',
        targetUsageIncompleteSummary: 'Avis de couverture partielle',
        targetUsageIncomplete:
            'La couverture globale est partielle. « Inconnu » indique une référence possible mais non confirmée. Les autres éléments sans correspondance exacte affichent « Aucune référence trouvée » ; cela ne prouve pas qu’ils sont inutilisés. La couverture partielle est indiquée séparément ; les correspondances affichées peuvent aussi être incomplètes.',
        targetUsageUnsupportedTarget: 'Certains identifiants ne peuvent pas être recherchés dans le texte du script.',
        targetUsageDynamicTargetUsage:
            'Certaines cibles JavaScript/Blockly sont construites à l’exécution (par exemple getState(prefix + name)). Un candidat dynamique sans cible concrète reste inconnu, car son ID réel ne peut pas être déterminé.',
        targetUsageSources: 'Couverture des sources',
        targetUsageStates: 'Objets d’état',
        targetUsageNotReferenced: 'Aucune référence trouvée',
        targetUsageUsed: 'Référencé (confirmé)',
        targetUsageUnknown: 'Inconnu',
        targetUsageNotReferencedBadge: 'Aucun résultat',
        targetUsageUsedBadge: 'Référencé',
        targetUsageUnknownBadge: 'Incertain',
        targetUsageStatus: 'État de la référence',
        targetUsageSearch: 'Rechercher un ID d’état ou un emplacement…',
        targetUsageReview: 'Éléments à vérifier',
        targetUsagePrevious: 'Précédent',
        targetUsageNext: 'Suivant',
        targetUsagePage: 'Page',
        targetUsageNoStates: 'Aucun objet d’état dans le résultat retourné.',
        targetUsageNoMatches: 'Aucun point de données ne correspond au filtre sélectionné.',
        targetUsageScanRunning: 'Attendez la fin de l’analyse des références manquantes.',
        targetUsageFailure: 'La vérification des références de cible a échoué.',
        targetUsageMoreLocations: 'autres références',
        targetUsageReferenceDetails: 'Références du point de données',
        targetUsageReferenceSearch: 'Afficher dans la recherche de références',
        targetUsageReferenceCount: 'Nombre de références trouvées',
        targetUsageObjectConfiguration: 'Configuration d’objet',
        targetUsageObjectScanIncomplete:
            'La vérification de la configuration des objets est incomplète ; certaines correspondances peuvent manquer.',
        targetUsageNoReferences: 'Aucune référence n’a été trouvée dans les sources vérifiées.',
        targetUsageStateListLimit:
            'La liste des états a été limitée à 100 000 éléments ; les décomptes ne portent que sur les éléments renvoyés.',
        targetUsageManualObjects: 'Points de données personnalisés créés manuellement',
        referenceIssuesTab: 'Problèmes de référence',
        findings: 'Résultats',
        history: 'Historique',
        historyIntro: 'Consultez les analyses terminées et comparez les résumés enregistrés des résultats.',
        start: 'Lancer l’analyse',
        scanning: 'Analyse en cours',
        lastScan: 'Dernière analyse',
        coverage: 'Couverture',
        sources: 'Sources',
        integrationSucceeded: 'réussies',
        integrationFailed: 'en échec',
        all: 'Afficher tous les résultats',
        noReport: 'Lancez votre première analyse pour connaître l’état des références de votre système.',
        partial:
            'Certaines sources n’ont pas pu être vérifiées entièrement. Examinez la couverture avant d’interpréter les résultats.',
        empty: 'Aucun résultat ne correspond à ces filtres.',
        search: 'Rechercher un ID ou un emplacement…',
        source: 'Toutes les sources',
        sourceName: 'Source',
        aliases: 'Alias',
        generatedBlockly: 'Code Blockly généré',
        outcome: 'Tous les types de résultat',
        outcomeMenuLabel: 'Choisir les types de résultat',
        outcomeMenuHint:
            'Sélectionnez une combinaison quelconque. Sans type sélectionné, tous les résultats sont affichés.',
        outcomeSelectionClear: 'Tous les types de résultat',
        status: 'Tous les états',
        active: 'Actif',
        inactive: 'Inactif',
        stale: 'Obsolète',
        ignored: 'Ignoré',
        missing: 'Cible manquante',
        typeConflict: 'Conflit de type',
        dynamic: 'Référence dynamique',
        unresolved: 'Non résolu',
        invalid: 'Référence invalide',
        aliasWithoutTarget: 'Alias sans cible',
        yahkaWithoutBinding: 'Appareil Yahka sans liaison à un point de données',
        yahkaWithoutTarget: 'Liaison Yahka sans cible',
        complete: 'Complète',
        partialCoverage: 'Partielle',
        notInstalled: 'Non installé',
        skipped: 'Ignoré',
        error: 'Erreur',
        found: 'résultats',
        details: 'Détails du résultat',
        copy: 'Copier l’ID',
        copied: 'ID copié dans le presse-papiers.',
        copyFailed: 'Impossible de copier l’ID. Sélectionnez-le et copiez-le manuellement dans les détails ci-dessus.',
        repairAlias: 'Corriger la cible de l’alias',
        findingPrimaryActions: 'Réparer ou ouvrir',
        findingOtherActions: 'Autres actions',
        findingIgnoreActions: 'Ignorer',
        findingDestructiveActions: 'Suppression',
        removeAliasObject: 'Supprimer l’objet alias',
        aliasObjectStale: 'L’alias ou le rapport a changé. Actualisez le constat et réessayez.',
        aliasBatchTitle: 'Vérifier la suppression des alias',
        aliasBatchSelectOne: 'Sélectionner l’alias',
        aliasBatchSelectHint:
            'Utilisez les cases à côté des constats d’alias admissibles pour sélectionner les objets Alias correspondants à examiner avant suppression.',
        aliasBatchSelectAll: 'Sélectionner jusqu’à 25 alias admissibles du filtre',
        aliasBatchFirst25Selected:
            'Plus de 25 alias admissibles correspondent au filtre. Les 25 premiers ont été sélectionnés.',
        aliasBatchClear: 'Effacer la sélection',
        aliasBatchSelected: 'Alias sélectionnés',
        aliasBatchPrepare: 'Vérifier la suppression',
        aliasBatchPreparing: 'Préparation de la suppression des alias…',
        aliasBatchBackupReady: 'Sauvegarde privée vérifiée prête',
        aliasBatchBackupPreview: 'Aperçu : sauvegarde simulée',
        aliasBatchBackupDownload: 'Télécharger une copie de sauvegarde',
        aliasBatchBackupFormat: 'Format JSON d’importation de l’explorateur d’objets Admin avec définitions complètes.',
        aliasBatchBackupRetention:
            'Stockée en privé dans le dossier de données de l’instance jusqu’à sa suppression manuelle ou celle des données. 32 sauvegardes maximum, sans nettoyage automatique.',
        aliasBatchBackupRestore:
            'Restauration via Admin > Objets > Importer. Seules les définitions sont restaurées, pas les valeurs ni l’historique des états ; la configuration d’alias supprimée peut être restaurée. Vérifiez d’abord l’aperçu d’importation Admin : un objet existant avec le même ID peut être écrasé.',
        aliasBatchCoverageWarning:
            'La couverture des références entrantes est incomplète. Aucun résultat ne prouve ni la sécurité ni l’absence d’utilisation. La suppression peut affecter des configurations dépendantes.',
        aliasBatchKnownReferences: 'Références entrantes connues',
        aliasBatchNoReferences:
            'Aucune référence exacte trouvée dans la configuration inspectée ; cela ne prouve pas l’absence de dépendances.',

        aliasBatchRiskAcknowledgement:
            'J’ai vérifié les identifiants et références et comprends qu’une couverture incomplète peut masquer des dépendances.',
        aliasBatchReviewWarning:
            'Vérifiez tous les identifiants alias/cible, la sauvegarde et l’avertissement de couverture avant de confirmer.',
        aliasBatchConfirm: 'Supprimer les alias sélectionnés',
        aliasBatchDeleting: 'Suppression…',
        aliasBatchResult: 'Résultats de suppression',
        aliasBatchDeleted: 'Supprimé',
        aliasBatchSkipped: 'Ignoré',
        aliasBatchFailed: 'Échec',
        aliasBatchReferencesChanged: 'Les références entrantes ont changé. Préparez à nouveau la suppression.',
        aliasBatchStoppedAfterReferenceChange:
            'La suppression a été interrompue car les références entrantes ont changé. Préparez-la à nouveau.',
        aliasBatchReferenceCheckFailed:
            'Les références entrantes n’ont pas pu être vérifiées. Préparez à nouveau la suppression.',
        aliasBatchError: 'Impossible de préparer ou confirmer le lot. Actualisez les constats et réessayez.',
        aliasBatchSelectLimitExceeded:
            'La limite du lot est de 25. Réduisez le filtre ou sélectionnez moins de constats visibles.',
        aliasBatchNoEligible: 'Ce filtre ne contient aucun constat d’alias admissible.',
        aliasObjectForbidden:
            'Admin a refusé la requête. Connectez-vous à Admin en tant qu’administrateur pour utiliser les actions du tableau de bord.',
        enumSource: 'Énumération',
        enumMemberError: 'Erreur d’énumération',
        enumMember: 'Membre de l’énumération',
        meaningEnumMemberMissing:
            'L’énumération IoT référence une cible qui n’existe plus. L’erreur concerne ce membre de l’énumération, pas un appareil IoT.',
        actionEnumMemberMissing:
            'Vérifiez l’ID de l’énumération et la valeur du membre. Si cette entrée obsolète n’est plus nécessaire, supprimez uniquement ce membre ci-dessous ; Refcheck demandera confirmation puis relancera l’analyse.',
        removeEnumMember: 'Supprimer le membre obsolète',
        confirmRemoveEnumMember: 'Supprimer exactement ce membre de l’énumération ? Cette action est irréversible.',
        enumMemberRemoving: 'Suppression du membre…',
        enumMemberSuccess: 'Membre obsolète supprimé. Une nouvelle analyse a démarré.',
        enumMemberStale: 'Le rapport ou le membre de l’énumération a changé. Actualisez le résultat et réessayez.',
        enumMemberFailure:
            'Impossible de supprimer ce membre. Il a peut-être changé ; actualisez le résultat et réessayez.',
        aliasPickerTitle: 'Sélectionner la cible de l’alias',
        aliasRepairLoading: 'Chargement des points de données…',
        aliasRepairSaving: 'Mise à jour de la cible de l’alias…',
        aliasRepairSuccess: 'Cible de l’alias mise à jour. Une nouvelle analyse a été lancée.',
        aliasRepairStale: 'L’alias ou l’analyse a changé. Actualisez le résultat et réessayez.',
        aliasPickerFailure:
            'Impossible d’ouvrir le sélecteur d’objets d’Admin. Actualisez l’onglet Refcheck ; si le problème persiste, recherchez des erreurs de ressources du sélecteur dans la console du navigateur.',
        aliasRepairFailure:
            'Impossible d’enregistrer la cible de l’alias. Vérifiez qu’elle désigne un état existant qui n’est pas un alias, puis actualisez et réessayez.',
        aliasRepairForbidden:
            'Admin a refusé l’enregistrement. Connectez-vous à Admin en tant qu’administrateur pour utiliser les actions du tableau de bord.',
        aliasRepairOffline:
            'La connexion Admin ou l’instance Refcheck est indisponible. Actualisez Admin et vérifiez que Refcheck est en cours d’exécution.',
        aliasRepairTargetInvalid:
            'La cible sélectionnée n’est pas un état existant sans alias. Choisissez un état valide et réessayez.',
        sourceLine: 'Afficher la ligne source',
        sourceLineReload: 'Actualiser la ligne source',
        sourceLineTitle: 'Ligne source JavaScript',
        sourceLineNumber: 'Ligne',
        sourceLineLoading: 'Chargement de la ligne source…',
        sourceLineUnavailable: 'La ligne source est indisponible ou le script a changé depuis cette analyse.',
        sourceLineTruncated: 'La ligne affichée est raccourcie.',
        sourceLineBlockly: 'Les numéros de ligne Blockly correspondent au code JavaScript généré.',
        ignore: 'Ignorer le résultat',
        unignore: 'Ne plus ignorer',
        export: 'Exporter en JSON',
        retry: 'Réessayer',
        incomparable: 'Aucune analyse précédente comparable',
        offline: 'Aucune instance Refcheck n’est disponible. Activez ou démarrez l’instance dans ioBroker Admin.',
        acl: 'Accès refusé. Connectez-vous à Admin en tant qu’administrateur pour utiliser les actions du tableau de bord.',
        failed: 'La requête a échoué. Veuillez réessayer.',
        loading: 'Chargement de Refcheck…',
        started: 'Analyse lancée.',
        already: 'Une analyse est déjà en cours.',
        new: 'nouveaux',
        resolved: 'résolus',
        historyEmpty: 'Les analyses terminées apparaîtront ici.',
        settings: 'Choisir une instance',
        noFindings: 'Aucun résultat dans ce rapport.',
        scanError: 'La dernière analyse a signalé une erreur.',
        scanSourceFailure: 'Échec de la source',
        scanTimeout: 'Délai d’analyse dépassé',
        scanFailed: 'Échec de l’analyse',
        scanStorageFailure: 'Échec de l’enregistrement des résultats',
        download: 'Télécharger le rapport',
        instance: 'Instance',
        kind: 'Référence',
        usage: 'Utilisation',
        expected: 'Attendu',
        actualType: 'Type trouvé',
        guidanceToggle: 'Afficher les explications',
        meaningTitle: 'Qu’est-ce que cela signifie ?',
        actionTitle: 'Que puis-je faire ?',
        meaningMissing:
            'Aucun objet n’a été trouvé avec cet ID lors de l’analyse. Si cette référence active doit pointer vers un objet local, elle est probablement rompue.',
        actionMissing:
            'Vérifiez l’ID et le paramètre indiqués ci-dessus. Si la cible a été renommée ou supprimée, sélectionnez le bon objet ou restaurez-la. Pour une cible distante intentionnelle, vérifiez d’abord que cette source prend en charge les références distantes.',
        meaningTypeConflict:
            'L’analyse a trouvé un objet avec cet ID, mais son type réel d’objet ioBroker ne correspond à aucun des types attendus.',
        actionTypeConflict:
            'Comparez Attendu et Type trouvé. Si le type attendu est correct, choisissez un objet de ce type ; si la cible est correcte, vérifiez le paramètre de la source ou l’interprétation de la référence.',
        meaningDynamic:
            'Cette référence est construite à l’exécution ou contient un espace réservé qu’il est impossible de réduire à un ID fixe à partir de la configuration enregistrée. Il s’agit d’un indice de vérification statique, pas d’une erreur automatique ni d’un échec de recherche d’objet.',
        actionDynamic:
            'Si l’automatisation ou la vue fonctionne, aucune modification n’est peut-être nécessaire. Sinon, examinez l’expression ou la valeur à l’exécution et vérifiez manuellement l’ID obtenu.',
        meaningUnresolved:
            'Refcheck n’a pas pu déterminer ni vérifier avec certitude une cible locale. La valeur enregistrée peut être incomplète, incertaine ou hors de l’arborescence d’objets vérifiée ; cela ne prouve pas à lui seul que la référence est rompue.',
        actionUnresolved:
            'Examinez le paramètre indiqué et la couverture de la source. Vérifiez à leur source les références distantes ou facultatives intentionnelles. Si une cible locale est requise, indiquez ou sélectionnez un ID explicite, puis relancez l’analyse.',
        meaningInvalid:
            'L’analyseur propre à la source a reconnu une configuration de référence invalide ou incomplète. Ce résultat ne provient pas d’une recherche normale de l’existence de la cible.',
        actionInvalid:
            'Examinez le champ indiqué et corrigez-le selon la configuration de l’adaptateur source. Ne créez pas de cible uniquement pour effacer ce résultat ; suivez les recommandations propres à la source lorsqu’elles sont disponibles.',
        javascriptTargetUnconfigured: 'Cible JavaScript non configurée',
        meaningJavascriptTargetUnconfigured:
            'Cet appel d’API JavaScript ou Blockly ne comporte aucun ID de point de données explicite ; il n’y a donc aucune cible à vérifier.',
        actionJavascriptTargetUnconfigured:
            'Saisissez l’ID du point de données souhaité dans le script ou le bloc Blockly, ou supprimez l’appel s’il ne doit pas cibler un point de données.',
        aliasToAlias: 'L’alias pointe vers un autre alias',
        meaningAliasWithoutTarget:
            'Le champ de cible de l’alias indiqué est vide ou inutilisable. Pour un alias en lecture/écriture, seule la direction indiquée peut manquer ; aucune cible utilisable n’est à vérifier pour cette entrée.',
        actionAliasWithoutTarget:
            'Configurez la cible souhaitée pour la direction indiquée dans le chemin (lecture ou écriture). Si l’alias n’est pas utilisé, supprimez-le au lieu de lui attribuer une fausse cible.',
        meaningAliasToAlias:
            'La cible configurée de l’alias est elle-même un autre alias. Cette vérification ne prend pas en charge les liens d’alias à alias.',
        actionAliasToAlias:
            'Faites pointer l’alias directement vers l’objet souhaité qui n’est pas un alias. Si cette chaîne est intentionnelle, vérifiez qu’elle est prise en charge par votre version du contrôleur ioBroker.',
        meaningAliasTargetMissing: 'L’alias existe, mais Refcheck n’a pas trouvé l’état cible configuré.',
        actionAliasTargetMissing:
            'Vérifiez l’ID cible. Restaurez l’état manquant ou utilisez « Corriger la cible de l’alias » pour sélectionner un état existant sans alias.',
        meaningYahkaUnbound:
            'Ce commutateur Yahka n’a aucune liaison active à un état ioBroker pour sa caractéristique On. Aucun ID cible n’était disponible à vérifier ; cet indice de configuration ne prouve donc pas qu’un objet manque.',
        actionYahkaUnbound:
            'Si le commutateur doit refléter ou contrôler un état ioBroker, configurez cet état pour la caractéristique On dans Yahka. Si l’absence de liaison est intentionnelle, aucune correction n’est nécessaire.',
        meaningYahkaTargetUnconfigured:
            'Cette liaison Yahka ne possède aucun ID cible utilisable ; Refcheck n’a donc pas pu rechercher d’objet ioBroker.',
        actionYahkaTargetUnconfigured:
            'Si cette caractéristique doit utiliser un état ioBroker, configurez son ID dans Yahka. Sinon, ajustez ou désactivez la caractéristique au lieu de saisir un ID factice.',
        location: 'Emplacement',
        text2commandGlobalSetting: 'Paramètre global',
        aliasTarget: 'Cible de l’alias',
        openScriptObject: 'Ouvrir l’objet script dans Admin',
        openScriptsTab: 'Ouvrir l’onglet des scripts JavaScript dans Admin',
        openYahkaSettings: 'Ouvrir les paramètres Yahka dans Admin',
        openSourceSettings: 'Ouvrir les paramètres de la source dans Admin',
        openFindingObject: 'Ouvrir l’objet concerné dans Admin',
        openVis2Editor: 'Ouvrir l’éditeur vis-2',
        openAuraFrontend: 'Ouvrir le frontend Aura',
        auraFrontendUnavailable:
            'Impossible de résoudre en toute sécurité le lien du frontend de l’instance Aura sélectionnée.',
        vis2EditorUnavailable:
            'Impossible de déterminer une instance web unique pour l’éditeur vis-2. Vérifiez la configuration de l’adaptateur web et de l’hôte.',
        close: 'Fermer',
        openFinding: 'Ouvrir les détails',
        loadingMore: 'Chargement…',
        allLoaded: 'Tous les résultats sont chargés',
        selected: 'Instance sélectionnée',
        durationSeconds: 's',
        exportFailure:
            'L’export n’a pas pu aboutir, car les résultats de l’analyse ont changé ou une requête a échoué.',
        unknown: 'Inconnu',
    },
    it: {
        historySources: 'Source coverage',
        historyOldReasons: 'Reasons were not saved for this scan.',
        historyNoReasons: 'No reason was reported for this source.',
        historyReasoninstanceExcluded: 'Instance excluded in scan settings',
        historyReasonscriptsExcluded: 'Scripts excluded in scan settings',
        historyReasonauraProtected: 'PIN-protected Aura content cannot be scanned',
        historyReasonscriptParse: 'Script could not be parsed; check its syntax',
        historyReasonscriptSize: 'Script exceeds the size limit',
        historyReasonscriptCount: 'Script count exceeds the scan limit',
        historyReasonprotectedScript: 'Protected script cannot be scanned',
        historyReasonlistFailed: 'Could not list instances or source objects',
        historyReasonreadFailed: 'Could not read source data',
        historyReasonlimit: 'A scan limit was reached',
        historyReasoninterrupted: 'Scan was interrupted',
        historyReasonfailed: 'Source scan failed',
        historyReasonincomplete: 'Source data could not be scanned completely',
        historyReasondynamic: 'Dynamic references cannot be verified completely',
        historyReasoninvalid: 'Source configuration contains unsupported or invalid data',
        historyReasonother: 'Other source limitation',
        scanSettings: 'Impostazioni scansione',
        scanSettingsHelp:
            'Escludi istanze e cartelle o script JavaScript dalla ricerca dei problemi. Gli altri controlli non cambiano.',
        excludeInstance: 'Escludi istanza',
        excludeBranch: 'Escludi ramo',
        saveScanSettings: 'Salva impostazioni',
        scanSettingsSaved: 'Impostazioni salvate',
        scanSettingsError: 'Impossibile caricare o salvare le impostazioni.',

        title: 'Controllo dei riferimenti',
        subtitle: 'Trova e segui i riferimenti interrotti nel tuo sistema ioBroker.',
        targetUsage: 'Punti dati personalizzati',
        referenceSearch: 'Ricerca riferimenti',
        referenceSearchIntro:
            'Cerca ID esatti degli oggetti nelle configurazioni salvate e nelle fonti statiche supportate. I risultati descrivono la configurazione esaminata, non gli accessi a runtime. La copertura parziale o l’assenza di risultati non dimostrano che un oggetto sia inutilizzato.',
        referenceSearchTarget: 'Inserisci un ID oggetto esatto o un prefisso…',
        referenceSearchBrowse: 'Sfoglia oggetti…',
        referencePickerUnavailable: 'L’elenco degli oggetti Admin non è disponibile. Riconnetti Admin e riprova.',
        referenceSearchType: 'Tipo oggetto per i suggerimenti',
        referenceSearchRun: 'Cerca riferimenti',
        referenceSearchNoResults: 'Nessun riferimento corrispondente nei dati esaminati.',
        referenceSearchConfirmed: 'Riferimento statico',
        referenceSearchUncertain: 'Corrispondenza testuale incerta',
        referenceSearchGraph: 'Esploratore delle dipendenze · riferimenti in ingresso noti',
        referenceSearchZoomIn: 'Ingrandisci',
        referenceSearchZoomOut: 'Riduci',
        referenceSearchZoomFit: 'Adatta alla larghezza',
        referenceSuggestionsLimited: 'Vengono mostrate al massimo 20 proposte di ID oggetto.',
        referenceSearchTargetMissing: 'Questo ID oggetto non corrisponde attualmente a un oggetto.',
        historyCompare: 'Confronta scansioni',
        historyCompareFrom: 'Scansione precedente',
        historyCompareTo: 'Scansione successiva',
        historyCompareRun: 'Confronta le scansioni selezionate',
        historyUnchanged: 'Invariato',
        historyNotVerifiable: 'Non verificabile',
        targetUsageIntro:
            'Cerca riferimenti nelle configurazioni e negli script. La copertura parziale può omettere risultati.',
        targetUsageCheck: 'Verifica i riferimenti',
        targetUsageLoading: 'Verifica dei riferimenti…',
        targetUsageAwaiting: 'Avvia una verifica per vedere gli oggetti correnti e le posizioni dei riferimenti.',
        targetUsageIncompleteSummary: 'Avviso di copertura parziale',
        targetUsageIncomplete:
            'La copertura complessiva è parziale. “Sconosciuto” indica un possibile riferimento non verificato. Gli altri elementi senza corrispondenza esatta mostrano “Nessun riferimento trovato”; ciò non dimostra che siano inutilizzati. La copertura parziale è mostrata separatamente; anche i riferimenti elencati potrebbero essere incompleti.',
        targetUsageUnsupportedTarget: 'Alcuni ID non possono essere cercati nel testo dello script.',
        targetUsageDynamicTargetUsage:
            'Alcuni ID JavaScript/Blockly sono composti durante l’esecuzione (ad esempio getState(prefix + name)). Un candidato dinamico senza destinazione concreta resta sconosciuto, perché non è possibile determinare l’ID effettivo.',
        targetUsageSources: 'Copertura delle fonti',
        targetUsageStates: 'Oggetti di stato',
        targetUsageNotReferenced: 'Nessun riferimento trovato',
        targetUsageUsed: 'Referenziato (confermato)',
        targetUsageUnknown: 'Sconosciuto',
        targetUsageNotReferencedBadge: 'Nessun riscontro',
        targetUsageUsedBadge: 'Usato',
        targetUsageUnknownBadge: 'Incerto',
        targetUsageStatus: 'Stato del riferimento',
        targetUsageSearch: 'Cerca ID dello stato o posizione…',
        targetUsageReview: 'Casi da verificare',
        targetUsagePrevious: 'Precedente',
        targetUsageNext: 'Successivo',
        targetUsagePage: 'Pagina',
        targetUsageNoStates: 'Nessun oggetto di stato nel risultato restituito.',
        targetUsageNoMatches: 'Nessun punto dati corrisponde al filtro selezionato.',
        targetUsageScanRunning: 'Attendi il completamento della scansione dei riferimenti mancanti.',
        targetUsageFailure: 'Impossibile completare la verifica dei riferimenti di destinazione.',
        targetUsageMoreLocations: 'altri riferimenti',
        targetUsageReferenceDetails: 'Riferimenti al punto dati',
        targetUsageReferenceSearch: 'Mostra nella ricerca dei riferimenti',
        targetUsageReferenceCount: 'Numero di riferimenti trovati',
        targetUsageObjectConfiguration: 'Configurazione oggetto',
        targetUsageObjectScanIncomplete:
            'La verifica della configurazione degli oggetti è incompleta; potrebbero mancare alcune corrispondenze.',
        targetUsageNoReferences: 'Nessun riferimento trovato nelle fonti controllate.',
        targetUsageStateListLimit:
            'L’elenco degli stati è limitato a 100.000 elementi; i conteggi includono solo gli elementi restituiti.',
        targetUsageManualObjects: 'Punti dati personalizzati creati manualmente',
        referenceIssuesTab: 'Problemi di riferimento',
        findings: 'Risultati',
        history: 'Cronologia',
        historyIntro: 'Esamina le scansioni completate e confronta i riepiloghi salvati dei risultati.',
        start: 'Avvia scansione',
        scanning: 'Scansione in corso',
        lastScan: 'Ultima scansione',
        coverage: 'Copertura',
        sources: 'Origini',
        integrationSucceeded: 'riuscite',
        integrationFailed: 'non riuscite',
        all: 'Visualizza tutti i risultati',
        noReport: 'Avvia la prima scansione per controllare lo stato dei riferimenti del sistema.',
        partial:
            'Alcune origini non sono state controllate completamente. Esamina la copertura prima di interpretare i risultati.',
        empty: 'Nessun risultato corrisponde a questi filtri.',
        search: 'Cerca ID o posizione…',
        source: 'Tutte le origini',
        sourceName: 'Origine',
        aliases: 'Alias',
        generatedBlockly: 'Codice Blockly generato',
        outcome: 'Tutti i tipi di risultato',
        outcomeMenuLabel: 'Scegli i tipi di risultato',
        outcomeMenuHint: 'Seleziona qualsiasi combinazione. Senza tipi selezionati vengono mostrati tutti i risultati.',
        outcomeSelectionClear: 'Tutti i tipi di risultato',
        status: 'Tutti gli stati',
        active: 'Attivo',
        inactive: 'Inattivo',
        stale: 'Obsoleto',
        ignored: 'Ignorato',
        missing: 'Destinazione mancante',
        typeConflict: 'Conflitto di tipo',
        dynamic: 'Riferimento dinamico',
        unresolved: 'Non determinato',
        invalid: 'Riferimento non valido',
        aliasWithoutTarget: 'Alias senza destinazione',
        yahkaWithoutBinding: 'Dispositivo Yahka senza collegamento a un punto dati',
        yahkaWithoutTarget: 'Collegamento Yahka senza destinazione',
        complete: 'Completa',
        partialCoverage: 'Parziale',
        notInstalled: 'Non installato',
        skipped: 'Ignorato',
        error: 'Errore',
        found: 'risultati',
        details: 'Dettagli del risultato',
        copy: 'Copia ID',
        copied: 'ID copiato negli appunti.',
        copyFailed: 'Impossibile copiare l’ID. Selezionalo e copialo manualmente dai dettagli qui sopra.',
        repairAlias: 'Correggi destinazione alias',
        findingPrimaryActions: 'Correggi o apri',
        findingOtherActions: 'Altre azioni',
        findingIgnoreActions: 'Ignora',
        findingDestructiveActions: 'Eliminazione',
        removeAliasObject: 'Elimina oggetto alias',
        aliasObjectStale: 'L’alias o il rapporto è cambiato. Aggiorna il rilievo e riprova.',
        aliasBatchTitle: 'Verifica eliminazione alias',
        aliasBatchSelectOne: 'Seleziona alias',
        aliasBatchSelectHint:
            'Usa le caselle accanto ai risultati idonei degli alias per selezionare i relativi oggetti Alias da esaminare prima dell’eliminazione.',
        aliasBatchSelectAll: 'Seleziona fino a 25 alias idonei nel filtro',
        aliasBatchFirst25Selected: 'Più di 25 alias idonei corrispondono al filtro. Sono stati selezionati i primi 25.',
        aliasBatchClear: 'Cancella selezione',
        aliasBatchSelected: 'Alias selezionati',
        aliasBatchPrepare: 'Verifica eliminazione',
        aliasBatchPreparing: 'Preparazione eliminazione alias…',
        aliasBatchBackupReady: 'Backup privato verificato pronto',
        aliasBatchBackupPreview: 'Anteprima: backup simulato',
        aliasBatchBackupDownload: 'Scarica copia del backup',
        aliasBatchBackupFormat: 'Formato JSON di importazione del browser oggetti Admin con definizioni complete.',
        aliasBatchBackupRetention:
            'Conservato in privato nella cartella dati dell’istanza fino alla rimozione manuale o dei dati. Massimo 32 backup; nessuna pulizia automatica.',
        aliasBatchBackupRestore:
            'Ripristina tramite Admin > Oggetti > Importa. Ripristina solo definizioni, non valori o cronologia degli stati; può ricreare la configurazione dell’alias che ha motivato l’eliminazione. Prima controlla l’anteprima di importazione Admin: un oggetto esistente con lo stesso ID potrebbe essere sovrascritto.',
        aliasBatchCoverageWarning:
            'La copertura dei riferimenti in ingresso è incompleta. Nessun risultato non dimostra sicurezza o mancato utilizzo. L’eliminazione può compromettere configurazioni dipendenti.',
        aliasBatchKnownReferences: 'Riferimenti in ingresso noti',
        aliasBatchNoReferences:
            'Nessun riferimento esatto trovato nella configurazione esaminata; ciò non prova l’assenza di dipendenze.',

        aliasBatchRiskAcknowledgement:
            'Ho controllato ID e riferimenti e comprendo che la copertura incompleta può nascondere dipendenze.',
        aliasBatchReviewWarning:
            'Prima di confermare, controlla tutti gli ID alias/destinazione, il backup verificato e l’avviso sulla copertura.',
        aliasBatchConfirm: 'Elimina gli alias selezionati',
        aliasBatchDeleting: 'Eliminazione…',
        aliasBatchResult: 'Risultati dell’eliminazione',
        aliasBatchDeleted: 'Eliminato',
        aliasBatchSkipped: 'Ignorato',
        aliasBatchFailed: 'Non riuscito',
        aliasBatchReferencesChanged: 'I riferimenti in ingresso sono cambiati. Prepara nuovamente l’eliminazione.',
        aliasBatchStoppedAfterReferenceChange:
            'Eliminazione interrotta per la modifica dei riferimenti in ingresso. Preparala nuovamente.',
        aliasBatchReferenceCheckFailed:
            'Impossibile verificare i riferimenti in ingresso. Prepara nuovamente l’eliminazione.',
        aliasBatchError: 'Impossibile preparare o confermare il gruppo. Aggiorna i risultati e riprova.',
        aliasBatchSelectLimitExceeded:
            'Il limite del gruppo è 25. Restringi il filtro o seleziona meno risultati visibili.',
        aliasBatchNoEligible: 'Questo filtro non contiene risultati idonei degli alias.',
        aliasObjectForbidden:
            'Admin ha rifiutato la richiesta. Accedi ad Admin come amministratore per usare le azioni della dashboard.',
        enumSource: 'Enum',
        enumMemberError: 'Errore enum',
        enumMember: 'Membro enum',
        meaningEnumMemberMissing:
            'L’enum IoT fa riferimento a una destinazione che non esiste più. L’errore riguarda questo membro dell’enum, non un dispositivo IoT.',
        actionEnumMemberMissing:
            'Controlla l’ID dell’enum e il valore del membro. Se questa voce obsoleta non serve più, rimuovi solo questo membro qui sotto; Refcheck chiederà conferma e avvierà una nuova scansione.',
        removeEnumMember: 'Rimuovi membro enum obsoleto',
        confirmRemoveEnumMember:
            'Rimuovere esattamente questo membro dall’enum? L’operazione non può essere annullata.',
        enumMemberRemoving: 'Rimozione del membro enum…',
        enumMemberSuccess: 'Membro enum obsoleto rimosso. È stata avviata una nuova scansione.',
        enumMemberStale: 'Il report o il membro enum è cambiato. Aggiorna il risultato e riprova.',
        enumMemberFailure:
            'Impossibile rimuovere questo membro enum. Potrebbe essere cambiato; aggiorna il risultato e riprova.',
        aliasPickerTitle: 'Seleziona destinazione alias',
        aliasRepairLoading: 'Caricamento dei punti dati…',
        aliasRepairSaving: 'Aggiornamento della destinazione alias…',
        aliasRepairSuccess: 'Destinazione alias aggiornata. È stata avviata una nuova scansione.',
        aliasRepairStale: 'L’alias o la scansione è cambiato. Aggiorna il risultato e riprova.',
        aliasPickerFailure:
            'Impossibile aprire il selettore di oggetti di Admin. Aggiorna la scheda Refcheck; se il problema si ripete, controlla nella console del browser gli errori delle risorse del selettore.',
        aliasRepairFailure:
            'Impossibile salvare la destinazione alias. Verifica che sia uno stato esistente e non un alias, quindi aggiorna e riprova.',
        aliasRepairForbidden:
            'Admin ha rifiutato il salvataggio. Accedi ad Admin come amministratore per usare le azioni della dashboard.',
        aliasRepairOffline:
            'La connessione Admin o l’istanza Refcheck non è disponibile. Aggiorna Admin e verifica che Refcheck sia in esecuzione.',
        aliasRepairTargetInvalid:
            'La destinazione selezionata non è uno stato esistente senza alias. Scegli uno stato valido e riprova.',
        sourceLine: 'Mostra riga sorgente',
        sourceLineReload: 'Aggiorna riga sorgente',
        sourceLineTitle: 'Riga sorgente JavaScript',
        sourceLineNumber: 'Riga',
        sourceLineLoading: 'Caricamento della riga sorgente…',
        sourceLineUnavailable: 'La riga sorgente non è disponibile oppure lo script è cambiato dopo questa scansione.',
        sourceLineTruncated: 'La riga visualizzata è abbreviata.',
        sourceLineBlockly: 'I numeri di riga Blockly si riferiscono al codice JavaScript generato.',
        ignore: 'Ignora risultato',
        unignore: 'Annulla ignoramento',
        export: 'Esporta JSON',
        retry: 'Riprova',
        incomparable: 'Nessuna scansione precedente confrontabile',
        offline: 'Nessuna istanza Refcheck disponibile. Abilita o avvia l’istanza in ioBroker Admin.',
        acl: 'Accesso negato. Accedi ad Admin come amministratore per usare le azioni della dashboard.',
        failed: 'Richiesta non riuscita. Riprova.',
        loading: 'Caricamento di Refcheck…',
        started: 'Scansione avviata.',
        already: 'È già in corso una scansione.',
        new: 'nuovi',
        resolved: 'risolti',
        historyEmpty: 'Le scansioni completate appariranno qui.',
        settings: 'Scegli un’istanza',
        noFindings: 'Nessun risultato in questo rapporto.',
        scanError: 'L’ultima scansione ha segnalato un errore.',
        scanSourceFailure: 'Errore della sorgente',
        scanTimeout: 'Tempo di scansione scaduto',
        scanFailed: 'Scansione non riuscita',
        scanStorageFailure: 'Salvataggio dei risultati non riuscito',
        download: 'Scarica rapporto',
        instance: 'Istanza',
        kind: 'Riferimento',
        usage: 'Utilizzo',
        expected: 'Previsto',
        actualType: 'Tipo trovato',
        guidanceToggle: 'Mostra le spiegazioni',
        meaningTitle: 'Che cosa significa?',
        actionTitle: 'Che cosa posso fare?',
        meaningMissing:
            'Durante la scansione non è stato trovato alcun oggetto con questo ID. Se questo riferimento attivo dovrebbe puntare a un oggetto locale, probabilmente è interrotto.',
        actionMissing:
            'Controlla l’ID e l’impostazione mostrati sopra. Se la destinazione è stata rinominata o rimossa, seleziona l’oggetto corretto o ripristinala. Per una destinazione remota intenzionale, verifica prima che questa origine supporti riferimenti remoti.',
        meaningTypeConflict:
            'La scansione ha trovato un oggetto con questo ID, ma il suo tipo effettivo di oggetto ioBroker non corrisponde a nessuno dei tipi previsti.',
        actionTypeConflict:
            'Confronta Previsto con Tipo trovato. Se il tipo previsto è corretto, scegli un oggetto di quel tipo; se la destinazione è corretta, controlla l’impostazione dell’origine o l’interpretazione del riferimento.',
        meaningDynamic:
            'Questo riferimento viene creato durante l’esecuzione o contiene un segnaposto che non può essere ricondotto a un unico ID fisso dalla configurazione salvata. È un’indicazione del controllo statico, non un errore automatico né una ricerca di oggetti non riuscita.',
        actionDynamic:
            'Se l’automazione o la vista funziona, potrebbe non essere necessario modificare nulla. Altrimenti, esamina l’espressione o il valore durante l’esecuzione e verifica manualmente l’ID risultante.',
        meaningUnresolved:
            'Refcheck non è riuscito a determinare o verificare con certezza una destinazione locale. Il valore salvato potrebbe essere incompleto, incerto o al di fuori dell’albero di oggetti controllato; questo da solo non dimostra che il riferimento sia interrotto.',
        actionUnresolved:
            'Esamina l’impostazione indicata e la copertura dell’origine. Verifica all’origine i riferimenti remoti o facoltativi intenzionali. Se serve una destinazione locale, inserisci o seleziona un ID esplicito e avvia di nuovo la scansione.',
        meaningInvalid:
            'Il parser specifico dell’origine ha riconosciuto una configurazione di riferimento non valida o incompleta. Il risultato non è stato classificato con una normale ricerca dell’esistenza della destinazione.',
        actionInvalid:
            'Esamina il campo indicato e correggilo secondo la configurazione dell’adattatore di origine. Non creare una destinazione solo per eliminare questo risultato; segui le indicazioni specifiche dell’origine, se disponibili.',
        javascriptTargetUnconfigured: 'Destinazione JavaScript non configurata',
        meaningJavascriptTargetUnconfigured:
            'Questa chiamata API JavaScript o Blockly non specifica un ID del punto dati, quindi non c’è alcuna destinazione da controllare.',
        actionJavascriptTargetUnconfigured:
            'Inserisci l’ID del punto dati desiderato nello script o nel blocco Blockly, oppure rimuovi la chiamata se non deve puntare a un punto dati.',
        aliasToAlias: 'L’alias punta a un altro alias',
        meaningAliasWithoutTarget:
            'Il campo della destinazione alias mostrato è vuoto o inutilizzabile. Per un alias di lettura/scrittura potrebbe mancare solo la direzione indicata; per questa voce non c’è una destinazione utilizzabile da controllare.',
        actionAliasWithoutTarget:
            'Configura la destinazione desiderata per la direzione indicata nel percorso (lettura o scrittura). Se l’alias non viene usato, rimuovilo invece di assegnargli una destinazione fittizia.',
        meaningAliasToAlias:
            'La destinazione configurata dell’alias è a sua volta un altro alias. Questo controllo non supporta collegamenti tra alias.',
        actionAliasToAlias:
            'Fai puntare l’alias direttamente all’oggetto desiderato che non sia un alias. Se la catena è intenzionale, verifica che sia supportata dalla versione del controller ioBroker in uso.',
        meaningAliasTargetMissing: 'L’alias esiste, ma Refcheck non ha trovato lo stato di destinazione configurato.',
        actionAliasTargetMissing:
            'Controlla l’ID di destinazione. Ripristina lo stato mancante oppure usa Correggi destinazione alias per selezionare uno stato esistente senza alias.',
        meaningYahkaUnbound:
            'Questo interruttore Yahka non ha un collegamento attivo a uno stato ioBroker per la caratteristica On. Non era disponibile alcun ID di destinazione da controllare, quindi questo suggerimento di configurazione non prova che manchi un oggetto.',
        actionYahkaUnbound:
            'Se l’interruttore deve riflettere o controllare uno stato ioBroker, configura quello stato per la caratteristica On in Yahka. Se è intenzionalmente privo di collegamento, non serve alcuna correzione.',
        meaningYahkaTargetUnconfigured:
            'Questo collegamento Yahka non ha un ID di destinazione utilizzabile, quindi Refcheck non ha potuto cercare un oggetto ioBroker.',
        actionYahkaTargetUnconfigured:
            'Se questa caratteristica deve usare uno stato ioBroker, configura il relativo ID in Yahka. Altrimenti, modifica o disattiva la caratteristica invece di inserire un ID segnaposto.',
        location: 'Posizione',
        text2commandGlobalSetting: 'Impostazione globale',
        aliasTarget: 'Destinazione alias',
        openScriptObject: 'Apri l’oggetto script in Admin',
        openScriptsTab: 'Apri la scheda degli script JavaScript in Admin',
        openYahkaSettings: 'Apri le impostazioni Yahka in Admin',
        openSourceSettings: 'Apri le impostazioni della sorgente in Admin',
        openFindingObject: 'Apri l’oggetto del riscontro in Admin',
        openVis2Editor: 'Apri l’editor vis-2',
        openAuraFrontend: 'Apri il frontend Aura',
        auraFrontendUnavailable:
            'Impossibile risolvere in modo sicuro il link del frontend dell’istanza Aura selezionata.',
        vis2EditorUnavailable:
            'Impossibile determinare un’istanza web univoca per l’editor vis-2. Controlla la configurazione dell’adattatore web e dell’host.',
        close: 'Chiudi',
        openFinding: 'Apri dettagli',
        loadingMore: 'Caricamento di altri risultati…',
        allLoaded: 'Tutti i risultati sono stati caricati',
        selected: 'Istanza selezionata',
        durationSeconds: 's',
        exportFailure:
            'Impossibile completare l’esportazione perché i risultati della scansione sono cambiati o una richiesta non è riuscita.',
        unknown: 'Sconosciuto',
    },
    es: {
        historySources: 'Source coverage',
        historyOldReasons: 'Reasons were not saved for this scan.',
        historyNoReasons: 'No reason was reported for this source.',
        historyReasoninstanceExcluded: 'Instance excluded in scan settings',
        historyReasonscriptsExcluded: 'Scripts excluded in scan settings',
        historyReasonauraProtected: 'PIN-protected Aura content cannot be scanned',
        historyReasonscriptParse: 'Script could not be parsed; check its syntax',
        historyReasonscriptSize: 'Script exceeds the size limit',
        historyReasonscriptCount: 'Script count exceeds the scan limit',
        historyReasonprotectedScript: 'Protected script cannot be scanned',
        historyReasonlistFailed: 'Could not list instances or source objects',
        historyReasonreadFailed: 'Could not read source data',
        historyReasonlimit: 'A scan limit was reached',
        historyReasoninterrupted: 'Scan was interrupted',
        historyReasonfailed: 'Source scan failed',
        historyReasonincomplete: 'Source data could not be scanned completely',
        historyReasondynamic: 'Dynamic references cannot be verified completely',
        historyReasoninvalid: 'Source configuration contains unsupported or invalid data',
        historyReasonother: 'Other source limitation',
        scanSettings: 'Ajustes de escaneo',
        scanSettingsHelp:
            'Excluya instancias y carpetas o scripts JavaScript del análisis de problemas. Las demás comprobaciones no cambian.',
        excludeInstance: 'Excluir instancia',
        excludeBranch: 'Excluir rama',
        saveScanSettings: 'Guardar ajustes',
        scanSettingsSaved: 'Ajustes guardados',
        scanSettingsError: 'No se pudieron cargar o guardar los ajustes.',

        title: 'Comprobación de referencias',
        subtitle: 'Encuentra y sigue las referencias rotas en todo tu sistema ioBroker.',
        targetUsage: 'Puntos de datos personalizados',
        referenceSearch: 'Búsqueda de referencias',
        referenceSearchIntro:
            'Busca IDs de objeto exactos en configuraciones guardadas y fuentes estáticas compatibles. Los resultados describen la configuración inspeccionada, no el acceso en tiempo de ejecución. La cobertura parcial o la ausencia de coincidencias no demuestra que un objeto no se use.',
        referenceSearchTarget: 'Introduce un ID de objeto exacto o un prefijo…',
        referenceSearchBrowse: 'Explorar objetos…',
        referencePickerUnavailable:
            'La lista de objetos de Admin no está disponible. Restablece la conexión con Admin e inténtalo de nuevo.',
        referenceSearchType: 'Tipo de objeto para sugerencias',
        referenceSearchRun: 'Buscar referencias',
        referenceSearchNoResults: 'No se encontraron referencias coincidentes en los datos inspeccionados.',
        referenceSearchConfirmed: 'Referencia estática',
        referenceSearchUncertain: 'Coincidencia de texto incierta',
        referenceSearchGraph: 'Explorador de dependencias · referencias entrantes conocidas',
        referenceSearchZoomIn: 'Ampliar',
        referenceSearchZoomOut: 'Reducir',
        referenceSearchZoomFit: 'Ajustar al ancho',
        referenceSuggestionsLimited: 'Se muestran como máximo 20 sugerencias de ID de objeto.',
        referenceSearchTargetMissing: 'Este ID de objeto no corresponde actualmente a ningún objeto.',
        historyCompare: 'Comparar análisis',
        historyCompareFrom: 'Análisis anterior',
        historyCompareTo: 'Análisis posterior',
        historyCompareRun: 'Comparar análisis seleccionados',
        historyUnchanged: 'Sin cambios',
        historyNotVerifiable: 'No verificable',
        targetUsageIntro:
            'Busca referencias en configuraciones y scripts. La cobertura parcial puede omitir resultados.',
        targetUsageCheck: 'Comprobar referencias',
        targetUsageLoading: 'Comprobando referencias…',
        targetUsageAwaiting:
            'Ejecuta una comprobación para ver los objetos actuales y las ubicaciones de las referencias.',
        targetUsageIncompleteSummary: 'Aviso de cobertura parcial',
        targetUsageIncomplete:
            'La cobertura general es parcial. «Desconocido» indica una posible referencia no confirmada. Los demás elementos sin coincidencia exacta muestran «No se encontró ninguna referencia»; esto no demuestra que estén sin uso. La cobertura parcial se muestra por separado; las referencias mostradas también pueden estar incompletas.',
        targetUsageUnsupportedTarget: 'Algunos ID no se pueden buscar en el texto del script.',
        targetUsageDynamicTargetUsage:
            'Algunos ID de JavaScript/Blockly se construyen durante la ejecución (por ejemplo, getState(prefix + name)). Un candidato dinámico sin destino concreto sigue siendo desconocido porque no se puede determinar el ID real.',
        targetUsageSources: 'Cobertura de fuentes',
        targetUsageStates: 'Objetos de estado',
        targetUsageNotReferenced: 'No se encontró ninguna referencia',
        targetUsageUsed: 'Referenciado (confirmado)',
        targetUsageUnknown: 'Desconocido',
        targetUsageNotReferencedBadge: 'Sin coincidencia',
        targetUsageUsedBadge: 'Referenciado',
        targetUsageUnknownBadge: 'Incierto',
        targetUsageStatus: 'Estado de referencia',
        targetUsageSearch: 'Buscar ID de estado o ubicación…',
        targetUsageReview: 'Casos por revisar',
        targetUsagePrevious: 'Anterior',
        targetUsageNext: 'Siguiente',
        targetUsagePage: 'Página',
        targetUsageNoStates: 'No hay objetos de estado en el resultado devuelto.',
        targetUsageNoMatches: 'Ningún punto de datos coincide con el filtro seleccionado.',
        targetUsageScanRunning: 'Espera a que termine el análisis de referencias ausentes.',
        targetUsageFailure: 'No se pudo completar la comprobación de referencias de destino.',
        targetUsageMoreLocations: 'más referencias',
        targetUsageReferenceDetails: 'Referencias del punto de datos',
        targetUsageReferenceSearch: 'Mostrar en la búsqueda de referencias',
        targetUsageReferenceCount: 'Número de referencias encontradas',
        targetUsageObjectConfiguration: 'Configuración de objeto',
        targetUsageObjectScanIncomplete:
            'La comprobación de la configuración de objetos está incompleta; podrían faltar coincidencias.',
        targetUsageNoReferences: 'No se encontraron referencias en las fuentes revisadas.',
        targetUsageStateListLimit:
            'La lista de estados se limitó a 100.000 elementos; los recuentos incluyen solo los elementos devueltos.',
        targetUsageManualObjects: 'Puntos de datos personalizados creados manualmente',
        referenceIssuesTab: 'Problemas de referencias',
        findings: 'Resultados',
        history: 'Historial',
        historyIntro: 'Consulta los análisis completados y compara los resúmenes guardados de resultados.',
        start: 'Iniciar análisis',
        scanning: 'Análisis en curso',
        lastScan: 'Último análisis',
        coverage: 'Cobertura',
        sources: 'Fuentes',
        integrationSucceeded: 'correctas',
        integrationFailed: 'fallidas',
        all: 'Ver todos los resultados',
        noReport: 'Inicia el primer análisis para consultar el estado de las referencias del sistema.',
        partial:
            'No se pudieron comprobar algunas fuentes por completo. Revisa la cobertura antes de interpretar los resultados.',
        empty: 'Ningún resultado coincide con estos filtros.',
        search: 'Buscar ID o ubicación…',
        source: 'Todas las fuentes',
        sourceName: 'Fuente',
        aliases: 'Alias',
        generatedBlockly: 'Código Blockly generado',
        outcome: 'Todos los tipos de resultado',
        outcomeMenuLabel: 'Elegir tipos de resultado',
        outcomeMenuHint:
            'Selecciona cualquier combinación. Si no seleccionas ningún tipo, se muestran todos los resultados.',
        outcomeSelectionClear: 'Todos los tipos de resultado',
        status: 'Todos los estados',
        active: 'Activo',
        inactive: 'Inactivo',
        stale: 'Obsoleto',
        ignored: 'Ignorado',
        missing: 'Falta el destino',
        typeConflict: 'Conflicto de tipo',
        dynamic: 'Referencia dinámica',
        unresolved: 'Sin resolver',
        invalid: 'Referencia no válida',
        aliasWithoutTarget: 'Alias sin destino',
        yahkaWithoutBinding: 'Dispositivo Yahka sin vinculación a un punto de datos',
        yahkaWithoutTarget: 'Vinculación Yahka sin destino',
        complete: 'Completa',
        partialCoverage: 'Parcial',
        notInstalled: 'No instalado',
        skipped: 'Omitido',
        error: 'Error',
        found: 'resultados',
        details: 'Detalles del resultado',
        copy: 'Copiar ID',
        copied: 'ID copiado al portapapeles.',
        copyFailed: 'No se pudo copiar el ID. Selecciónalo y cópialo manualmente desde los detalles anteriores.',
        repairAlias: 'Reparar destino del alias',
        findingPrimaryActions: 'Corregir o abrir',
        findingOtherActions: 'Otras acciones',
        findingIgnoreActions: 'Ignorar',
        findingDestructiveActions: 'Eliminación',
        removeAliasObject: 'Eliminar objeto de alias',
        aliasObjectStale: 'El alias o el informe ha cambiado. Actualiza el hallazgo e inténtalo de nuevo.',
        aliasBatchTitle: 'Revisar eliminación de alias',
        aliasBatchSelectOne: 'Seleccionar alias',
        aliasBatchSelectHint:
            'Use las casillas junto a los hallazgos elegibles de alias para seleccionar los objetos Alias correspondientes y revisarlos antes de eliminarlos.',
        aliasBatchSelectAll: 'Seleccionar hasta 25 alias elegibles del filtro',
        aliasBatchFirst25Selected:
            'Más de 25 alias elegibles coinciden con el filtro. Se seleccionaron los primeros 25.',
        aliasBatchClear: 'Borrar selección',
        aliasBatchSelected: 'Alias seleccionados',
        aliasBatchPrepare: 'Revisar eliminación',
        aliasBatchPreparing: 'Preparando eliminación de alias…',
        aliasBatchBackupReady: 'Copia privada verificada lista',
        aliasBatchBackupPreview: 'Vista previa: copia de seguridad simulada',
        aliasBatchBackupDownload: 'Descargar copia de seguridad',
        aliasBatchBackupFormat:
            'Formato JSON de importación del explorador de objetos Admin con definiciones completas.',
        aliasBatchBackupRetention:
            'Se guarda de forma privada en el directorio de datos de la instancia hasta su eliminación manual o la de esos datos. Máximo de 32 copias; sin limpieza automática.',
        aliasBatchBackupRestore:
            'Restaurar mediante Admin > Objetos > Importar. Solo restaura definiciones, no valores ni historial de estados, y puede recrear la configuración del alias que motivó la eliminación. Revisa antes la vista previa de importación de Admin: un objeto existente con el mismo ID podría sobrescribirse.',
        aliasBatchCoverageWarning:
            'La cobertura de referencias entrantes es incompleta. No encontrar referencias no demuestra que sea seguro ni que no se use. La eliminación puede romper configuraciones dependientes.',
        aliasBatchKnownReferences: 'Referencias entrantes conocidas',
        aliasBatchNoReferences:
            'No se encontraron referencias exactas en la configuración inspeccionada; esto no demuestra que no haya dependencias.',

        aliasBatchRiskAcknowledgement:
            'He revisado los ID y las referencias y entiendo que la cobertura incompleta puede ocultar dependencias.',
        aliasBatchReviewWarning:
            'Antes de confirmar, revisa todos los ID de alias/destino, la copia verificada y el aviso de cobertura.',
        aliasBatchConfirm: 'Eliminar alias seleccionados',
        aliasBatchDeleting: 'Eliminando…',
        aliasBatchResult: 'Resultados de eliminación',
        aliasBatchDeleted: 'Eliminado',
        aliasBatchSkipped: 'Omitido',
        aliasBatchFailed: 'Error',
        aliasBatchReferencesChanged: 'Las referencias entrantes han cambiado. Prepare de nuevo la eliminación.',
        aliasBatchStoppedAfterReferenceChange:
            'La eliminación se detuvo porque cambiaron las referencias entrantes. Prepárela de nuevo.',
        aliasBatchReferenceCheckFailed:
            'No se pudieron comprobar las referencias entrantes. Prepare de nuevo la eliminación.',
        aliasBatchError: 'No se pudo preparar o confirmar el lote. Actualiza los hallazgos e inténtalo de nuevo.',
        aliasBatchSelectLimitExceeded:
            'El límite del lote es 25. Reduce el filtro o selecciona menos hallazgos visibles.',
        aliasBatchNoEligible: 'Este filtro no contiene hallazgos de alias elegibles.',
        aliasObjectForbidden:
            'Admin rechazó la solicitud. Inicia sesión en Admin como administrador para usar las acciones del panel.',
        enumSource: 'Enumeración',
        enumMemberError: 'Error de enumeración',
        enumMember: 'Miembro de la enumeración',
        meaningEnumMemberMissing:
            'La enumeración IoT hace referencia a un destino que ya no existe. El error está en este miembro de la enumeración, no en un dispositivo IoT.',
        actionEnumMemberMissing:
            'Comprueba el ID de la enumeración y el valor del miembro. Si esta entrada obsoleta ya no es necesaria, elimina solo este miembro abajo; Refcheck pedirá confirmación y volverá a escanear.',
        removeEnumMember: 'Eliminar miembro obsoleto',
        confirmRemoveEnumMember:
            '¿Eliminar exactamente este miembro de la enumeración? Esta acción no se puede deshacer.',
        enumMemberRemoving: 'Eliminando miembro de la enumeración…',
        enumMemberSuccess: 'Miembro obsoleto eliminado. Se ha iniciado un nuevo análisis.',
        enumMemberStale:
            'El informe o el miembro de la enumeración ha cambiado. Actualiza el resultado e inténtalo de nuevo.',
        enumMemberFailure:
            'No se pudo eliminar este miembro. Puede haber cambiado; actualiza el resultado e inténtalo de nuevo.',
        aliasPickerTitle: 'Seleccionar destino del alias',
        aliasRepairLoading: 'Cargando puntos de datos…',
        aliasRepairSaving: 'Actualizando destino del alias…',
        aliasRepairSuccess: 'Destino del alias actualizado. Se ha iniciado un nuevo análisis.',
        aliasRepairStale: 'El alias o el análisis han cambiado. Actualiza el resultado e inténtalo de nuevo.',
        aliasPickerFailure:
            'No se pudo abrir el selector de objetos de Admin. Actualiza la pestaña Refcheck; si vuelve a ocurrir, busca errores de recursos del selector en la consola del navegador.',
        aliasRepairFailure:
            'No se pudo guardar el destino del alias. Confirma que sea un estado existente que no sea un alias; después, actualiza y vuelve a intentarlo.',
        aliasRepairForbidden:
            'Admin ha denegado el guardado. Inicia sesión en Admin como administrador para usar las acciones del panel.',
        aliasRepairOffline:
            'La conexión de Admin o la instancia Refcheck no está disponible. Actualiza Admin y confirma que Refcheck esté en ejecución.',
        aliasRepairTargetInvalid:
            'El destino seleccionado no es un estado existente sin alias. Elige un estado válido e inténtalo de nuevo.',
        sourceLine: 'Mostrar línea de origen',
        sourceLineReload: 'Actualizar línea de origen',
        sourceLineTitle: 'Línea de origen JavaScript',
        sourceLineNumber: 'Línea',
        sourceLineLoading: 'Cargando línea de origen…',
        sourceLineUnavailable: 'La línea de origen no está disponible o el script ha cambiado desde este análisis.',
        sourceLineTruncated: 'La línea mostrada está abreviada.',
        sourceLineBlockly: 'Los números de línea de Blockly corresponden al código JavaScript generado.',
        ignore: 'Ignorar resultado',
        unignore: 'Dejar de ignorar',
        export: 'Exportar JSON',
        retry: 'Reintentar',
        incomparable: 'No hay ningún análisis anterior comparable',
        offline: 'No hay ninguna instancia Refcheck disponible. Habilita o inicia la instancia en ioBroker Admin.',
        acl: 'Acceso denegado. Inicia sesión en Admin como administrador para usar las acciones del panel.',
        failed: 'La solicitud ha fallado. Inténtalo de nuevo.',
        loading: 'Cargando Refcheck…',
        started: 'Análisis iniciado.',
        already: 'Ya hay un análisis en curso.',
        new: 'nuevos',
        resolved: 'resueltos',
        historyEmpty: 'Los análisis completados aparecerán aquí.',
        settings: 'Elegir una instancia',
        noFindings: 'No hay resultados en este informe.',
        scanError: 'El último análisis notificó un error.',
        scanSourceFailure: 'Error de la fuente',
        scanTimeout: 'Tiempo de escaneo agotado',
        scanFailed: 'Error de escaneo',
        scanStorageFailure: 'Error al guardar resultados',
        download: 'Descargar informe',
        instance: 'Instancia',
        kind: 'Referencia',
        usage: 'Uso',
        expected: 'Esperado',
        actualType: 'Tipo encontrado',
        guidanceToggle: 'Mostrar orientación',
        meaningTitle: '¿Qué significa esto?',
        actionTitle: '¿Qué puedo hacer?',
        meaningMissing:
            'Durante el análisis no se encontró ningún objeto con este ID. Si esta referencia activa debe apuntar a un objeto local, probablemente esté rota.',
        actionMissing:
            'Comprueba el ID y el ajuste que aparecen arriba. Si se ha cambiado el nombre o se ha eliminado el destino, selecciona el objeto correcto o restáuralo. Si el destino remoto es intencional, comprueba primero que esta fuente admita referencias remotas.',
        meaningTypeConflict:
            'El análisis encontró un objeto con este ID, pero su tipo real de objeto ioBroker no coincide con ninguno de los tipos esperados.',
        actionTypeConflict:
            'Compara Esperado con Tipo encontrado. Si el tipo esperado es correcto, elige un objeto de ese tipo; si el destino es correcto, comprueba el ajuste de origen o si la referencia se interpretó correctamente.',
        meaningDynamic:
            'Esta referencia se crea durante la ejecución o contiene un marcador que no se puede reducir a un ID fijo a partir de la configuración guardada. Es una indicación de la comprobación estática, no un error automático ni una búsqueda de objeto fallida.',
        actionDynamic:
            'Si la automatización o la vista funciona, quizá no sea necesario cambiar nada. De lo contrario, revisa la expresión o el valor en tiempo de ejecución y verifica manualmente el ID resultante.',
        meaningUnresolved:
            'Refcheck no pudo determinar ni verificar con seguridad un destino local. El valor guardado puede estar incompleto, ser incierto o quedar fuera del árbol de objetos comprobado; esto por sí solo no demuestra que la referencia esté rota.',
        actionUnresolved:
            'Revisa el ajuste indicado y la cobertura de la fuente. Verifica en su origen las referencias remotas u opcionales intencionadas. Si se necesita un destino local, proporciona o selecciona un ID explícito y vuelve a ejecutar el análisis.',
        meaningInvalid:
            'El analizador específico de la fuente reconoció una configuración de referencia no válida o incompleta. Este resultado no se clasificó mediante una búsqueda normal de existencia del destino.',
        actionInvalid:
            'Revisa el campo indicado y corrígelo según la configuración del adaptador de origen. No crees un destino solo para borrar este resultado; sigue las indicaciones específicas de la fuente cuando estén disponibles.',
        javascriptTargetUnconfigured: 'Destino JavaScript sin configurar',
        meaningJavascriptTargetUnconfigured:
            'Esta llamada a la API de JavaScript o Blockly no tiene un ID de punto de datos explícito, por lo que no hay ningún destino que comprobar.',
        actionJavascriptTargetUnconfigured:
            'Introduce el ID del punto de datos deseado en el script o bloque Blockly, o elimina la llamada si no debe dirigirse a un punto de datos.',
        aliasToAlias: 'El alias apunta a otro alias',
        meaningAliasWithoutTarget:
            'El campo de destino del alias está vacío o no es utilizable. En un alias de lectura/escritura puede faltar solo la dirección indicada; esta entrada no tiene un destino utilizable que comprobar.',
        actionAliasWithoutTarget:
            'Configura el destino deseado para la dirección indicada en la ruta (lectura o escritura). Si no utilizas el alias, elimínalo en lugar de asignarle un destino ficticio.',
        meaningAliasToAlias:
            'El destino configurado del alias es a su vez otro alias. Esta comprobación no admite enlaces entre alias.',
        actionAliasToAlias:
            'Haz que el alias apunte directamente al objeto deseado que no sea un alias. Si la cadena es intencionada, comprueba que sea compatible con tu versión del controlador ioBroker.',
        meaningAliasTargetMissing: 'El alias existe, pero Refcheck no pudo encontrar el estado de destino configurado.',
        actionAliasTargetMissing:
            'Comprueba el ID de destino. Restaura el estado que falta o usa Reparar destino del alias para seleccionar un estado existente que no sea un alias.',
        meaningYahkaUnbound:
            'Este interruptor Yahka no tiene una vinculación activa a un estado ioBroker para su característica On. No había ningún ID de destino que comprobar, por lo que esta indicación de configuración no demuestra que falte un objeto.',
        actionYahkaUnbound:
            'Si el interruptor debe reflejar o controlar un estado ioBroker, configura ese estado para la característica On en Yahka. Si está intencionadamente sin vincular, no hace falta repararlo.',
        meaningYahkaTargetUnconfigured:
            'Esta vinculación Yahka no tiene un ID de destino utilizable, así que Refcheck no pudo buscar un objeto ioBroker.',
        actionYahkaTargetUnconfigured:
            'Si esta característica debe utilizar un estado ioBroker, configura su ID en Yahka. De lo contrario, ajusta o desactiva la característica en lugar de introducir un ID de marcador.',
        location: 'Ubicación',
        text2commandGlobalSetting: 'Ajuste global',
        aliasTarget: 'Destino del alias',
        openScriptObject: 'Abrir el objeto del script en Admin',
        openScriptsTab: 'Abrir la pestaña de scripts JavaScript en Admin',
        openYahkaSettings: 'Abrir los ajustes de Yahka en Admin',
        openSourceSettings: 'Abrir los ajustes del origen en Admin',
        openFindingObject: 'Abrir el objeto del hallazgo en Admin',
        openVis2Editor: 'Abrir el editor de vis-2',
        openAuraFrontend: 'Abrir el frontend de Aura',
        auraFrontendUnavailable:
            'No se pudo resolver de forma segura el enlace del frontend de la instancia Aura seleccionada.',
        vis2EditorUnavailable:
            'No se pudo determinar una instancia web única para el editor de vis-2. Comprueba la configuración del adaptador web y del host.',
        close: 'Cerrar',
        openFinding: 'Abrir detalles',
        loadingMore: 'Cargando más…',
        allLoaded: 'Se han cargado todos los resultados',
        selected: 'Instancia seleccionada',
        durationSeconds: 's',
        exportFailure:
            'No se pudo completar la exportación porque cambiaron los resultados del análisis o falló una solicitud.',
        unknown: 'Desconocido',
    },
    pl: {
        historySources: 'Source coverage',
        historyOldReasons: 'Reasons were not saved for this scan.',
        historyNoReasons: 'No reason was reported for this source.',
        historyReasoninstanceExcluded: 'Instance excluded in scan settings',
        historyReasonscriptsExcluded: 'Scripts excluded in scan settings',
        historyReasonauraProtected: 'PIN-protected Aura content cannot be scanned',
        historyReasonscriptParse: 'Script could not be parsed; check its syntax',
        historyReasonscriptSize: 'Script exceeds the size limit',
        historyReasonscriptCount: 'Script count exceeds the scan limit',
        historyReasonprotectedScript: 'Protected script cannot be scanned',
        historyReasonlistFailed: 'Could not list instances or source objects',
        historyReasonreadFailed: 'Could not read source data',
        historyReasonlimit: 'A scan limit was reached',
        historyReasoninterrupted: 'Scan was interrupted',
        historyReasonfailed: 'Source scan failed',
        historyReasonincomplete: 'Source data could not be scanned completely',
        historyReasondynamic: 'Dynamic references cannot be verified completely',
        historyReasoninvalid: 'Source configuration contains unsupported or invalid data',
        historyReasonother: 'Other source limitation',
        scanSettings: 'Ustawienia skanowania',
        scanSettingsHelp:
            'Wyklucz instancje oraz foldery lub skrypty JavaScript ze skanowania problemów. Pozostałe kontrole pozostają bez zmian.',
        excludeInstance: 'Wyklucz instancję',
        excludeBranch: 'Wyklucz gałąź',
        saveScanSettings: 'Zapisz ustawienia',
        scanSettingsSaved: 'Ustawienia zapisano',
        scanSettingsError: 'Nie można wczytać lub zapisać ustawień.',

        title: 'Kontrola odwołań',
        subtitle: 'Znajdź i śledź błędne odwołania w całym systemie ioBroker.',
        targetUsage: 'Niestandardowe punkty danych',
        referenceSearch: 'Wyszukiwanie odwołań',
        referenceSearchIntro:
            'Wyszukaj dokładne identyfikatory obiektów w zapisanej konfiguracji i obsługiwanych źródłach statycznych. Wyniki opisują sprawdzoną konfigurację, a nie dostęp w czasie działania. Częściowe pokrycie lub brak wyników nie dowodzi, że obiekt nie jest używany.',
        referenceSearchTarget: 'Wpisz dokładny identyfikator obiektu lub prefiks…',
        referenceSearchBrowse: 'Przeglądaj obiekty…',
        referencePickerUnavailable:
            'Lista obiektów Admin jest niedostępna. Przywróć połączenie z Admin i spróbuj ponownie.',
        referenceSearchType: 'Typ obiektu dla podpowiedzi',
        referenceSearchRun: 'Szukaj odwołań',
        referenceSearchNoResults: 'W sprawdzonych danych nie znaleziono pasujących odwołań.',
        referenceSearchConfirmed: 'Odwołanie statyczne',
        referenceSearchUncertain: 'Niepewne dopasowanie tekstu',
        referenceSearchGraph: 'Eksplorator zależności · znane odwołania przychodzące',
        referenceSearchZoomIn: 'Powiększ',
        referenceSearchZoomOut: 'Pomniejsz',
        referenceSearchZoomFit: 'Dopasuj szerokość',
        referenceSuggestionsLimited: 'Wyświetlanych jest maksymalnie 20 sugestii identyfikatorów obiektów.',
        referenceSearchTargetMissing: 'Ten identyfikator obiektu nie wskazuje obecnie na obiekt.',
        historyCompare: 'Porównaj skany',
        historyCompareFrom: 'Wcześniejszy skan',
        historyCompareTo: 'Późniejszy skan',
        historyCompareRun: 'Porównaj wybrane skany',
        historyUnchanged: 'Bez zmian',
        historyNotVerifiable: 'Nie można zweryfikować',
        targetUsageIntro: 'Sprawdza odwołania w konfiguracjach i skryptach. Częściowe pokrycie może pominąć wyniki.',
        targetUsageCheck: 'Sprawdź odwołania',
        targetUsageLoading: 'Sprawdzanie odwołań…',
        targetUsageAwaiting: 'Uruchom sprawdzanie, aby zobaczyć bieżące obiekty i lokalizacje odwołań.',
        targetUsageIncompleteSummary: 'Informacja o częściowym pokryciu',
        targetUsageIncomplete:
            'Ogólne pokrycie jest częściowe. Status „Nieznany” oznacza możliwe, niepotwierdzone odwołanie. Pozostałe elementy bez dokładnego dopasowania są oznaczane jako „Nie znaleziono odwołania”; nie dowodzi to, że nie są używane. Częściowe pokrycie jest pokazywane osobno; lista znalezionych odwołań też może być niepełna.',
        targetUsageUnsupportedTarget: 'Niektórych identyfikatorów nie można wyszukać w tekście skryptu.',
        targetUsageDynamicTargetUsage:
            'Niektóre identyfikatory JavaScript/Blockly są składane w czasie działania (np. getState(prefix + name)). Dynamiczny kandydat bez konkretnego celu pozostaje nieznany, ponieważ nie można ustalić rzeczywistego ID.',
        targetUsageSources: 'Zakres źródeł',
        targetUsageStates: 'Obiekty stanów',
        targetUsageNotReferenced: 'Nie znaleziono odwołania',
        targetUsageUsed: 'Znaleziono odwołanie (potwierdzone)',
        targetUsageUnknown: 'Nieznany',
        targetUsageNotReferencedBadge: 'Brak trafienia',
        targetUsageUsedBadge: 'Używany',
        targetUsageUnknownBadge: 'Niejasny',
        targetUsageStatus: 'Stan odwołania',
        targetUsageSearch: 'Szukaj ID stanu lub lokalizacji…',
        targetUsageReview: 'Pozycje do sprawdzenia',
        targetUsagePrevious: 'Poprzednia',
        targetUsageNext: 'Następna',
        targetUsagePage: 'Strona',
        targetUsageNoStates: 'W zwróconym wyniku nie ma obiektów stanów.',
        targetUsageNoMatches: 'Żaden punkt danych nie pasuje do wybranego filtra.',
        targetUsageScanRunning: 'Poczekaj na zakończenie skanowania brakujących odwołań.',
        targetUsageFailure: 'Nie udało się zakończyć sprawdzania odwołań do obiektów.',
        targetUsageMoreLocations: 'więcej odwołań',
        targetUsageReferenceDetails: 'Odwołania do punktu danych',
        targetUsageReferenceSearch: 'Pokaż w wyszukiwaniu odwołań',
        targetUsageReferenceCount: 'Liczba znalezionych odwołań',
        targetUsageObjectConfiguration: 'Konfiguracja obiektu',
        targetUsageObjectScanIncomplete:
            'Sprawdzanie konfiguracji obiektów jest niepełne; niektóre odwołania mogą brakować.',
        targetUsageNoReferences: 'Nie znaleziono odwołań w sprawdzonych źródłach.',
        targetUsageStateListLimit:
            'Lista stanów została ograniczona do 100 000 pozycji; zliczenia obejmują tylko zwrócone pozycje.',
        targetUsageManualObjects: 'Ręcznie utworzone niestandardowe punkty danych',
        referenceIssuesTab: 'Problemy z referencjami',
        findings: 'Wyniki',
        history: 'Historia',
        historyIntro: 'Przeglądaj ukończone skanowania i porównuj zapisane podsumowania wyników.',
        start: 'Rozpocznij skanowanie',
        scanning: 'Trwa skanowanie',
        lastScan: 'Ostatnie skanowanie',
        coverage: 'Zakres kontroli',
        sources: 'Źródła',
        integrationSucceeded: 'pomyślnie',
        integrationFailed: 'niepowodzeń',
        all: 'Pokaż wszystkie wyniki',
        noReport: 'Uruchom pierwsze skanowanie, aby sprawdzić stan odwołań w systemie.',
        partial:
            'Niektórych źródeł nie udało się w pełni sprawdzić. Przed interpretacją wyników przejrzyj zakres kontroli.',
        empty: 'Żaden wynik nie pasuje do tych filtrów.',
        search: 'Szukaj ID lub lokalizacji…',
        source: 'Wszystkie źródła',
        sourceName: 'Źródło',
        aliases: 'Aliasy',
        generatedBlockly: 'Wygenerowany kod Blockly',
        outcome: 'Wszystkie typy wyników',
        outcomeMenuLabel: 'Wybierz typy wyników',
        outcomeMenuHint: 'Wybierz dowolne połączenie. Bez wybranych typów wyświetlane są wszystkie wyniki.',
        outcomeSelectionClear: 'Wszystkie typy wyników',
        status: 'Wszystkie statusy',
        active: 'Aktywne',
        inactive: 'Nieaktywne',
        stale: 'Nieaktualne',
        ignored: 'Zignorowane',
        missing: 'Brak celu',
        typeConflict: 'Konflikt typów',
        dynamic: 'Dynamiczne odwołanie',
        unresolved: 'Nierozstrzygnięte',
        invalid: 'Nieprawidłowe odwołanie',
        aliasWithoutTarget: 'Alias bez celu',
        yahkaWithoutBinding: 'Urządzenie Yahka bez powiązania z punktem danych',
        yahkaWithoutTarget: 'Powiązanie Yahka bez celu',
        complete: 'Pełny',
        partialCoverage: 'Częściowy',
        notInstalled: 'Niezainstalowany',
        skipped: 'Pominięty',
        error: 'Błąd',
        found: 'wyników',
        details: 'Szczegóły wyniku',
        copy: 'Kopiuj ID',
        copied: 'ID skopiowano do schowka.',
        copyFailed: 'Nie udało się skopiować ID. Zaznacz je i skopiuj ręcznie z powyższych szczegółów.',
        repairAlias: 'Napraw cel aliasu',
        findingPrimaryActions: 'Napraw lub otwórz',
        findingOtherActions: 'Pozostałe działania',
        findingIgnoreActions: 'Ignoruj',
        findingDestructiveActions: 'Usuwanie',
        removeAliasObject: 'Usuń obiekt aliasu',
        aliasObjectStale: 'Alias lub raport uległ zmianie. Odśwież wynik i spróbuj ponownie.',
        aliasBatchTitle: 'Sprawdź usuwanie aliasów',
        aliasBatchSelectOne: 'Wybierz alias',
        aliasBatchSelectHint:
            'Użyj pól wyboru obok kwalifikujących się wyników aliasów, aby wybrać odpowiadające im obiekty Alias do przeglądu przed usunięciem.',
        aliasBatchSelectAll: 'Wybierz do 25 kwalifikujących się aliasów z filtra',
        aliasBatchFirst25Selected: 'Ponad 25 kwalifikujących się aliasów pasuje do filtra. Wybrano pierwsze 25.',
        aliasBatchClear: 'Wyczyść wybór',
        aliasBatchSelected: 'Wybrane aliasy',
        aliasBatchPrepare: 'Sprawdź usuwanie',
        aliasBatchPreparing: 'Przygotowywanie usunięcia aliasów…',
        aliasBatchBackupReady: 'Zweryfikowana prywatna kopia zapasowa jest gotowa',
        aliasBatchBackupPreview: 'Podgląd: symulowana kopia zapasowa',
        aliasBatchBackupDownload: 'Pobierz kopię zapasową',
        aliasBatchBackupFormat: 'Format importu JSON przeglądarki obiektów Admin z pełnymi definicjami obiektów.',
        aliasBatchBackupRetention:
            'Przechowywana prywatnie w katalogu danych instancji do ręcznego usunięcia lub usunięcia tych danych. Maksymalnie 32 kopie; brak automatycznego czyszczenia.',
        aliasBatchBackupRestore:
            'Przywróć przez Admin > Obiekty > Import. Przywracane są tylko definicje, nie wartości ani historia stanów; może to odtworzyć usuniętą konfigurację aliasu. Przed importem sprawdź jego podgląd w Admin: istniejący obiekt o tym samym ID może zostać nadpisany.',
        aliasBatchCoverageWarning:
            'Pokrycie przychodzących odwołań jest niepełne. Brak wyników nie dowodzi bezpieczeństwa ani braku użycia. Usunięcie może uszkodzić zależną konfigurację.',
        aliasBatchKnownReferences: 'Znane przychodzące odwołania',
        aliasBatchNoReferences:
            'Nie znaleziono dokładnych odwołań w sprawdzonej konfiguracji; nie dowodzi to braku zależności.',

        aliasBatchRiskAcknowledgement:
            'Sprawdziłem(-am) ID i odwołania oraz rozumiem, że niepełne pokrycie może ukrywać zależności.',
        aliasBatchReviewWarning:
            'Przed potwierdzeniem sprawdź wszystkie ID aliasów/celów, kopię zapasową i ostrzeżenie o pokryciu.',
        aliasBatchConfirm: 'Usuń wybrane aliasy',
        aliasBatchDeleting: 'Usuwanie…',
        aliasBatchResult: 'Wyniki usuwania',
        aliasBatchDeleted: 'Usunięto',
        aliasBatchSkipped: 'Pominięto',
        aliasBatchFailed: 'Niepowodzenie',
        aliasBatchReferencesChanged: 'Odwołania przychodzące uległy zmianie. Przygotuj usunięcie ponownie.',
        aliasBatchStoppedAfterReferenceChange:
            'Usuwanie zatrzymano z powodu zmiany odwołań przychodzących. Przygotuj je ponownie.',
        aliasBatchReferenceCheckFailed: 'Nie można sprawdzić odwołań przychodzących. Przygotuj usunięcie ponownie.',
        aliasBatchError: 'Nie można przygotować ani potwierdzić operacji. Odśwież wyniki i spróbuj ponownie.',
        aliasBatchSelectLimitExceeded: 'Limit partii to 25. Zawęź filtr lub wybierz mniej widocznych wyników.',
        aliasBatchNoEligible: 'Ten filtr nie zawiera kwalifikujących się wyników aliasów.',
        aliasObjectForbidden:
            'Admin odrzucił żądanie. Zaloguj się do Admin jako administrator, aby używać działań pulpitu.',
        enumSource: 'Enum',
        enumMemberError: 'Błąd enuma',
        enumMember: 'Element enuma',
        meaningEnumMemberMissing:
            'Enum IoT wskazuje cel, który już nie istnieje. Błąd dotyczy tego elementu enuma, a nie urządzenia IoT.',
        actionEnumMemberMissing:
            'Sprawdź identyfikator enuma i wartość elementu. Jeśli ten nieaktualny wpis nie jest już potrzebny, usuń poniżej tylko ten element; Refcheck poprosi o potwierdzenie i ponowi skanowanie.',
        removeEnumMember: 'Usuń nieaktualny element enuma',
        confirmRemoveEnumMember: 'Usunąć dokładnie ten element z enuma? Tej operacji nie można cofnąć.',
        enumMemberRemoving: 'Usuwanie elementu enuma…',
        enumMemberSuccess: 'Nieaktualny element enuma usunięto. Rozpoczęto nowe skanowanie.',
        enumMemberStale: 'Raport lub element enuma uległ zmianie. Odśwież wynik i spróbuj ponownie.',
        enumMemberFailure:
            'Nie udało się usunąć tego elementu enuma. Mógł ulec zmianie; odśwież wynik i spróbuj ponownie.',
        aliasPickerTitle: 'Wybierz cel aliasu',
        aliasRepairLoading: 'Ładowanie punktów danych…',
        aliasRepairSaving: 'Aktualizowanie celu aliasu…',
        aliasRepairSuccess: 'Cel aliasu został zaktualizowany. Rozpoczęto nowe skanowanie.',
        aliasRepairStale: 'Alias lub skanowanie uległy zmianie. Odśwież wynik i spróbuj ponownie.',
        aliasPickerFailure:
            'Nie udało się otworzyć selektora obiektów Admin. Odśwież kartę Refcheck; jeśli problem się powtórzy, sprawdź w konsoli przeglądarki błędy zasobów selektora.',
        aliasRepairFailure:
            'Nie udało się zapisać celu aliasu. Upewnij się, że cel jest istniejącym stanem, który nie jest aliasem, a następnie odśwież stronę i spróbuj ponownie.',
        aliasRepairForbidden:
            'Admin odmówił zapisu. Zaloguj się do Admin jako administrator, aby używać działań pulpitu.',
        aliasRepairOffline:
            'Połączenie z Admin lub instancja Refcheck są niedostępne. Odśwież Admin i sprawdź, czy Refcheck działa.',
        aliasRepairTargetInvalid:
            'Wybrany cel nie jest istniejącym stanem bez aliasu. Wybierz prawidłowy stan i spróbuj ponownie.',
        sourceLine: 'Pokaż wiersz źródła',
        sourceLineReload: 'Odśwież wiersz źródła',
        sourceLineTitle: 'Wiersz źródła JavaScript',
        sourceLineNumber: 'Wiersz',
        sourceLineLoading: 'Ładowanie wiersza źródła…',
        sourceLineUnavailable: 'Wiersz źródła jest niedostępny albo skrypt zmienił się od czasu tego skanowania.',
        sourceLineTruncated: 'Wyświetlany wiersz został skrócony.',
        sourceLineBlockly: 'Numery wierszy Blockly odnoszą się do wygenerowanego kodu JavaScript.',
        ignore: 'Ignoruj wynik',
        unignore: 'Przestań ignorować',
        export: 'Eksportuj JSON',
        retry: 'Ponów próbę',
        incomparable: 'Brak porównywalnego poprzedniego skanowania',
        offline: 'Brak dostępnej instancji Refcheck. Włącz lub uruchom instancję w ioBroker Admin.',
        acl: 'Odmowa dostępu. Zaloguj się do Admin jako administrator, aby używać działań pulpitu.',
        failed: 'Żądanie nie powiodło się. Spróbuj ponownie.',
        loading: 'Ładowanie Refcheck…',
        started: 'Rozpoczęto skanowanie.',
        already: 'Skanowanie jest już uruchomione.',
        new: 'nowe',
        resolved: 'rozwiązane',
        historyEmpty: 'Tutaj pojawią się zakończone skanowania.',
        settings: 'Wybierz instancję',
        noFindings: 'W tym raporcie nie ma wyników.',
        scanError: 'Ostatnie skanowanie zgłosiło błąd.',
        scanSourceFailure: 'Błąd źródła skanowania',
        scanTimeout: 'Przekroczono czas skanowania',
        scanFailed: 'Błąd skanowania',
        scanStorageFailure: 'Błąd zapisu wyników',
        download: 'Pobierz raport',
        instance: 'Instancja',
        kind: 'Odwołanie',
        usage: 'Użycie',
        expected: 'Oczekiwany',
        actualType: 'Znaleziony typ',
        guidanceToggle: 'Pokaż objaśnienia',
        meaningTitle: 'Co to oznacza?',
        actionTitle: 'Co mogę zrobić?',
        meaningMissing:
            'Podczas skanowania nie znaleziono obiektu o tym ID. Jeśli to aktywne odwołanie powinno wskazywać obiekt lokalny, prawdopodobnie jest uszkodzone.',
        actionMissing:
            'Sprawdź ID i ustawienie pokazane powyżej. Jeśli cel zmieniono lub usunięto, wybierz właściwy obiekt albo go przywróć. W przypadku celowo zdalnego celu najpierw sprawdź, czy to źródło obsługuje zdalne odwołania.',
        meaningTypeConflict:
            'Skanowanie znalazło obiekt o tym ID, ale jego rzeczywisty typ obiektu ioBroker nie pasuje do żadnego z oczekiwanych typów.',
        actionTypeConflict:
            'Porównaj wartości Oczekiwany i Znaleziony typ. Jeśli oczekiwany typ jest prawidłowy, wybierz obiekt tego typu; jeśli cel jest prawidłowy, sprawdź ustawienie źródła lub interpretację odwołania.',
        meaningDynamic:
            'To odwołanie jest tworzone podczas działania lub zawiera symbol zastępczy, którego nie da się sprowadzić do jednego stałego ID na podstawie zapisanej konfiguracji. To wskazówka analizy statycznej, a nie automatyczny błąd ani nieudane wyszukiwanie obiektu.',
        actionDynamic:
            'Jeśli automatyzacja lub widok działa, zmiana może nie być potrzebna. W przeciwnym razie sprawdź wyrażenie lub wartość w czasie działania i ręcznie zweryfikuj wynikowe ID.',
        meaningUnresolved:
            'Refcheck nie może określić ani wiarygodnie zweryfikować lokalnego celu. Zapisana wartość może być niekompletna, niepewna lub znajdować się poza sprawdzanym drzewem obiektów; samo to nie dowodzi, że odwołanie jest uszkodzone.',
        actionUnresolved:
            'Sprawdź wskazane ustawienie i zakres kontroli źródła. Zamierzone zdalne lub opcjonalne odwołania zweryfikuj w ich źródle. Jeśli wymagany jest cel lokalny, podaj lub wybierz jawne ID i ponownie uruchom skanowanie.',
        meaningInvalid:
            'Parser właściwy dla źródła rozpoznał nieprawidłową lub niekompletną konfigurację odwołania. Wynik nie został sklasyfikowany przez zwykłe sprawdzenie istnienia celu.',
        actionInvalid:
            'Sprawdź wskazane pole i popraw je zgodnie z konfiguracją adaptera źródłowego. Nie twórz celu tylko po to, aby usunąć ten wynik; jeśli są dostępne, skorzystaj ze wskazówek właściwych dla źródła.',
        javascriptTargetUnconfigured: 'Nie skonfigurowano celu JavaScript',
        meaningJavascriptTargetUnconfigured:
            'To wywołanie API JavaScript lub Blockly nie zawiera jawnego ID punktu danych, więc nie ma celu, który można sprawdzić.',
        actionJavascriptTargetUnconfigured:
            'Wpisz wymagane ID punktu danych w skrypcie lub bloku Blockly albo usuń wywołanie, jeśli nie powinno wskazywać punktu danych.',
        aliasToAlias: 'Alias wskazuje na inny alias',
        meaningAliasWithoutTarget:
            'Pokazane pole celu aliasu jest puste lub nieużyteczne. W przypadku aliasu do odczytu/zapisu może brakować tylko wskazanego kierunku; dla tego wpisu nie ma użytecznego celu do sprawdzenia.',
        actionAliasWithoutTarget:
            'Skonfiguruj żądany cel dla kierunku wskazanego w ścieżce (odczyt lub zapis). Jeśli alias nie jest używany, usuń go zamiast przypisywać mu fikcyjny cel.',
        meaningAliasToAlias:
            'Skonfigurowany cel aliasu sam jest innym aliasem. Ta kontrola nie obsługuje odwołań alias-do-aliasu.',
        actionAliasToAlias:
            'Ustaw bezpośrednie wskazanie aliasu na właściwy obiekt, który nie jest aliasem. Jeśli łańcuch jest zamierzony, sprawdź, czy obsługuje go używana wersja kontrolera ioBroker.',
        meaningAliasTargetMissing: 'Alias istnieje, ale Refcheck nie znalazł skonfigurowanego stanu docelowego.',
        actionAliasTargetMissing:
            'Sprawdź ID celu. Przywróć brakujący stan lub użyj opcji Napraw cel aliasu, aby wybrać istniejący stan bez aliasu.',
        meaningYahkaUnbound:
            'Ten przełącznik Yahka nie ma aktywnego powiązania ze stanem ioBroker dla właściwości On. Nie było ID celu do sprawdzenia, więc ta wskazówka konfiguracji nie świadczy o braku obiektu.',
        actionYahkaUnbound:
            'Jeśli przełącznik ma odzwierciedlać stan ioBroker lub nim sterować, skonfiguruj ten stan dla właściwości On w Yahka. Jeśli brak powiązania jest zamierzony, naprawa nie jest potrzebna.',
        meaningYahkaTargetUnconfigured:
            'To powiązanie Yahka nie ma użytecznego ID celu, więc Refcheck nie mógł wyszukać obiektu ioBroker.',
        actionYahkaTargetUnconfigured:
            'Jeśli ta właściwość ma używać stanu ioBroker, skonfiguruj jego ID w Yahka. W przeciwnym razie zmień lub wyłącz tę właściwość zamiast wpisywać zastępcze ID.',
        location: 'Lokalizacja',
        text2commandGlobalSetting: 'Ustawienie globalne',
        aliasTarget: 'Cel aliasu',
        openScriptObject: 'Otwórz obiekt skryptu w Admin',
        openScriptsTab: 'Otwórz kartę skryptów JavaScript w Admin',
        openYahkaSettings: 'Otwórz ustawienia Yahka w Admin',
        openSourceSettings: 'Otwórz ustawienia źródła w Admin',
        openFindingObject: 'Otwórz obiekt problemu w Admin',
        openVis2Editor: 'Otwórz edytor vis-2',
        openAuraFrontend: 'Otwórz frontend Aura',
        auraFrontendUnavailable: 'Nie można bezpiecznie rozwiązać linku do frontendu wybranej instancji Aura.',
        vis2EditorUnavailable:
            'Nie można jednoznacznie ustalić instancji web dla edytora vis-2. Sprawdź konfigurację adaptera web i hosta.',
        close: 'Zamknij',
        openFinding: 'Otwórz szczegóły',
        loadingMore: 'Ładowanie kolejnych…',
        allLoaded: 'Wszystkie wyniki zostały załadowane',
        selected: 'Wybrana instancja',
        durationSeconds: 's',
        exportFailure:
            'Nie udało się ukończyć eksportu, ponieważ wyniki skanowania uległy zmianie lub żądanie zakończyło się niepowodzeniem.',
        unknown: 'Nieznany',
    },
    uk: {
        historySources: 'Source coverage',
        historyOldReasons: 'Reasons were not saved for this scan.',
        historyNoReasons: 'No reason was reported for this source.',
        historyReasoninstanceExcluded: 'Instance excluded in scan settings',
        historyReasonscriptsExcluded: 'Scripts excluded in scan settings',
        historyReasonauraProtected: 'PIN-protected Aura content cannot be scanned',
        historyReasonscriptParse: 'Script could not be parsed; check its syntax',
        historyReasonscriptSize: 'Script exceeds the size limit',
        historyReasonscriptCount: 'Script count exceeds the scan limit',
        historyReasonprotectedScript: 'Protected script cannot be scanned',
        historyReasonlistFailed: 'Could not list instances or source objects',
        historyReasonreadFailed: 'Could not read source data',
        historyReasonlimit: 'A scan limit was reached',
        historyReasoninterrupted: 'Scan was interrupted',
        historyReasonfailed: 'Source scan failed',
        historyReasonincomplete: 'Source data could not be scanned completely',
        historyReasondynamic: 'Dynamic references cannot be verified completely',
        historyReasoninvalid: 'Source configuration contains unsupported or invalid data',
        historyReasonother: 'Other source limitation',
        scanSettings: 'Налаштування сканування',
        scanSettingsHelp:
            'Виключіть екземпляри та папки або скрипти JavaScript з пошуку проблем. Інші перевірки не зміняться.',
        excludeInstance: 'Виключити екземпляр',
        excludeBranch: 'Виключити гілку',
        saveScanSettings: 'Зберегти налаштування',
        scanSettingsSaved: 'Налаштування збережено',
        scanSettingsError: 'Не вдалося завантажити або зберегти налаштування.',

        title: 'Перевірка посилань',
        subtitle: 'Знаходьте й відстежуйте пошкоджені посилання у вашій системі ioBroker.',
        targetUsage: 'Користувацькі точки даних',
        referenceSearch: 'Пошук посилань',
        referenceSearchIntro:
            'Шукайте точні ID об’єктів у збереженій конфігурації та підтримуваних статичних джерелах. Результати показують перевірену конфігурацію, а не звернення під час виконання. Часткове покриття або відсутність збігів не доводять, що об’єкт не використовується.',
        referenceSearchTarget: 'Введіть точний ID об’єкта або префікс…',
        referenceSearchBrowse: 'Переглянути об’єкти…',
        referencePickerUnavailable:
            'Список об’єктів Admin недоступний. Відновіть з’єднання з Admin і спробуйте ще раз.',
        referenceSearchType: 'Тип об’єкта для підказок',
        referenceSearchRun: 'Шукати посилання',
        referenceSearchNoResults: 'У перевірених даних відповідних посилань не знайдено.',
        referenceSearchConfirmed: 'Статичне посилання',
        referenceSearchUncertain: 'Невпевнений текстовий збіг',
        referenceSearchGraph: 'Оглядач залежностей · відомі вхідні посилання',
        referenceSearchZoomIn: 'Збільшити',
        referenceSearchZoomOut: 'Зменшити',
        referenceSearchZoomFit: 'Вписати за шириною',
        referenceSuggestionsLimited: 'Показано не більше 20 варіантів ID об’єктів.',
        referenceSearchTargetMissing: 'Об’єкт із цим ID наразі не знайдено.',
        historyCompare: 'Порівняти сканування',
        historyCompareFrom: 'Попереднє сканування',
        historyCompareTo: 'Наступне сканування',
        historyCompareRun: 'Порівняти вибрані сканування',
        historyUnchanged: 'Без змін',
        historyNotVerifiable: 'Неможливо перевірити',
        targetUsageIntro: 'Перевіряє посилання в конфігураціях і скриптах. Часткове охоплення може пропустити збіги.',
        targetUsageCheck: 'Перевірити посилання',
        targetUsageLoading: 'Перевірка посилань…',
        targetUsageAwaiting: 'Запустіть перевірку, щоб переглянути поточні об’єкти та розташування посилань.',
        targetUsageIncompleteSummary: 'Повідомлення про часткове охоплення',
        targetUsageIncomplete:
            'Загальне охоплення часткове. Статус «Невідомо» позначає можливе непідтверджене посилання. Для інших об’єктів без точного збігу показується «Посилання не знайдено»; це не доводить, що вони не використовуються. Часткове охоплення показується окремо; список знайдених посилань також може бути неповним.',
        targetUsageUnsupportedTarget: 'Деякі ідентифікатори неможливо знайти в тексті скрипта.',
        targetUsageDynamicTargetUsage:
            'Деякі ID JavaScript/Blockly формуються під час виконання (наприклад, getState(prefix + name)). Динамічний кандидат без конкретної цілі залишається невідомим, оскільки фактичний ID визначити неможливо.',
        targetUsageSources: 'Охоплення джерел',
        targetUsageStates: 'Об’єкти станів',
        targetUsageNotReferenced: 'Посилання не знайдено',
        targetUsageUsed: 'Використовується (підтверджено)',
        targetUsageUnknown: 'Невідомо',
        targetUsageNotReferencedBadge: 'Немає збігу',
        targetUsageUsedBadge: 'Використовується',
        targetUsageUnknownBadge: 'Неясно',
        targetUsageStatus: 'Стан посилання',
        targetUsageSearch: 'Пошук за ID стану або розташуванням…',
        targetUsageReview: 'Кандидати для перевірки',
        targetUsagePrevious: 'Назад',
        targetUsageNext: 'Далі',
        targetUsagePage: 'Сторінка',
        targetUsageNoStates: 'У повернутому результаті немає об’єктів станів.',
        targetUsageNoMatches: 'Жодна точка даних не відповідає вибраному фільтру.',
        targetUsageScanRunning: 'Дочекайтеся завершення сканування відсутніх посилань.',
        targetUsageFailure: 'Не вдалося завершити перевірку посилань на об’єкти.',
        targetUsageMoreLocations: 'інші посилання',
        targetUsageReferenceDetails: 'Посилання на точку даних',
        targetUsageReferenceSearch: 'Показати в пошуку посилань',
        targetUsageReferenceCount: 'Кількість знайдених посилань',
        targetUsageObjectConfiguration: 'Конфігурація об’єкта',
        targetUsageObjectScanIncomplete: 'Перевірка конфігурації об’єктів неповна; деякі збіги можуть бути відсутні.',
        targetUsageNoReferences: 'У перевірених джерелах посилань не знайдено.',
        targetUsageStateListLimit:
            'Список станів обмежено 100 000 елементами; підрахунки охоплюють лише повернуті елементи.',
        targetUsageManualObjects: 'Вручну створені користувацькі точки даних',
        referenceIssuesTab: 'Проблеми з посиланнями',
        findings: 'Результати',
        history: 'Історія',
        historyIntro: 'Переглядайте завершені сканування та порівнюйте збережені зведення результатів.',
        start: 'Почати сканування',
        scanning: 'Триває сканування',
        lastScan: 'Останнє сканування',
        coverage: 'Охоплення',
        sources: 'Джерела',
        integrationSucceeded: 'успішно',
        integrationFailed: 'з помилкою',
        all: 'Переглянути всі результати',
        noReport: 'Запустіть перше сканування, щоб перевірити стан посилань у системі.',
        partial: 'Деякі джерела не вдалося перевірити повністю. Перегляньте охоплення, перш ніж тлумачити результати.',
        empty: 'Немає результатів, що відповідають цим фільтрам.',
        search: 'Пошук за ID або розташуванням…',
        source: 'Усі джерела',
        sourceName: 'Джерело',
        aliases: 'Псевдоніми',
        generatedBlockly: 'Згенерований код Blockly',
        outcome: 'Усі типи результатів',
        outcomeMenuLabel: 'Виберіть типи результатів',
        outcomeMenuHint: 'Виберіть будь-яке поєднання. Якщо не вибрано жодного типу, показуються всі результати.',
        outcomeSelectionClear: 'Усі типи результатів',
        status: 'Усі стани',
        active: 'Активні',
        inactive: 'Неактивні',
        stale: 'Застарілі',
        ignored: 'Ігноровані',
        missing: 'Ціль відсутня',
        typeConflict: 'Конфлікт типів',
        dynamic: 'Динамічне посилання',
        unresolved: 'Не визначено',
        invalid: 'Некоректне посилання',
        aliasWithoutTarget: 'Псевдонім без цілі',
        yahkaWithoutBinding: 'Пристрій Yahka без прив’язки до точки даних',
        yahkaWithoutTarget: 'Прив’язка Yahka без цілі',
        complete: 'Повне',
        partialCoverage: 'Часткове',
        notInstalled: 'Не встановлено',
        skipped: 'Пропущено',
        error: 'Помилка',
        found: 'результатів',
        details: 'Докладно про результат',
        copy: 'Копіювати ID',
        copied: 'ID скопійовано до буфера обміну.',
        copyFailed: 'Не вдалося скопіювати ID. Виділіть і скопіюйте його вручну з наведених вище відомостей.',
        repairAlias: 'Виправити ціль псевдоніма',
        findingPrimaryActions: 'Виправити або відкрити',
        findingOtherActions: 'Інші дії',
        findingIgnoreActions: 'Ігнорувати',
        findingDestructiveActions: 'Видалення',
        removeAliasObject: 'Видалити об’єкт псевдоніма',
        aliasObjectStale: 'Псевдонім або звіт змінився. Оновіть результат і спробуйте ще раз.',
        aliasBatchTitle: 'Перевірити видалення псевдонімів',
        aliasBatchSelectOne: 'Вибрати аліас',
        aliasBatchSelectHint:
            'Використовуйте прапорці поруч із відповідними результатами псевдонімів, щоб вибрати відповідні об’єкти Alias для перевірки перед видаленням.',
        aliasBatchSelectAll: 'Вибрати до 25 придатних аліасів за фільтром',
        aliasBatchFirst25Selected: 'Знайдено понад 25 придатних аліасів. Вибрано перші 25.',
        aliasBatchClear: 'Очистити вибір',
        aliasBatchSelected: 'Вибрані псевдоніми',
        aliasBatchPrepare: 'Перевірити видалення',
        aliasBatchPreparing: 'Підготовка видалення аліасів…',
        aliasBatchBackupReady: 'Перевірена приватна резервна копія готова',
        aliasBatchBackupPreview: 'Попередній перегляд: імітація резервної копії',
        aliasBatchBackupDownload: 'Завантажити копію резервної копії',
        aliasBatchBackupFormat: 'Формат JSON для імпорту в браузер об’єктів Admin із повними визначеннями об’єктів.',
        aliasBatchBackupRetention:
            'Зберігається приватно в каталозі даних екземпляра до ручного видалення або видалення даних екземпляра. До 32 копій; автоматичного очищення немає.',
        aliasBatchBackupRestore:
            'Відновлення через Admin > Об’єкти > Імпорт. Відновлюються лише визначення об’єктів, не значення/історія станів; імпорт може відновити видалену конфігурацію псевдоніма. Перед імпортом перегляньте попередній перегляд Admin: наявний об’єкт із таким самим ID може бути перезаписаний.',
        aliasBatchCoverageWarning:
            'Покриття вхідних посилань неповне. Відсутність збігів не доводить безпеку чи невикористання. Видалення може порушити залежну конфігурацію.',
        aliasBatchKnownReferences: 'Відомі вхідні посилання',
        aliasBatchNoReferences:
            'У перевіреній конфігурації точних посилань не знайдено; це не доводить відсутність залежностей.',

        aliasBatchRiskAcknowledgement:
            'Я перевірив(-ла) ID і посилання та розумію, що неповне покриття може приховати залежності.',
        aliasBatchReviewWarning:
            'Перед підтвердженням перевірте всі ID псевдонімів/цілей, резервну копію та попередження про покриття.',
        aliasBatchConfirm: 'Видалити вибрані псевдоніми',
        aliasBatchDeleting: 'Видалення…',
        aliasBatchResult: 'Результати видалення',
        aliasBatchDeleted: 'Видалено',
        aliasBatchSkipped: 'Пропущено',
        aliasBatchFailed: 'Помилка',
        aliasBatchReferencesChanged: 'Вхідні посилання змінилися. Підготуйте видалення знову.',
        aliasBatchStoppedAfterReferenceChange:
            'Видалення зупинено через зміну вхідних посилань. Підготуйте його знову.',
        aliasBatchReferenceCheckFailed: 'Не вдалося перевірити вхідні посилання. Підготуйте видалення знову.',
        aliasBatchError: 'Не вдалося підготувати або підтвердити пакет. Оновіть результати й повторіть спробу.',
        aliasBatchSelectLimitExceeded: 'Ліміт пакета — 25. Звузьте фільтр або виберіть менше видимих результатів.',
        aliasBatchNoEligible: 'У цьому фільтрі немає придатних результатів псевдонімів.',
        aliasObjectForbidden:
            'Admin відхилив запит. Увійдіть в Admin як адміністратор, щоб використовувати дії панелі.',
        enumSource: 'Перелік',
        enumMemberError: 'Помилка переліку',
        enumMember: 'Елемент переліку',
        meaningEnumMemberMissing:
            'Перелік IoT посилається на ціль, якої більше не існує. Помилка стосується цього елемента переліку, а не пристрою IoT.',
        actionEnumMemberMissing:
            'Перевірте ID переліку та значення елемента. Якщо цей застарілий запис більше не потрібен, видаліть нижче лише цей елемент; Refcheck попросить підтвердження та запустить повторне сканування.',
        removeEnumMember: 'Видалити застарілий елемент переліку',
        confirmRemoveEnumMember: 'Видалити саме цей елемент із переліку? Цю дію не можна скасувати.',
        enumMemberRemoving: 'Видалення елемента переліку…',
        enumMemberSuccess: 'Застарілий елемент переліку видалено. Запущено нове сканування.',
        enumMemberStale: 'Звіт або елемент переліку змінився. Оновіть результат і повторіть спробу.',
        enumMemberFailure:
            'Не вдалося видалити цей елемент. Можливо, він змінився; оновіть результат і повторіть спробу.',
        aliasPickerTitle: 'Виберіть ціль псевдоніма',
        aliasRepairLoading: 'Завантаження точок даних…',
        aliasRepairSaving: 'Оновлення цілі псевдоніма…',
        aliasRepairSuccess: 'Ціль псевдоніма оновлено. Запущено нове сканування.',
        aliasRepairStale: 'Псевдонім або результати сканування змінилися. Оновіть результат і повторіть спробу.',
        aliasPickerFailure:
            'Не вдалося відкрити засіб вибору об’єктів Admin. Оновіть вкладку Refcheck; якщо помилка повториться, перевірте консоль браузера на помилки ресурсів засобу вибору.',
        aliasRepairFailure:
            'Не вдалося зберегти ціль псевдоніма. Переконайтеся, що це наявний стан, який не є псевдонімом, потім оновіть сторінку й повторіть спробу.',
        aliasRepairForbidden:
            'Admin відхилив збереження. Увійдіть в Admin як адміністратор, щоб використовувати дії панелі.',
        aliasRepairOffline:
            'Підключення Admin або екземпляр Refcheck недоступні. Оновіть Admin і переконайтеся, що Refcheck запущено.',
        aliasRepairTargetInvalid:
            'Вибрана ціль не є наявним станом без псевдоніма. Виберіть допустимий стан і повторіть спробу.',
        sourceLine: 'Показати рядок джерела',
        sourceLineReload: 'Оновити рядок джерела',
        sourceLineTitle: 'Рядок вихідного коду JavaScript',
        sourceLineNumber: 'Рядок',
        sourceLineLoading: 'Завантаження рядка джерела…',
        sourceLineUnavailable: 'Рядок джерела недоступний або скрипт змінився після цього сканування.',
        sourceLineTruncated: 'Показаний рядок скорочено.',
        sourceLineBlockly: 'Номери рядків Blockly відповідають згенерованому коду JavaScript.',
        ignore: 'Ігнорувати результат',
        unignore: 'Не ігнорувати',
        export: 'Експортувати JSON',
        retry: 'Повторити',
        incomparable: 'Немає зіставного попереднього сканування',
        offline: 'Немає доступного екземпляра Refcheck. Увімкніть або запустіть екземпляр в ioBroker Admin.',
        acl: 'Доступ заборонено. Увійдіть в Admin як адміністратор, щоб використовувати дії панелі.',
        failed: 'Не вдалося виконати запит. Повторіть спробу.',
        loading: 'Завантаження Refcheck…',
        started: 'Сканування розпочато.',
        already: 'Сканування вже виконується.',
        new: 'нових',
        resolved: 'усунуто',
        historyEmpty: 'Завершені сканування з’являться тут.',
        settings: 'Виберіть екземпляр',
        noFindings: 'У цьому звіті немає результатів.',
        scanError: 'Під час останнього сканування сталася помилка.',
        scanSourceFailure: 'Помилка джерела сканування',
        scanTimeout: 'Час сканування вичерпано',
        scanFailed: 'Помилка сканування',
        scanStorageFailure: 'Помилка збереження результатів',
        download: 'Завантажити звіт',
        instance: 'Екземпляр',
        kind: 'Посилання',
        usage: 'Використання',
        expected: 'Очікується',
        actualType: 'Знайдений тип',
        guidanceToggle: 'Показати пояснення',
        meaningTitle: 'Що це означає?',
        actionTitle: 'Що можна зробити?',
        meaningMissing:
            'Під час сканування не знайдено об’єкта з цим ID. Якщо це активне посилання має вказувати на локальний об’єкт, імовірно, воно пошкоджене.',
        actionMissing:
            'Перевірте ID і наведене вище налаштування. Якщо ціль перейменували або видалили, виберіть правильний об’єкт або відновіть його. Для навмисно віддаленої цілі спершу перевірте, чи підтримує це джерело віддалені посилання.',
        meaningTypeConflict:
            'Сканування знайшло об’єкт із цим ID, але його фактичний тип об’єкта ioBroker не відповідає жодному з очікуваних типів.',
        actionTypeConflict:
            'Порівняйте значення «Очікується» та «Знайдений тип». Якщо очікуваний тип правильний, виберіть об’єкт цього типу; якщо правильна ціль, перевірте налаштування джерела або тлумачення посилання.',
        meaningDynamic:
            'Це посилання створюється під час виконання або містить шаблон, який неможливо звести до одного фіксованого ID за збереженою конфігурацією. Це підказка статичної перевірки, а не автоматична помилка чи невдалий пошук об’єкта.',
        actionDynamic:
            'Якщо автоматизація або подання працює, зміни можуть бути непотрібні. Інакше перевірте вираз або значення під час виконання та вручну перевірте отриманий ID.',
        meaningUnresolved:
            'Refcheck не вдалося визначити або впевнено перевірити локальну ціль. Збережене значення може бути неповним, сумнівним або поза перевіреним деревом об’єктів; саме по собі це не доводить, що посилання пошкоджене.',
        actionUnresolved:
            'Перегляньте зазначене налаштування й охоплення джерела. Перевірте навмисні віддалені або необов’язкові посилання у відповідному джерелі. Якщо потрібна локальна ціль, задайте або виберіть явний ID і запустіть сканування ще раз.',
        meaningInvalid:
            'Парсер для цього джерела виявив некоректну або неповну конфігурацію посилання. Цей результат визначено не звичайною перевіркою існування цілі.',
        actionInvalid:
            'Перевірте зазначене поле й виправте його відповідно до налаштувань вихідного адаптера. Не створюйте ціль лише для зникнення результату; за наявності скористайтеся рекомендаціями для джерела.',
        javascriptTargetUnconfigured: 'Ціль JavaScript не налаштована',
        meaningJavascriptTargetUnconfigured:
            'Цей виклик API JavaScript або Blockly не має явного ID точки даних, тому цільовий об’єкт відсутній.',
        actionJavascriptTargetUnconfigured:
            'Введіть потрібний ID точки даних у скрипті або блоці Blockly чи видаліть виклик, якщо він не має використовувати точку даних.',
        aliasToAlias: 'Псевдонім вказує на інший псевдонім',
        meaningAliasWithoutTarget:
            'Поле цілі псевдоніма порожнє або непридатне. Для псевдоніма читання/запису може бракувати лише зазначеного напрямку; для цього запису немає придатної цілі для перевірки.',
        actionAliasWithoutTarget:
            'Налаштуйте потрібну ціль для напрямку, зазначеного в шляху (читання або запис). Якщо псевдонім не використовується, видаліть його замість призначення фіктивної цілі.',
        meaningAliasToAlias:
            'Налаштована ціль псевдоніма сама є іншим псевдонімом. Ця перевірка не підтримує зв’язки псевдонімів між собою.',
        actionAliasToAlias:
            'Спрямуйте псевдонім безпосередньо на потрібний об’єкт, який не є псевдонімом. Якщо ланцюжок навмисний, перевірте його підтримку у вашій версії контролера ioBroker.',
        meaningAliasTargetMissing: 'Псевдонім існує, але Refcheck не знайшов налаштований цільовий стан.',
        actionAliasTargetMissing:
            'Перевірте ID цілі. Відновіть відсутній стан або скористайтеся дією «Виправити ціль псевдоніма», щоб вибрати наявний стан без псевдоніма.',
        meaningYahkaUnbound:
            'Цей перемикач Yahka не має активної прив’язки до стану ioBroker для характеристики On. Цільового ID для перевірки не було, тому ця підказка щодо налаштування не свідчить про відсутність об’єкта.',
        actionYahkaUnbound:
            'Якщо перемикач має відображати стан ioBroker або керувати ним, налаштуйте цей стан для характеристики On у Yahka. Якщо відсутність прив’язки навмисна, виправлення не потрібне.',
        meaningYahkaTargetUnconfigured:
            'Ця прив’язка Yahka не має придатного ID цілі, тому Refcheck не зміг знайти об’єкт ioBroker.',
        actionYahkaTargetUnconfigured:
            'Якщо ця характеристика має використовувати стан ioBroker, налаштуйте його ID у Yahka. Інакше змініть або вимкніть характеристику замість введення ID-заповнювача.',
        location: 'Розташування',
        text2commandGlobalSetting: 'Глобальне налаштування',
        aliasTarget: 'Ціль псевдоніма',
        openScriptObject: 'Відкрити об’єкт скрипту в Admin',
        openScriptsTab: 'Відкрити вкладку скриптів JavaScript в Admin',
        openYahkaSettings: 'Відкрити налаштування Yahka в Admin',
        openSourceSettings: 'Відкрити налаштування джерела в Admin',
        openFindingObject: 'Відкрити проблемний об’єкт в Admin',
        openVis2Editor: 'Відкрити редактор vis-2',
        openAuraFrontend: 'Відкрити фронтенд Aura',
        auraFrontendUnavailable: 'Не вдалося безпечно визначити посилання на фронтенд вибраного екземпляра Aura.',
        vis2EditorUnavailable:
            'Не вдалося однозначно визначити веб-екземпляр для редактора vis-2. Перевірте конфігурацію веб-адаптера та хоста.',
        close: 'Закрити',
        openFinding: 'Відкрити подробиці',
        loadingMore: 'Завантаження…',
        allLoaded: 'Усі результати завантажено',
        selected: 'Вибраний екземпляр',
        durationSeconds: 'с',
        exportFailure: 'Не вдалося завершити експорт, оскільки результати сканування змінилися або стався збій запиту.',
        unknown: 'Невідомо',
    },
    'zh-cn': {
        historySources: 'Source coverage',
        historyOldReasons: 'Reasons were not saved for this scan.',
        historyNoReasons: 'No reason was reported for this source.',
        historyReasoninstanceExcluded: 'Instance excluded in scan settings',
        historyReasonscriptsExcluded: 'Scripts excluded in scan settings',
        historyReasonauraProtected: 'PIN-protected Aura content cannot be scanned',
        historyReasonscriptParse: 'Script could not be parsed; check its syntax',
        historyReasonscriptSize: 'Script exceeds the size limit',
        historyReasonscriptCount: 'Script count exceeds the scan limit',
        historyReasonprotectedScript: 'Protected script cannot be scanned',
        historyReasonlistFailed: 'Could not list instances or source objects',
        historyReasonreadFailed: 'Could not read source data',
        historyReasonlimit: 'A scan limit was reached',
        historyReasoninterrupted: 'Scan was interrupted',
        historyReasonfailed: 'Source scan failed',
        historyReasonincomplete: 'Source data could not be scanned completely',
        historyReasondynamic: 'Dynamic references cannot be verified completely',
        historyReasoninvalid: 'Source configuration contains unsupported or invalid data',
        historyReasonother: 'Other source limitation',
        scanSettings: '扫描设置',
        scanSettingsHelp: '从引用问题扫描中排除实例及 JavaScript 文件夹或脚本。其他检查不受影响。',
        excludeInstance: '排除实例',
        excludeBranch: '排除分支',
        saveScanSettings: '保存设置',
        scanSettingsSaved: '设置已保存',
        scanSettingsError: '无法加载或保存设置。',

        title: '引用检查',
        subtitle: '查找并跟踪 ioBroker 系统中的失效引用。',
        targetUsage: '自定义数据点',
        referenceSearch: '引用搜索',
        referenceSearchIntro:
            '在已保存的配置和受支持的静态来源中搜索精确对象 ID。结果仅反映已检查的配置，不代表运行时访问。覆盖不完整或没有匹配项，都不能证明对象未被使用。',
        referenceSearchTarget: '输入精确对象 ID 或前缀…',
        referenceSearchBrowse: '浏览对象…',
        referencePickerUnavailable: 'Admin 对象列表不可用。请重新连接 Admin 后重试。',
        referenceSearchType: '建议对象类型',
        referenceSearchRun: '搜索引用',
        referenceSearchNoResults: '在已检查的数据中未找到匹配引用。',
        referenceSearchConfirmed: '静态引用',
        referenceSearchUncertain: '不确定的文本匹配',
        referenceSearchGraph: '依赖关系浏览器 · 已知的入向引用',
        referenceSearchZoomIn: '放大',
        referenceSearchZoomOut: '缩小',
        referenceSearchZoomFit: '适应宽度',
        referenceSuggestionsLimited: '最多显示 20 个对象 ID 建议。',
        referenceSearchTargetMissing: '当前没有对象对应此对象 ID。',
        historyCompare: '比较扫描',
        historyCompareFrom: '较早的扫描',
        historyCompareTo: '较新的扫描',
        historyCompareRun: '比较所选扫描',
        historyUnchanged: '未变化',
        historyNotVerifiable: '无法验证',
        targetUsageIntro: '检查配置和脚本中的引用。覆盖不完整时可能遗漏结果。',
        targetUsageCheck: '检查引用',
        targetUsageLoading: '正在检查引用…',
        targetUsageAwaiting: '运行检查以查看当前对象及引用位置。',
        targetUsageIncompleteSummary: '部分覆盖提示',
        targetUsageIncomplete:
            '总体覆盖不完整。“未知”表示可能存在尚未确认的引用。其他没有精确匹配的对象显示“未找到引用”；这并不能证明对象未被使用。覆盖情况会单独显示警告；已列出的引用也可能不完整。',
        targetUsageUnsupportedTarget: '无法在脚本文本中搜索部分目标 ID。',
        targetUsageDynamicTargetUsage:
            '部分 JavaScript/Blockly ID 在运行时生成（例如 getState(prefix + name)）。没有具体目标的动态候选仍标记为未知，因为无法确定实际 ID。',
        targetUsageSources: '来源覆盖范围',
        targetUsageStates: '状态对象',
        targetUsageNotReferenced: '未找到引用',
        targetUsageUsed: '已找到引用（已确认）',
        targetUsageUnknown: '未知',
        targetUsageNotReferencedBadge: '未匹配',
        targetUsageUsedBadge: '已引用',
        targetUsageUnknownBadge: '不明确',
        targetUsageStatus: '引用状态',
        targetUsageSearch: '搜索状态 ID 或位置…',
        targetUsageReview: '待检查项',
        targetUsagePrevious: '上一页',
        targetUsageNext: '下一页',
        targetUsagePage: '页',
        targetUsageNoStates: '返回结果中没有状态对象。',
        targetUsageNoMatches: '没有数据点符合所选筛选条件。',
        targetUsageScanRunning: '请等待缺失引用扫描完成后再检查目标。',
        targetUsageFailure: '无法完成目标引用检查。',
        targetUsageMoreLocations: '个其他引用',
        targetUsageReferenceDetails: '数据点引用',
        targetUsageReferenceSearch: '在引用搜索中显示',
        targetUsageReferenceCount: '已知引用数量',
        targetUsageObjectConfiguration: '对象配置',
        targetUsageObjectScanIncomplete: '对象配置检查未完成，可能遗漏部分匹配项。',
        targetUsageNoReferences: '在已检查的来源中未找到引用。',
        targetUsageStateListLimit: '状态列表最多返回 100,000 项；计数仅包含已返回的项目。',
        targetUsageManualObjects: '手动创建的自定义数据点',
        referenceIssuesTab: '引用问题',
        findings: '检查结果',
        history: '历史记录',
        historyIntro: '查看已完成的扫描并比较已保存的检查结果摘要。',
        start: '开始扫描',
        scanning: '正在扫描',
        lastScan: '上次扫描',
        coverage: '检查范围',
        sources: '来源',
        integrationSucceeded: '成功',
        integrationFailed: '失败',
        all: '查看所有结果',
        noReport: '运行首次扫描以查看系统引用的健康状况。',
        partial: '部分来源未能完成检查。请先查看检查范围，再解读结果。',
        empty: '没有符合这些筛选条件的结果。',
        search: '搜索 ID 或位置…',
        source: '所有来源',
        sourceName: '来源',
        aliases: '别名',
        generatedBlockly: '生成的 Blockly 代码',
        outcome: '所有结果类型',
        outcomeMenuLabel: '选择结果类型',
        outcomeMenuHint: '可选择任意组合。不选择类型时会显示所有结果。',
        outcomeSelectionClear: '所有结果类型',
        status: '所有状态',
        active: '活动',
        inactive: '未活动',
        stale: '已过期',
        ignored: '已忽略',
        missing: '目标缺失',
        typeConflict: '类型冲突',
        dynamic: '动态引用',
        unresolved: '无法确定',
        invalid: '无效引用',
        aliasWithoutTarget: '别名没有目标',
        yahkaWithoutBinding: 'Yahka 设备没有数据点绑定',
        yahkaWithoutTarget: 'Yahka 绑定没有目标',
        complete: '完整',
        partialCoverage: '部分',
        notInstalled: '未安装',
        skipped: '已跳过',
        error: '错误',
        found: '条结果',
        details: '结果详情',
        copy: '复制 ID',
        copied: 'ID 已复制到剪贴板。',
        copyFailed: '无法复制 ID。请在上方详情中手动选择并复制。',
        repairAlias: '修复别名目标',
        findingPrimaryActions: '修复或打开',
        findingOtherActions: '其他操作',
        findingIgnoreActions: '忽略',
        findingDestructiveActions: '删除操作',
        removeAliasObject: '删除别名对象',
        aliasObjectStale: '别名或报告已更改。请刷新此问题并重试。',
        aliasBatchTitle: '审核别名删除',
        aliasBatchSelectOne: '选择别名',
        aliasBatchSelectHint: '使用符合条件的别名问题旁的复选框，选择对应的 Alias 对象以供删除前审核。',
        aliasBatchSelectAll: '选择筛选中最多 25 个符合条件的别名',
        aliasBatchFirst25Selected: '超过 25 个符合条件的别名匹配筛选条件。已选择前 25 个。',
        aliasBatchClear: '清除选择',
        aliasBatchSelected: '已选别名',
        aliasBatchPrepare: '审核删除',
        aliasBatchPreparing: '正在准备删除别名…',
        aliasBatchBackupReady: '已准备好经过验证的私有备份',
        aliasBatchBackupPreview: '预览：模拟备份',
        aliasBatchBackupDownload: '下载备份副本',
        aliasBatchBackupFormat: 'Admin 对象浏览器的 JSON 导入格式，包含完整对象定义。',
        aliasBatchBackupRetention:
            '私密保存在实例数据目录中，直到手动删除或实例数据被移除。最多 32 个备份；不会自动清理。',
        aliasBatchBackupRestore:
            '通过 Admin > 对象 > 导入恢复。仅恢复对象定义，不包含状态值或历史记录；可能会恢复导致删除操作的别名配置。导入前请检查 Admin 的导入预览：同 ID 的现有对象可能会被覆盖。',
        aliasBatchCoverageWarning:
            '入站引用覆盖不完整。没有找到引用并不能证明删除安全或对象未使用。删除可能破坏依赖配置。',
        aliasBatchKnownReferences: '发现的已知入站引用',
        aliasBatchNoReferences: '在已检查的配置中未发现精确引用；这并不能证明没有依赖项。',

        aliasBatchRiskAcknowledgement: '我已检查 ID 和引用，并理解覆盖不完整可能遗漏依赖项。',
        aliasBatchReviewWarning: '确认前请检查完整的别名/目标 ID、已验证备份和覆盖警告。',
        aliasBatchConfirm: '删除所选别名',
        aliasBatchDeleting: '正在删除…',
        aliasBatchResult: '删除结果',
        aliasBatchDeleted: '已删除',
        aliasBatchSkipped: '已跳过',
        aliasBatchFailed: '失败',
        aliasBatchReferencesChanged: '传入引用已更改。请重新准备删除操作。',
        aliasBatchStoppedAfterReferenceChange: '由于传入引用已更改，删除操作已停止。请重新准备。',
        aliasBatchReferenceCheckFailed: '无法检查传入引用。请重新准备删除操作。',
        aliasBatchError: '无法准备或确认批量操作。请刷新结果并重试。',
        aliasBatchSelectLimitExceeded: '批量上限为 25。请缩小筛选范围或减少当前显示的选择。',
        aliasBatchNoEligible: '此筛选中没有符合条件的别名问题。',
        aliasObjectForbidden: 'Admin 已拒绝该请求。请以管理员身份登录 Admin 后使用仪表板操作。',
        enumSource: '枚举',
        enumMemberError: '枚举错误',
        enumMember: '枚举成员',
        meaningEnumMemberMissing: 'IoT 枚举引用了一个已不存在的目标。错误位于该枚举成员，而不是某个 IoT 设备。',
        actionEnumMemberMissing:
            '检查枚举 ID 和成员值。如果不再需要此过期条目，请在下方仅删除该成员；Refcheck 会要求确认并重新扫描。',
        removeEnumMember: '删除过期枚举成员',
        confirmRemoveEnumMember: '确定从枚举中删除这个成员吗？此操作无法撤销。',
        enumMemberRemoving: '正在删除枚举成员…',
        enumMemberSuccess: '已删除过期枚举成员。已启动新的扫描。',
        enumMemberStale: '报告或枚举成员已更改。请刷新结果并重试。',
        enumMemberFailure: '无法删除此枚举成员。它可能已更改；请刷新结果并重试。',
        aliasPickerTitle: '选择别名目标',
        aliasRepairLoading: '正在加载数据点…',
        aliasRepairSaving: '正在更新别名目标…',
        aliasRepairSuccess: '别名目标已更新。已开始新的扫描。',
        aliasRepairStale: '别名或扫描结果已更改。请刷新结果并重试。',
        aliasPickerFailure:
            '无法打开 Admin 对象选择器。请刷新 Refcheck 标签页；若问题仍然存在，请在浏览器控制台中检查选择器资源错误。',
        aliasRepairFailure: '无法保存别名目标。请确认目标是一个现有的非别名状态，然后刷新并重试。',
        aliasRepairForbidden: 'Admin 拒绝了保存操作。请以管理员身份登录 Admin 后使用仪表板操作。',
        aliasRepairOffline: 'Admin 连接或 Refcheck 实例不可用。请刷新 Admin 并确认 Refcheck 正在运行。',
        aliasRepairTargetInvalid: '所选目标不是现有的非别名状态。请选择有效状态并重试。',
        sourceLine: '显示源代码行',
        sourceLineReload: '刷新源代码行',
        sourceLineTitle: 'JavaScript 源代码行',
        sourceLineNumber: '行',
        sourceLineLoading: '正在加载源代码行…',
        sourceLineUnavailable: '源代码行不可用，或脚本在本次扫描后已更改。',
        sourceLineTruncated: '显示的代码行已缩短。',
        sourceLineBlockly: 'Blockly 行号对应生成的 JavaScript 代码。',
        ignore: '忽略结果',
        unignore: '取消忽略',
        export: '导出 JSON',
        retry: '重试',
        incomparable: '没有可比较的上次扫描',
        offline: '没有可用的 Refcheck 实例。请在 ioBroker Admin 中启用或启动该实例。',
        acl: '访问被拒绝。请以管理员身份登录 Admin 后使用仪表板操作。',
        failed: '请求失败，请重试。',
        loading: '正在加载 Refcheck…',
        started: '扫描已开始。',
        already: '扫描已在运行。',
        new: '新增',
        resolved: '已解决',
        historyEmpty: '已完成的扫描会显示在这里。',
        settings: '选择实例',
        noFindings: '此报告中没有检查结果。',
        scanError: '上次扫描报告了错误。',
        scanSourceFailure: '扫描源失败',
        scanTimeout: '扫描超时',
        scanFailed: '扫描失败',
        scanStorageFailure: '保存扫描结果失败',
        download: '下载报告',
        instance: '实例',
        kind: '引用',
        usage: '用途',
        expected: '预期类型',
        actualType: '找到的类型',
        guidanceToggle: '显示说明',
        meaningTitle: '这是什么意思？',
        actionTitle: '我可以怎么做？',
        meaningMissing: '扫描时未找到具有此 ID 的对象。如果此活动引用应指向本地对象，则它可能已失效。',
        actionMissing:
            '请检查上方显示的 ID 和设置。如果目标已重命名或删除，请选择正确对象或将其恢复。若目标本来就是远程目标，请先确认此来源支持远程引用。',
        meaningTypeConflict: '扫描找到了具有此 ID 的对象，但其实际 ioBroker 对象类型与所有预期类型都不匹配。',
        actionTypeConflict:
            '比较“预期类型”和“找到的类型”。如果预期类型正确，请选择该类型的对象；如果目标正确，请检查来源设置或引用的解析是否正确。',
        meaningDynamic:
            '此引用在运行时生成，或包含无法根据已保存配置还原为单一固定 ID 的占位符。这是静态检查提示，并不自动表示错误，也不代表对象查找失败。',
        actionDynamic: '如果自动化或视图运行正常，可能无需更改。否则请检查表达式或运行时值，并手动确认生成的 ID。',
        meaningUnresolved:
            'Refcheck 无法确定或可靠验证本地目标。保存的值可能不完整、不确定，或位于已检查对象树之外；这本身并不能证明引用已失效。',
        actionUnresolved:
            '请检查所示设置和来源检查范围。在相应来源中验证有意配置的远程或可选引用。如果需要本地目标，请提供或选择明确的 ID，然后重新扫描。',
        meaningInvalid: '来源专用解析器识别到无效或不完整的引用配置。此结果不是通过常规目标存在性查询分类得出的。',
        actionInvalid:
            '请检查所示字段，并按照来源适配器的配置进行修正。不要仅为消除此结果而创建目标；如有来源专用指导，请按其操作。',
        javascriptTargetUnconfigured: '未配置 JavaScript 目标',
        meaningJavascriptTargetUnconfigured:
            '此 JavaScript 或 Blockly API 调用没有明确的数据点 ID，因此没有可检查的目标对象。',
        actionJavascriptTargetUnconfigured:
            '请在脚本或 Blockly 块中填写所需的数据点 ID；如果此调用不应指向数据点，请将其移除。',
        aliasToAlias: '别名指向另一个别名',
        meaningAliasWithoutTarget:
            '此处显示的别名目标字段为空或不可用。对于读写别名，可能仅缺少所示方向；此条目没有可供检查的有效目标。',
        actionAliasWithoutTarget:
            '请为路径中所示方向（读取或写入）配置目标。如果别名未使用，请删除它，而不要指定虚假目标。',
        meaningAliasToAlias: '配置的别名目标本身是另一个别名。此检查不支持别名指向别名的链接。',
        actionAliasToAlias:
            '请让别名直接指向所需的非别名对象。如果此链路是有意配置的，请确认当前 ioBroker 控制器版本是否支持。',
        meaningAliasTargetMissing: '别名本身存在，但 Refcheck 找不到配置的目标状态。',
        actionAliasTargetMissing: '请检查目标 ID。恢复缺失状态，或使用“修复别名目标”选择一个现有的非别名状态。',
        meaningYahkaUnbound:
            '此 Yahka 开关的 On 特征没有活动的 ioBroker 状态绑定。没有可检查的目标 ID，因此此配置提示并不表示对象缺失。',
        actionYahkaUnbound:
            '如果开关应反映或控制 ioBroker 状态，请在 Yahka 中为 On 特征配置该状态。如果不绑定是有意为之，则无需修复。',
        meaningYahkaTargetUnconfigured: '此 Yahka 绑定没有可用的目标 ID，因此 Refcheck 无法查找 ioBroker 对象。',
        actionYahkaTargetUnconfigured:
            '如果此特征应使用 ioBroker 状态，请在 Yahka 中配置其状态 ID。否则请调整或禁用此特征，不要输入占位 ID。',
        location: '位置',
        text2commandGlobalSetting: '全局设置',
        aliasTarget: '别名目标',
        openScriptObject: '在 Admin 中打开脚本对象',
        openScriptsTab: '在 Admin 中打开 JavaScript 脚本标签页',
        openYahkaSettings: '在 Admin 中打开 Yahka 设置',
        openSourceSettings: '在 Admin 中打开来源设置',
        openFindingObject: '在 Admin 中打开问题对象',
        openVis2Editor: '打开 vis-2 编辑器',
        openAuraFrontend: '打开 Aura 前端',
        auraFrontendUnavailable: '无法安全解析所选 Aura 实例的前端链接。',
        vis2EditorUnavailable: '无法为 vis-2 编辑器唯一确定 Web 实例。请检查 Web 适配器和主机配置。',
        close: '关闭',
        openFinding: '打开详情',
        loadingMore: '正在加载更多…',
        allLoaded: '已加载所有结果',
        selected: '所选实例',
        durationSeconds: '秒',
        exportFailure: '扫描结果已更改或请求失败，无法完成导出。',
        unknown: '未知',
    },
};
const PREVIEW_SOURCES = ['javascript', 'vis-2', 'text2command', 'matter', 'iot', 'yahka', 'alexa2', 'echarts', 'alias'];
const OUTCOMES: Outcome[] = ['missing', 'type-conflict', 'dynamic', 'unresolved', 'invalid'];
const RESULT_LIMIT = 100;
const TARGET_USAGE_PAGE_SIZE = 50;
const TARGET_USAGE_REFERENCE_PAGE_SIZE = 50;
const app = document.getElementById('app')!;
const preview = window.REFCHECK_PREVIEW_FIXTURES === true;
function languageKey(language: string): ioBroker.Languages {
    const normalized = language.toLowerCase();
    const key = normalized.startsWith('zh') ? 'zh-cn' : normalized.slice(0, 2);
    return (TEXT[key] ? key : 'en') as ioBroker.Languages;
}
let lang = languageKey(navigator.language || 'en');
let instances: Instance[] = [];
let selected = '';
let selectionRevision = 0;
let previewAliasPreparation: AliasDeletionBatchPreparation | undefined;
let connection: AdminConnection | undefined;
let currentStatus: Status = { running: false };
let activeView = 'findings';
type ScanSettings = {
    scope: {
        excludedInstances: string[];
        excludedScripts: Record<string, string[]>;
        includedScripts: Record<string, string[]>;
    };
    instances: string[];
    scripts: { id: string; engine?: string; folder: boolean }[];
};
let scanSettings: ScanSettings | undefined;
let scanSettingsMessage = '';
let scanSettingsSaving = false;
const scanSettingsQueue: { settings: ScanSettings; instance: string; scope: ScanSettings['scope'] }[] = [];
let scanSettingsIdle: Promise<void> = Promise.resolve();

let items: Finding[] = [];
let total = 0;
let findingCounts: { active: number; stale: number } | undefined;
let offset = 0;
let findingsRequest: Promise<void> | undefined;
let findingsResetPending = false;
let findingsAutoLoadBlocked = false;
let findingsObserver: IntersectionObserver | undefined;
const filters = { query: '', sourceId: '', instanceId: '', outcomes: [] as Outcome[], status: '' };
let outcomeMenuOpen = false;
let findingsRevision = 0;
let statusRevision = 0;
let statusTimer: number | undefined;
let errorMessage = '';
let targetUsageReport: TargetUsageReport | undefined;
let targetUsageLoading = false;
let targetUsageError = '';
let targetUsageRevision = 0;
let targetUsagePageTimer: number | undefined;
let targetUsagePage = 0;
let targetUsageQuery = '';
let targetUsageStatus: TargetUsageFilter = 'review';
let targetUsageDetailTarget = '';
let targetUsageDetailPage = 0;
let targetUsageDetailResponse: TargetUsageReferencePage | undefined;
let targetUsageDetailLoading = false;
let targetUsageDetailError = '';
let targetUsageDetailRevision = 0;
let targetUsageDetailOpener: HTMLElement | null = null;
let referenceTargetQuery = '';
let referenceObjectType = 'state';
let referenceSourceFilter = '';
let referenceUsageFilter = '';
let referenceResultQuery = '';
let referenceSort = 'source';
let referenceSuggestions: ReferenceSuggestions | undefined;
let referenceSearchResult: ReferenceSearchResult | undefined;
let referenceSearchLoading = false;
let referenceSearchError = '';
let referencePickerError = '';
let referenceSearchRevision = 0;
let referenceSuggestionRevision = 0;
let referenceSuggestionTimer: number | undefined;
let referenceResultTimer: number | undefined;
let referenceSelectedNode = '';
let referenceSelectedHit = '';
let referenceZoom = 1;
const referenceNodePositions = new Map<string, { x: number; y: number }>();
let referenceNodeDrag:
    | {
          nodeId: string;
          element: SVGGElement;
          pointerId: number;
          offsetX: number;
          offsetY: number;
          moved: boolean;
      }
    | undefined;
let referenceGraphPan:
    { pointerId: number; startX: number; startY: number; scrollLeft: number; scrollTop: number } | undefined;
const referenceBackStack: ReferenceSearchView[] = [];
const referenceForwardStack: ReferenceSearchView[] = [];
let historyCompareFrom = '';
let historyCompareTo = '';
let historyComparison: HistoryComparison | undefined;
let historyCompareLoading = false;
let historyCompareError = '';
let modalFinding: Finding | undefined;
let modalOpenerKey = '';
function restoreFindingFocus(): void {
    const opener = [...app.querySelectorAll<HTMLElement>('[data-finding]')].find(
        el => el.dataset.finding === modalOpenerKey,
    );
    opener?.focus({ preventScroll: true });
    modalOpenerKey = '';
}
let vis2EditorError = false;
let auraFrontendError = false;
let sourceLineLoadingKey = '';
let sourceLineRevision = 0;
let sourceLineResult: { key: string; data?: SourceLineResponse; failed?: boolean } | undefined;
let copyStatus: 'success' | 'failure' | '' = '';
let aliasRepairStatus = '';
let aliasRepairNotice = '';
let enumMemberStatus = '';
let enumMemberNotice = '';
let aliasObjectStatus = '';
const aliasDeletionSelection = new Set<string>();
let aliasDeletionSelectionReportId = '';
let aliasDeletionSelectionNotice = '';
let aliasDeletionDialog: AliasDeletionDialog | undefined;
let aliasDeletionBusy = false;
let aliasDeletionPreparing = false;
let aliasDeletionError = '';
let aliasDeletionRiskAcknowledged = false;
let historyRows: {
    id: string;
    startedAt: number;
    finishedAt: number;
    coverage: Coverage;
    sources: (Omit<SourceReport, 'diagnostics'> & { historyReasons?: string[] })[];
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
            count: 7,
            sources: PREVIEW_SOURCES.map((sourceId, i) => ({
                sourceId,
                instanceId: `system.adapter.${sourceId}.0`,
                coverage: i === 4 ? 'not-installed' : i === 6 ? 'partial' : 'complete',
                checked: i === 4 ? 0 : 18 + i,
                diagnostics: i === 6 ? [{ code: 'candidate-limit' }] : [],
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
            key: 'script:dynamic:1',
            outcome: 'dynamic',
            sourceId: 'javascript',
            instanceId: 'javascript.0',
            targetId: '',
            expected: ['state'],
            usage: 'read',
            kind: 'dynamic',
            location: { objectId: 'script.js.house.climate', line: 47, label: 'generated Blockly code' },
        },
        {
            key: 'vis:living:widget:temperature',
            outcome: 'type-conflict',
            sourceId: 'vis-2',
            instanceId: 'vis-2.0',
            targetId: 'device.living.temperature',
            expected: ['state'],
            actualType: 'channel',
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
        {
            key: 'yahka:switch:unbound',
            outcome: 'unresolved',
            sourceId: 'yahka',
            instanceId: 'yahka.0',
            targetId: '',
            expected: ['state'],
            usage: 'link',
            kind: 'yahka-device-unbound',
            location: { objectId: 'system.adapter.yahka.0', label: 'Kitchen switch' },
        },
        {
            key: 'alias:without-target',
            outcome: 'invalid',
            sourceId: 'alias',
            instanceId: 'alias.0',
            targetId: '',
            expected: ['state'],
            usage: 'link',
            kind: 'alias-target-unconfigured',
            location: { objectId: 'alias.0.unconfigured', path: ['common', 'alias', 'id'] },
        },
        {
            key: 'iot:enum-member:missing',
            outcome: 'missing',
            sourceId: 'iot',
            instanceId: 'iot.0',
            targetId: 'device.0.missing',
            expected: ['state'],
            usage: 'enum member',
            kind: 'enum-member',
            location: { objectId: 'enum.rooms.küche', path: ['common', 'members', 2] },
        },
    ],
};
const t = (key: string): string => TEXT[lang][key] || TEXT.en[key] || key;
const SELECTED_INSTANCE_STORAGE_KEY = 'refcheck.selectedInstance';
function readStoredInstance(): string {
    try {
        return localStorage.getItem(SELECTED_INSTANCE_STORAGE_KEY) ?? '';
    } catch {
        return '';
    }
}
function storeSelectedInstance(instance: string): void {
    try {
        localStorage.setItem(SELECTED_INSTANCE_STORAGE_KEY, instance);
    } catch {
        // Admin may run in a context where browser storage is unavailable.
    }
}
function instanceId(instance: Instance): string {
    return instance._id.replace(/^system\.adapter\./u, '');
}
function renderInstanceSelector(): string {
    if (!instances.length) {
        return '';
    }
    const options = instances
        .map(instance => {
            const id = instanceId(instance);
            const name = instance.common?.title || instance.common?.name;
            const label = name && name !== id ? `${name} (${id})` : id;
            return `<option value="${esc(id)}" ${selected === id ? 'selected' : ''}>${esc(label)}</option>`;
        })
        .join('');
    const disabled =
        aliasDeletionBusy ||
        aliasDeletionPreparing ||
        aliasRepairStatus === 'aliasRepairSaving' ||
        enumMemberStatus === 'enumMemberRemoving';
    return `<label class="top-actions instance-picker"><span>${esc(t('instance'))}</span><select class="control" id="instanceSelect" aria-label="${esc(t('instance'))}" ${disabled ? 'disabled' : ''}>${options}</select></label>`;
}
function isSelectionChanged(error: unknown): boolean {
    return error instanceof Error && error.message === 'selection-changed';
}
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
    return t(findingLabelKey(f));
}
function findingGuidance(f: Finding): { meaning: string; action: string } {
    const [meaning, action] = findingGuidanceKeys(f);
    return { meaning: t(meaning), action: t(action) };
}
function aliasBatchDeletable(f: Finding): boolean {
    return aliasBatchSelectable(f);
}
function aliasRepairable(f: Finding): boolean {
    const path = f.location.path;
    return (
        f.sourceId === 'alias' &&
        f.instanceId === 'alias.0' &&
        (f.kind === 'alias-target' || f.kind === 'alias-target-unconfigured') &&
        (f.outcome === 'missing' || f.outcome === 'type-conflict' || f.outcome === 'invalid') &&
        !f.stale &&
        typeof f.location.objectId === 'string' &&
        f.location.objectId.startsWith('alias.0.') &&
        !!path &&
        ((path.length === 3 && path[0] === 'common' && path[1] === 'alias' && path[2] === 'id') ||
            (path.length === 4 &&
                path[0] === 'common' &&
                path[1] === 'alias' &&
                path[2] === 'id' &&
                (path[3] === 'read' || path[3] === 'write')))
    );
}
const SOURCE_NAMES: Record<string, string> = {
    javascript: 'JavaScript',
    matter: 'Matter',
    iot: 'IoT',
    yahka: 'Yahka',
    alexa2: 'Alexa2',
    echarts: 'ECharts',
    iqontrol: 'iQontrol',
    aura: 'Aura',
};
function sourceLabel(id: string): string {
    if (id === 'alias') {
        return t('aliases');
    }
    if (id === 'object-configuration' || id === 'object') {
        return t('targetUsageObjectConfiguration');
    }
    if (id === 'enum-reference') {
        return t('enumSource');
    }
    return Object.hasOwn(SOURCE_NAMES, id) ? SOURCE_NAMES[id] : id;
}
function findingSource(f: Finding): string {
    if (f.kind === 'enum-member') {
        return t('enumSource');
    }
    return f.sourceId === 'javascript' && f.location.label === 'generated Blockly code'
        ? 'JavaScript / Blockly'
        : sourceLabel(f.sourceId);
}
function findingKind(f: Finding): string {
    return f.kind === 'enum-member'
        ? t('enumMember')
        : f.kind === 'javascript-target-unconfigured'
          ? t('javascriptTargetUnconfigured')
          : f.kind;
}
function locationLabel(location: FindingLocation): string | undefined {
    return location.label === 'generated Blockly code' ? t('generatedBlockly') : location.label;
}
function sceneFolderPath(f: Finding): string | undefined {
    if (!f.instanceId.startsWith('scenes.')) {
        return undefined;
    }
    const prefix = `scene.${f.instanceId.slice('scenes.'.length)}.`;
    const objectId = f.location.objectId;
    if (!objectId?.startsWith(prefix)) {
        return undefined;
    }
    const parts = objectId.slice(prefix.length).split('.');
    if (!parts.at(-1)) {
        return undefined;
    }
    const folders = parts.slice(0, -1).filter(Boolean);
    return folders.length ? folders.join(' / ') : undefined;
}
function findingLocationLabel(f: Finding): string | undefined {
    if (f.sourceId === 'text2command') {
        if (f.kind === 'speech-output' || f.kind === 'processor') {
            return t('text2commandGlobalSetting');
        }
        return f.kind === 'command-argument' ? f.location.label : undefined;
    }
    if (f.sourceId === 'javascript' && f.location.label === 'generated Blockly code') {
        return undefined;
    }
    if (f.sourceId === 'scenes') {
        return [sceneFolderPath(f), locationLabel(f.location)].filter(Boolean).join(' / ') || undefined;
    }
    return locationLabel(f.location);
}
function findingObjectLocation(f: Finding): string | undefined {
    if (f.sourceId === 'scenes') {
        return undefined;
    }
    return f.sourceId === 'javascript'
        ? (formatJavaScriptScriptPath(f.location.objectId) ?? f.location.objectId)
        : f.location.objectId;
}
function findingDetailLocation(f: Finding): string {
    if (f.sourceId === 'scenes' || f.sourceId === 'text2command') {
        return findingLocationLabel(f) || '—';
    }
    const loc = f.location;
    return (
        [
            findingLocationLabel(f),
            loc.project,
            loc.view,
            loc.widget,
            loc.file,
            findingObjectLocation(f),
            loc.line && `line ${loc.line}${loc.column ? `:${loc.column}` : ''}`,
            loc.path && JSON.stringify(loc.path),
        ]
            .filter(Boolean)
            .join(' · ') || '—'
    );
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
            findingLocationLabel(f),
            f.location.project,
            f.location.view,
            f.location.widget,
            findingObjectLocation(f),
            f.location.file,
            f.location.line
                ? `${t('sourceLineNumber')} ${f.location.line}${f.location.column ? `:${f.location.column}` : ''}`
                : '',
        ]
            .filter(Boolean)
            .join(' · ') || f.sourceId
    );
}
async function send<T>(
    action: string,
    args: Record<string, unknown> = {},
    target = selected,
    allowSelectionChange = false,
): Promise<T> {
    if (preview) {
        return previewSend<T>(action, args);
    }
    if (!connection || !target) {
        throw new Error('offline');
    }
    const revision = selectionRevision;
    let result: Envelope<T>;
    try {
        result = await connection.sendTo<Envelope<T>>(target, 'refcheck', { version: 1, action, ...args });
    } catch (error) {
        if (!allowSelectionChange && revision !== selectionRevision) {
            throw new Error('selection-changed');
        }
        throw new Error(isPermissionError(error) ? 'forbidden' : 'offline');
    }
    if (!allowSelectionChange && revision !== selectionRevision) {
        throw new Error('selection-changed');
    }
    if (!result || typeof result !== 'object' || !('ok' in result)) {
        throw new Error('offline');
    }
    if (!result.ok) {
        throw new Error(result.detail || result.error);
    }
    return result.data;
}
let previewScope: ScanSettings['scope'] = { excludedInstances: [], excludedScripts: {}, includedScripts: {} };
async function previewSend<T>(action: string, args: Record<string, unknown>): Promise<T> {
    await new Promise(resolve => setTimeout(resolve, 110));
    if (action === 'scanScope') {
        return {
            scope: structuredClone(previewScope),
            instances: ['alias.0', 'javascript.0', 'javascript.1', 'vis-2.0'],
            scripts: [
                { id: 'script.js.global.shared', engine: 'system.adapter.javascript.0', folder: false },
                { id: 'script.js.example.test', engine: 'system.adapter.javascript.0', folder: false },
            ],
        } as T;
    }
    if (action === 'setScanScope') {
        previewScope = structuredClone(args.scope) as ScanSettings['scope'];
        return previewScope as T;
    }
    if (action === 'status') {
        return previewFixtures.status as T;
    }
    if (action === 'findings' || action === 'aliasDeletionCandidates') {
        if (args.reportId !== undefined && args.reportId !== previewFixtures.status.report?.id) {
            throw new Error('changed');
        }
        const q = typeof args.query === 'string' ? args.query.toLowerCase() : '';
        const found = previewFixtures.findings.filter(
            f =>
                (!q || `${f.targetId} ${where(f)}`.toLowerCase().includes(q)) &&
                (!args.sourceId || args.sourceId === f.sourceId) &&
                (!args.instanceId || args.instanceId === f.instanceId) &&
                (!(Array.isArray(args.outcomes) ? args.outcomes.length : args.outcome) ||
                    (Array.isArray(args.outcomes) ? args.outcomes : [args.outcome]).includes(f.outcome)) &&
                (!args.status ||
                    args.status === (f.ignored ? 'ignored' : f.stale ? 'stale' : f.inactive ? 'inactive' : 'active')),
        );
        found.sort(compareFindings);
        if (action === 'aliasDeletionCandidates') {
            const byAlias = new Map<string, Finding>();
            const ambiguous = new Set<string>();
            for (const finding of found) {
                const id = aliasBatchSelectable(finding) ? aliasDeletionId(finding) : undefined;
                if (!id || ambiguous.has(id)) {
                    continue;
                }
                const previous = byAlias.get(id);
                if (
                    previous &&
                    (previous.targetId !== finding.targetId ||
                        previous.kind !== finding.kind ||
                        previous.outcome !== finding.outcome ||
                        previous.location.path?.at(-1) !== finding.location.path?.at(-1))
                ) {
                    byAlias.delete(id);
                    ambiguous.add(id);
                } else if (!previous) {
                    byAlias.set(id, finding);
                }
            }
            const eligibleKeys = [...byAlias.values()].map(finding => finding.key);
            return {
                reportId: previewFixtures.status.report?.id,
                eligibleCount: eligibleKeys.length,
                eligibleKeys: eligibleKeys.slice(0, 25),
                selectAllAcrossFilter: eligibleKeys.length > 0 && eligibleKeys.length <= 25,
                selectionLimit: 25,
            } as T;
        }
        const offset = Number(args.offset || 0);
        return { total: found.length, items: found.slice(offset, offset + Number(args.limit || 100)) } as T;
    }
    if (action === 'prepareAliasDeletion') {
        const keys = Array.isArray(args.keys) ? args.keys : [];
        const findings = previewFixtures.findings.filter(f => keys.includes(f.key) && aliasBatchSelectable(f));
        if (args.reportId !== previewFixtures.status.report?.id || !keys.length || findings.length !== keys.length) {
            throw new Error('changed');
        }
        const unique = [...new Map(findings.map(f => [aliasDeletionId(f), f])).values()];
        previewAliasPreparation = {
            preparationId: 'preview',
            reportId: String(args.reportId),
            instanceId: selected,
            reportCoverage: previewFixtures.status.report!.coverage,
            expiresAt: Date.now() + 60000,
            count: unique.length,
            items: unique.map(f => ({
                key: f.key,
                aliasId: aliasDeletionId(f)!,
                targetId: f.targetId,
                inbound: { count: 0, references: [], truncated: false, uncertain: true },
            })),
            inboundCoverage: 'partial',
            inboundDiagnostics: [],
            backup: {
                ready: true,
                backupId: 'preview',
                fileName: 'alias-deletion-2026-11-29_12-34-56.json',
                byteLength: 2,
                format: '',
                retention: '',
                restore: '',
            },
            confirmation: '',
        };
        return previewAliasPreparation as T;
    }
    if (action === 'cancelAliasDeletion') {
        previewAliasPreparation = undefined;
        return {} as T;
    }
    if (action === 'downloadAliasDeletionBackup' && previewAliasPreparation && args.backupId === 'preview') {
        return { fileName: previewAliasPreparation.backup.fileName, contents: '{}' } as T;
    }
    if (
        action === 'confirmAliasDeletion' &&
        previewAliasPreparation &&
        args.preparationId === 'preview' &&
        args.confirmedCount === previewAliasPreparation.count &&
        args.riskAcknowledged === true
    ) {
        const preparation = previewAliasPreparation;
        previewAliasPreparation = undefined;
        const ids = new Set(preparation.items.map(item => item.aliasId));
        previewFixtures.findings = previewFixtures.findings.filter(f => !ids.has(aliasDeletionId(f) ?? ''));
        previewFixtures.status.report!.count = previewFixtures.findings.length;
        return {
            reportId: preparation.reportId,
            backupId: 'preview',
            outcomes: preparation.items.map(item => ({
                aliasId: item.aliasId,
                targetId: item.targetId,
                status: 'deleted',
            })),
        } as T;
    }
    if (action === 'removeAlias') {
        const aliasId = previewFixtures.findings.find(f => f.key === args.key)?.location.objectId;
        previewFixtures.findings = previewFixtures.findings.filter(f => f.key !== args.key);
        previewFixtures.status.report!.count = previewFixtures.findings.length;
        return { aliasId } as T;
    }
    if (action === 'javascriptSourceLine') {
        const dynamic = args.key === 'script:dynamic:1';
        return {
            line: dynamic ? 47 : 42,
            text: dynamic ? "getState(prefix + '.state');" : "getState('device.room.thermostat.setpoint');",
            truncated: false,
        } as T;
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
            {
                id: 'preview-older',
                startedAt: Date.now() - 7200000,
                finishedAt: Date.now() - 6600000,
                coverage: 'complete',
                sources: previewFixtures.status.report!.sources.map(source => ({ ...source, coverage: 'complete' })),
                count: 2,
                newCount: undefined,
                resolvedCount: undefined,
            },
        ] as T;
    }
    if (action === 'referenceSuggestions') {
        const prefix = typeof args.prefix === 'string' ? args.prefix : '';
        return {
            prefix,
            objectType: typeof args.objectType === 'string' ? args.objectType : 'state',
            available: true,
            suggestions: [`${prefix}temperature`, `${prefix}humidity`].slice(0, 20),
            truncated: false,
        } as T;
    }
    if (action === 'searchReferences') {
        const targetId = typeof args.targetId === 'string' ? args.targetId : 'device.room.thermostat.setpoint';
        const references: ReferenceHit[] = [
            {
                id: 'preview-reference-script',
                targetId,
                sourceId: 'javascript',
                instanceId: 'javascript.0',
                usage: 'read',
                kind: 'javascript-api-state-id',
                confidence: 'confirmed',
                inactive: false,
                location: { objectId: 'script.js.house.climate', line: 42, column: 12 },
            },
            {
                id: 'preview-reference-text',
                targetId,
                sourceId: 'javascript',
                instanceId: 'javascript.0',
                usage: 'read',
                kind: 'javascript-text-literal',
                confidence: 'uncertain',
                inactive: false,
                location: { objectId: 'script.js.house.climate', line: 47, column: 8 },
            },
        ];
        const nodes: ReferenceNode[] = [
            { id: 'target:preview', kind: 'target', label: targetId, target: true },
            { id: 'source:preview', kind: 'script', label: 'script.js.house.climate', target: false },
        ];
        const edges: ReferenceEdge[] = references.map((hit, index) => ({
            id: `edge:preview-${index}`,
            source: 'source:preview',
            target: 'target:preview',
            usage: hit.usage,
            confidence: hit.confidence,
            inactive: hit.inactive,
            referenceCount: 1,
            references: [{ id: hit.id, location: hit.location }],
        }));
        const offset = Number(args.offset || 0);
        const limit = Number(args.limit || 25);
        const sourceId = typeof args.sourceId === 'string' ? args.sourceId : '';
        const usage = typeof args.usage === 'string' ? args.usage : '';
        const filtered = references.filter(
            hit => (!sourceId || hit.sourceId === sourceId) && (!usage || hit.usage === usage),
        );
        const page = filtered.slice(offset, offset + limit);
        return {
            scanId: 'preview-reference-search',
            createdAt: Date.now(),
            targetId,
            targetExists: true,
            targetType: 'state',
            offset,
            limit,
            total: filtered.length,
            coverage: 'partial',
            sources: [
                {
                    sourceId: 'javascript',
                    instanceId: 'javascript.0',
                    coverage: 'partial',
                    diagnostics: ['protected-script'],
                },
            ],
            diagnostics: ['protected-script'],
            references: page,
            graph: {
                nodes,
                edges: edges.filter(edge => page.some(hit => edge.references.some(ref => ref.id === hit.id))),
                coverage: 'partial',
                truncated: false,
                scanId: 'preview-reference-search',
                createdAt: Date.now(),
            },
            truncated: false,
            ...(offset + page.length < filtered.length ? { nextPage: offset + page.length } : {}),
        } as T;
    }
    if (action === 'compareScans') {
        const fromId = typeof args.fromId === 'string' ? args.fromId : 'preview-older';
        const toId = typeof args.toId === 'string' ? args.toId : 'preview-20261129';
        return {
            fromId,
            toId,
            fromFinishedAt: Date.now() - 3_600_000,
            toFinishedAt: Date.now() - 1_800_000,
            coverageComparable: true,
            historyDataAvailable: true,
            truncated: false,
            counts: { new: 1, resolved: 1, unchanged: 2, 'not-verifiable': 0 },
            changes: [
                {
                    key: 'preview-new',
                    status: 'new',
                    targetId: 'device.room.thermostat.setpoint',
                    sourceId: 'javascript',
                },
                {
                    key: 'preview-old',
                    status: 'resolved',
                    targetId: 'device.room.thermostat.old',
                    sourceId: 'javascript',
                },
                {
                    key: 'preview-same',
                    status: 'unchanged',
                    targetId: 'device.room.thermostat.mode',
                    sourceId: 'javascript',
                },
            ],
        } as T;
    }
    if (action === 'targetUsage' || action === 'targetUsagePage') {
        const items: TargetUsageItem[] = [
            {
                targetId: 'alias.0.living.temperature',
                family: 'alias',
                status: 'used',
                references: [
                    {
                        sourceId: 'javascript',
                        instanceId: 'javascript.0',
                        location: { objectId: 'script.js.house.climate', line: 42 },
                    },
                ],
                referenceCount: 1,
            },
            {
                targetId: '0_userdata.0.preferences.mode',
                family: 'user-data',
                status: 'unknown',
                references: [],
                referenceCount: 0,
            },
        ];
        const lineLabel = typeof args.lineLabel === 'string' ? args.lineLabel : 'Line';
        const query = typeof args.query === 'string' ? args.query.trim().toLocaleLowerCase('en-US') : '';
        const filter = typeof args.status === 'string' ? args.status : 'all';
        const matches = items.filter(item => {
            const statusMatches =
                filter === 'all' || (filter === 'review' ? item.status !== 'used' : item.status === filter);
            const locations = item.references
                .map(reference => {
                    const location = reference.location;
                    return [
                        location.label,
                        location.objectId,
                        location.file,
                        location.project,
                        location.view,
                        location.widget,
                        location.line
                            ? `${lineLabel} ${location.line}${location.column ? `:${location.column}` : ''}`
                            : '',
                        location.path?.length ? JSON.stringify(location.path) : '',
                        reference.sourceId,
                        reference.instanceId,
                    ]
                        .filter(Boolean)
                        .join(' ');
                })
                .join(' ');
            return (
                statusMatches &&
                `${item.targetId} ${item.family} ${locations}`.toLocaleLowerCase('en-US').includes(query)
            );
        });
        const reportId = 'preview-target-usage';
        const offset = Number(args.offset ?? 0);
        const limit = Number(args.limit ?? TARGET_USAGE_PAGE_SIZE);
        return {
            reportId,
            offset,
            limit,
            total: items.length,
            matchedTotal: matches.length,
            counts: { used: 1, notReferenced: 0, unknown: 1 },
            coverage: 'partial',
            sources: [
                {
                    sourceId: 'javascript',
                    instanceId: 'javascript.0',
                    coverage: 'partial',
                    diagnostics: ['dynamic-target-usage'],
                },
                { sourceId: 'vis-2', instanceId: 'vis-2.0', coverage: 'complete', diagnostics: [] },
            ],
            families: {
                alias: { coverage: 'complete', diagnostics: [] },
                'user-data': { coverage: 'partial', diagnostics: ['state-list-limit'] },
                'custom-data': { coverage: 'partial', diagnostics: ['object-scan-incomplete'] },
            },
            diagnostics: ['source-coverage-incomplete', 'uncertain-reference'],
            items: matches.slice(offset, offset + limit),
        } as T;
    }
    if (action === 'targetUsageReferences') {
        const targetId = typeof args.targetId === 'string' ? args.targetId : '';
        const offset = Number(args.offset ?? 0);
        const limit = Number(args.limit ?? TARGET_USAGE_REFERENCE_PAGE_SIZE);
        const references =
            targetId === 'alias.0.living.temperature'
                ? Array.from({ length: 52 }, (_, index) => ({
                      sourceId: 'javascript',
                      instanceId: 'javascript.0',
                      location: { objectId: 'script.js.house.climate', line: 42 + index },
                  }))
                : [];
        return {
            reportId: typeof args.reportId === 'string' ? args.reportId : 'preview-target-usage',
            targetId,
            offset,
            limit,
            maxOffset: 200_000,
            referenceCount: references.length,
            coverage: 'partial',
            sources: [
                {
                    sourceId: 'javascript',
                    instanceId: 'javascript.0',
                    coverage: 'partial',
                    diagnostics: ['dynamic-target-usage'],
                },
                { sourceId: 'vis-2', instanceId: 'vis-2.0', coverage: 'complete', diagnostics: [] },
            ],
            references: references.slice(offset, offset + limit),
            diagnostics: ['source-coverage-incomplete', 'uncertain-reference'],
        } as T;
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
    return {} as T;
}

const REFERENCE_OBJECT_TYPES = [
    'state',
    'channel',
    'device',
    'instance',
    'script',
    'folder',
    'enum',
    'chart',
    'object',
];
const REFERENCE_PICKER_TYPES: ioBroker.ObjectType[] = [
    'state',
    'channel',
    'device',
    'folder',
    'enum',
    'adapter',
    'config',
    'group',
    'host',
    'instance',
    'meta',
    'script',
    'user',
    'chart',
    'schedule',
    'design',
];
const REFERENCE_PAGE_SIZE = 25;

function selectReferenceTarget(objectId: string): void {
    referenceTargetQuery = objectId;
    referenceSearchRevision++;
    referenceSearchResult = undefined;
    referenceSearchError = '';
    referencePickerError = '';
    referenceSelectedNode = '';
    referenceSelectedHit = '';
    referenceBackStack.length = 0;
    referenceForwardStack.length = 0;
    clearTimeout(referenceSuggestionTimer);
    referenceSuggestionRevision++;
    referenceSuggestions = undefined;
    render();
    app.querySelector<HTMLInputElement>('#referenceTarget')?.focus();
}

function scheduleReferenceSuggestions(): void {
    clearTimeout(referenceSuggestionTimer);
    const prefix = referenceTargetQuery.trim();
    if (prefix.length < 2) {
        referenceSuggestions = undefined;
        return;
    }
    const instance = selected;
    const objectType = referenceObjectType;
    const revision = ++referenceSuggestionRevision;
    referenceSuggestionTimer = window.setTimeout(async () => {
        try {
            const result = await send<ReferenceSuggestions>('referenceSuggestions', { prefix, objectType });
            if (
                revision === referenceSuggestionRevision &&
                instance === selected &&
                prefix === referenceTargetQuery.trim() &&
                objectType === referenceObjectType
            ) {
                referenceSuggestions = result;
                render();
            }
        } catch {
            if (revision === referenceSuggestionRevision && instance === selected) {
                referenceSuggestions = undefined;
            }
        }
    }, 280);
}

function scheduleReferencePage(): void {
    clearTimeout(referenceResultTimer);
    const scanId = referenceSearchResult?.scanId;
    if (!scanId) {
        return;
    }
    referenceResultTimer = window.setTimeout(() => {
        if (referenceSearchResult?.scanId === scanId) {
            void loadReferenceSearch(0, true);
        }
    }, 240);
}

async function loadReferenceSearch(offset = 0, continueScan = false): Promise<void> {
    const targetId = referenceTargetQuery.trim();
    if (!targetId) {
        referenceSearchError = t('referenceSearchTarget');
        render();
        return;
    }
    const previous = referenceSearchResult;
    const continuing = continueScan && !!previous;
    const instance = selected;
    if (!continuing) {
        referenceResultQuery = '';
        referenceSelectedNode = '';
        referenceSelectedHit = '';
    }
    const revision = ++referenceSearchRevision;
    referenceSearchLoading = true;
    referenceSearchError = '';
    render();
    try {
        const result = await send<ReferenceSearchResult>('searchReferences', {
            targetId,
            limit: REFERENCE_PAGE_SIZE,
            sourceId: referenceSourceFilter || undefined,
            usage: referenceUsageFilter || undefined,
            query: continuing ? referenceResultQuery.trim() : '',
            sort: referenceSort,
            ...(continuing && previous ? { scanId: previous.scanId, offset } : {}),
        });
        if (revision !== referenceSearchRevision || instance !== selected) {
            return;
        }
        referenceSearchResult = result;
        referenceSelectedNode = '';
        referenceSelectedHit = '';
    } catch (error) {
        if (revision !== referenceSearchRevision || instance !== selected) {
            return;
        }
        const message = error instanceof Error ? error.message : '';
        referenceSearchError =
            message === 'scan-running' || message === 'usage-running'
                ? t('targetUsageScanRunning')
                : message === 'forbidden'
                  ? t('acl')
                  : message === 'offline'
                    ? t('offline')
                    : message === 'Reference search expired; run it again'
                      ? t('failed')
                      : t('failed');
    } finally {
        if (revision === referenceSearchRevision && instance === selected) {
            referenceSearchLoading = false;
            render();
        }
    }
}

function referenceLocationText(location: FindingLocation): string {
    return (
        [
            locationLabel(location),
            location.objectId,
            location.file,
            location.project,
            location.view,
            location.widget,
            location.line && `${t('sourceLineNumber')} ${location.line}${location.column ? `:${location.column}` : ''}`,
            location.path?.length && JSON.stringify(location.path),
        ]
            .filter(Boolean)
            .join(' · ') || '—'
    );
}

function referenceGraph(
    result: ReferenceSearchResult,
    interactive = true,
    zoom = interactive ? referenceZoom : 1,
): string {
    const sourceNodes = result.graph.nodes.filter(node => !node.target).slice(0, 32);
    const target = result.graph.nodes.find(node => node.target);
    if (!sourceNodes.length || !target) {
        return `<div class="empty">${esc(t('referenceSearchNoResults'))}</div>`;
    }
    const rows = Math.ceil(sourceNodes.length / 2);
    const height = Math.max(360, rows * 90 + 100);
    const centerY = height / 2;
    const sourcePositions = new Map<string, { side: number; x: number; y: number }>();
    sourceNodes.forEach((node, index) => {
        const side = index % 2;
        const row = Math.floor(index / 2);
        const defaultX = side === 0 ? 34 : 726;
        const defaultY = 44 + row * 88;
        const saved = interactive ? referenceNodePositions.get(node.id) : undefined;
        sourcePositions.set(node.id, {
            side,
            x: clampReferenceNodeX(saved?.x ?? defaultX, side),
            y: Math.max(0, Math.min(height - REFERENCE_GRAPH_NODE_HEIGHT, saved?.y ?? defaultY)),
        });
    });
    const edges = result.graph.edges.slice(0, 64);
    const edgesBySource = new Map<string, ReferenceEdge[]>();
    edges.forEach(edge => {
        const sourceEdges = edgesBySource.get(edge.source) ?? [];
        sourceEdges.push(edge);
        edgesBySource.set(edge.source, sourceEdges);
    });
    const laneBySource = new Map<string, number>();
    const edgeMarkup = edges
        .flatMap(edge => {
            const position = sourcePositions.get(edge.source);
            if (!position) {
                return [];
            }
            const sourceEdges = edgesBySource.get(edge.source)!;
            const lane = laneBySource.get(edge.source) ?? 0;
            laneBySource.set(edge.source, lane + 1);
            const route = referenceEdgeRoute(position, lane, sourceEdges.length, centerY);
            const edgeTitle = `${edge.usage} · ${edge.confidence}${edge.inactive ? ` · ${t('inactive')}` : ''} · ${edge.referenceCount}`;
            return [
                `<path class="dependency-edge usage-${esc(edge.usage)} ${edge.confidence === 'uncertain' ? 'uncertain' : ''} ${edge.inactive ? 'inactive' : ''}" data-edge-source="${esc(edge.source)}" data-edge-side="${position.side}" data-edge-lane="${lane}" data-edge-count="${sourceEdges.length}" d="${route.d}"><title>${esc(edgeTitle)}</title></path>`,
            ];
        })
        .join('');
    const nodes = sourceNodes
        .map(node => {
            const position = sourcePositions.get(node.id)!;
            const sourceEdges = edgesBySource.get(node.id) ?? [];
            const firstEdge = sourceEdges[0];
            const summary = formatReferenceGraphSummary(sourceEdges);
            const selected = interactive && referenceSelectedNode === node.id;
            const label = node.label.length > 34 ? `${node.label.slice(0, 31)}…` : node.label;
            const classDetails = [
                summary.confirmedCount > 0 && summary.uncertainCount > 0
                    ? `${t('referenceSearchConfirmed')} ×${summary.confirmedCount}`
                    : '',
                summary.uncertainCount > 0 ? `${t('referenceSearchUncertain')} ×${summary.uncertainCount}` : '',
                summary.inactiveCount > 0 ? `${t('inactive')} ×${summary.inactiveCount}` : '',
            ]
                .filter(Boolean)
                .join(' · ');
            const summaryTitle = [summary.text, classDetails].filter(Boolean).join(' · ');
            const description =
                sourceEdges.length > 1
                    ? `${label}; ${summaryTitle}; ${summary.totalCount} ${t('kind')}`
                    : `${label}; ${firstEdge?.usage ?? 'link'}; ${firstEdge?.confidence ?? 'uncertain'}; ${firstEdge?.referenceCount ?? 0} ${t('kind')}`;
            const nodeId = interactive ? `id="reference-node-${node.id.replace(/[^a-zA-Z0-9_-]/gu, '-')}"` : '';
            const summaryUsages = (['read', 'write', 'trigger', 'link'] as const)
                .filter(usage => summary.usageCounts[usage] > 0)
                .map(usage => ({ usage, count: summary.usageCounts[usage] }));
            const summaryLines = [summaryUsages.slice(0, 2), summaryUsages.slice(2)].filter(line => line.length > 0);
            const caption =
                sourceEdges.length > 1
                    ? summaryLines
                          .map(
                              (line, lineIndex) =>
                                  `<text class="node-caption node-summary" x="12" y="${summaryLines.length === 1 ? 40 : 34 + lineIndex * 12}">${line
                                      .map(
                                          (item, index) =>
                                              `<tspan class="summary-${item.usage}">${index ? ' · ' : ''}${item.usage} ×${item.count}</tspan>`,
                                      )
                                      .join('')}</text>`,
                          )
                          .join('')
                    : `<text class="node-caption" x="12" y="40">${esc(firstEdge ? `${firstEdge.usage} · ${firstEdge.confidence}${firstEdge.inactive ? ` · ${t('inactive')}` : ''}` : '')}</text>`;
            const title = sourceEdges.length > 1 ? `<title>${esc(description)}</title>` : '';
            const interactionAttributes = interactive
                ? `data-reference-node="${esc(node.id)}" data-x="${position.x}" data-y="${position.y}" data-side="${position.side}" role="button" tabindex="0" aria-pressed="${selected}" aria-label="${esc(description)}"`
                : `role="img" aria-label="${esc(description)}"`;
            return `<g ${nodeId} class="dependency-node ${selected ? 'selected' : ''}" ${interactionAttributes} transform="translate(${position.x} ${position.y})">${title}<rect x="0" y="0" width="${REFERENCE_GRAPH_NODE_WIDTH}" height="${REFERENCE_GRAPH_NODE_HEIGHT}" rx="12"></rect><text x="12" y="22">${esc(label)}</text>${caption}</g>`;
        })
        .join('');
    const graphWidth = Math.round(REFERENCE_GRAPH_WIDTH * zoom);
    return `<div class="dependency-graph-scroll" role="region" tabindex="0" aria-label="${esc(t('referenceSearchGraph'))}"><svg class="dependency-graph" style="width:${graphWidth}px;min-width:${graphWidth}px" viewBox="0 0 ${REFERENCE_GRAPH_WIDTH} ${height}" role="group" aria-label="${esc(t('referenceSearchGraph'))}">${edgeMarkup}<g class="dependency-target"><rect x="385" y="${centerY - 38}" width="230" height="76" rx="16"></rect><text x="500" y="${centerY - 3}" text-anchor="middle">${esc(target.label.length > 26 ? `${target.label.slice(0, 23)}…` : target.label)}</text><text class="node-caption" x="500" y="${centerY + 18}" text-anchor="middle">${esc(result.targetType ?? 'object')}</text></g>${nodes}</svg></div>`;
}

function referenceGraphLegend(): string {
    return `<div class="graph-legend"><span><i class="legend-line usage-read"></i>read</span><span><i class="legend-line usage-write"></i>write</span><span><i class="legend-line usage-trigger"></i>trigger</span><span><i class="legend-line usage-link"></i>link</span><span><i class="legend-line uncertain"></i>${esc(t('referenceSearchUncertain'))}</span><span><i class="legend-line inactive"></i>${esc(t('inactive'))}</span></div>`;
}

function referenceDetails(result: ReferenceSearchResult): string {
    const selectedEdge = result.graph.edges.find(edge => edge.source === referenceSelectedNode);
    const selectedId = selectedEdge?.references[0]?.id;
    const hit =
        result.references.find(reference => reference.id === referenceSelectedHit) ??
        result.references.find(reference => reference.id === selectedId) ??
        result.references[0];
    if (!hit) {
        return '';
    }
    const confidence = hit.confidence === 'confirmed' ? t('referenceSearchConfirmed') : t('referenceSearchUncertain');
    const sourceDestination = findingAdminDestination({
        sourceId: hit.sourceId,
        instanceId: hit.instanceId,
        targetId: hit.targetId,
        kind: hit.kind,
        outcome: 'missing',
        location: hit.location,
    });
    const targetDestination = findingAdminDestination({
        sourceId: 'object-configuration',
        instanceId: '',
        targetId: hit.targetId,
        kind: 'object-reference',
        outcome: 'missing',
        location: { objectId: hit.targetId },
    });
    const destinationLink = (destination: ReturnType<typeof findingAdminDestination>, label: string): string =>
        destination?.hash
            ? `<a class="button button-secondary" href="${esc(new URL(destination.hash, window.parent.location.href).href)}" target="${opensAdminDestinationInNewTab(destination) ? '_blank' : '_parent'}" rel="noopener">${esc(t(label))}</a>`
            : '';
    const expand =
        hit.location.objectId && hit.location.objectId !== hit.targetId
            ? `<button class="button button-secondary" data-action="referenceExpand" data-object-id="${esc(hit.location.objectId)}" aria-label="${esc(t('referenceSearchRun'))}" title="${esc(t('referenceSearchRun'))}">↗ ${esc(t('referenceSearchRun'))}</button>`
            : '';
    return `<section class="reference-detail" aria-live="polite"><div><div class="eyebrow">${esc(confidence)}${hit.inactive ? ` · ${esc(t('inactive'))}` : ` · ${esc(t('active'))}`}</div><h3>${esc(sourceLabel(hit.sourceId))} · ${esc(hit.usage)}</h3><p class="muted">${esc(referenceLocationText(hit.location))}</p><p class="code">${esc(hit.kind)}</p></div><div class="reference-detail-actions">${expand}${destinationLink(targetDestination, 'openFindingObject')}${destinationLink(sourceDestination, sourceDestination?.label ?? 'openFindingObject')}<button class="button button-quiet" data-action="referenceCopy" data-copy-id="${esc(hit.targetId)}">${esc(t('copy'))}</button></div></section>`;
}

function highlightReferenceNode(nodeId = ''): void {
    app.querySelectorAll<SVGPathElement>('[data-edge-source]').forEach(edge => {
        const active = nodeId.length > 0;
        const matches = edge.dataset.edgeSource === nodeId;
        edge.classList.toggle('highlighted', active && matches);
        edge.classList.toggle('dimmed', active && !matches);
    });
}

function moveReferenceEdges(nodeId: string, x: number, y: number, side: number): void {
    const svg = app.querySelector<SVGSVGElement>('.dependency-graph');
    if (!svg) {
        return;
    }
    const centerY = svg.viewBox.baseVal.height / 2;
    app.querySelectorAll<SVGPathElement>('[data-edge-source]').forEach(edge => {
        if (edge.dataset.edgeSource !== nodeId) {
            return;
        }
        const lane = Number(edge.dataset.edgeLane ?? 0);
        const laneCount = Math.max(1, Number(edge.dataset.edgeCount) || 1);
        const edgeSide = Number(edge.dataset.edgeSide ?? side);
        const route = referenceEdgeRoute({ x, y, side: edgeSide }, lane, laneCount, centerY);
        edge.setAttribute('d', route.d);
    });
}

function snapshotReferenceView(): ReferenceSearchView | undefined {
    if (!referenceSearchResult) {
        return undefined;
    }
    return {
        result: referenceSearchResult,
        targetQuery: referenceTargetQuery,
        sourceFilter: referenceSourceFilter,
        usageFilter: referenceUsageFilter,
        resultQuery: referenceResultQuery,
        sort: referenceSort,
        selectedNode: referenceSelectedNode,
        selectedHit: referenceSelectedHit,
        zoom: referenceZoom,
    };
}

function restoreReferenceView(view: ReferenceSearchView): void {
    clearTimeout(referenceResultTimer);
    referenceSearchResult = view.result;
    referenceTargetQuery = view.targetQuery;
    referenceSourceFilter = view.sourceFilter;
    referenceUsageFilter = view.usageFilter;
    referenceResultQuery = view.resultQuery;
    referenceSort = view.sort;
    referenceSelectedNode = view.selectedNode;
    referenceSelectedHit = view.selectedHit;
    referenceZoom = view.zoom;
    referenceSearchLoading = false;
    referenceSearchError = '';
    referenceSearchRevision++;
    render();
}

function focusReferenceNode(nodeId: string, hitId = ''): void {
    referenceSelectedNode = nodeId;
    referenceSelectedHit = hitId;
    render();
}

function renderReferenceSearchActionBar(): string {
    return `<section class="page-action-bar" aria-labelledby="referenceSearchTitle"><div><h2 id="referenceSearchTitle">${esc(t('referenceSearch'))}</h2><p class="muted">${esc(t('referenceSearchIntro'))}</p></div><button class="button button-primary" data-action="referenceSearch" ${referenceSearchLoading || currentStatus.running || !selected ? 'disabled' : ''}>${esc(referenceSearchLoading ? t('loading') : t('referenceSearchRun'))}</button></section>`;
}
function renderReferenceSearch(): string {
    const result = referenceSearchResult;
    const hits = result?.references ?? [];
    const sourceOptions = REFERENCE_SOURCE_IDS.map(
        sourceId =>
            `<option value="${esc(sourceId)}" ${referenceSourceFilter === sourceId ? 'selected' : ''}>${esc(sourceLabel(sourceId))}</option>`,
    ).join('');
    const referenceRows = hits.length
        ? hits
              .map(hit => {
                  const confidence =
                      hit.confidence === 'confirmed' ? t('referenceSearchConfirmed') : t('referenceSearchUncertain');
                  const confidenceClass = hit.confidence === 'confirmed' ? 'good' : 'warn';
                  return `<div class="reference-result-row"><div class="reference-result-main"><strong class="finding-id">${esc(sourceLabel(hit.sourceId))} · ${esc(hit.usage)}</strong><span class="finding-location">${esc(referenceLocationText(hit.location))}</span><span class="reference-result-meta">${esc(hit.instanceId)} · ${esc(hit.kind)}${hit.inactive ? ` · ${esc(t('inactive'))}` : ''}</span></div><span class="badge ${confidenceClass}">${esc(confidence)}</span><button class="button button-quiet" id="reference-hit-${esc(hit.id)}" data-action="referenceFocus" data-hit-id="${esc(hit.id)}" aria-label="${esc(t('referenceSearchGraph'))}" title="${esc(t('referenceSearchGraph'))}">↗</button></div>`;
              })
              .join('')
        : `<div class="empty">${esc(result?.references.length ? t('empty') : t('referenceSearchNoResults'))}</div>`;
    const suggestions = (
        referenceSuggestions?.prefix === referenceTargetQuery.trim() ? referenceSuggestions.suggestions : []
    )
        .map(id => `<option value="${esc(id)}"></option>`)
        .join('');
    const suggestionStatus =
        referenceSuggestions?.prefix === referenceTargetQuery.trim() && referenceSuggestions.truncated
            ? `<small class="reference-suggestion-note" role="status">${esc(t('referenceSuggestionsLimited'))}</small>`
            : '';
    const status = result
        ? `<div class="reference-search-status" role="status"><span>${esc(t('lastScan'))}: ${esc(date(result.createdAt))}</span><span>${esc(t('coverage'))}: ${coverageBadge(result.coverage)}</span><span>${result.total} ${esc(t('kind'))}</span>${result.truncated ? `<span class="badge warn">${esc(t('partialCoverage'))}</span>` : ''}</div>`
        : '';
    const diagnostics = result?.diagnostics.length
        ? `<details class="coverage-details"><summary>${esc(t('coverage'))} · ${result.diagnostics.length}</summary><ul>${result.diagnostics
              .slice(0, 16)
              .map(code => `<li>${esc(code)}</li>`)
              .join('')}</ul></details>`
        : '';
    const targetWarning =
        result && !result.targetExists
            ? `<div class="alert" role="status">${esc(t('referenceSearchTargetMissing'))}</div>`
            : '';
    return `<section class="card reference-search-card"><div class="reference-search-form"><label for="referenceTarget">${esc(t('referenceSearchTarget'))}</label><div class="reference-search-fields"><div class="reference-target-picker"><input class="search" id="referenceTarget" type="search" list="referenceSuggestionList" value="${esc(referenceTargetQuery)}" autocomplete="off" placeholder="${esc(t('referenceSearchTarget'))}"><datalist id="referenceSuggestionList">${suggestions}</datalist><button type="button" class="button button-secondary" data-action="referenceBrowse" aria-haspopup="dialog" ${connection ? '' : 'disabled'}>${esc(t('referenceSearchBrowse'))}</button></div><label><span>${esc(t('referenceSearchType'))}</span><select class="control" id="referenceObjectType">${REFERENCE_OBJECT_TYPES.map(type => `<option value="${type}" ${referenceObjectType === type ? 'selected' : ''}>${esc(type)}</option>`).join('')}</select></label></div>${suggestionStatus}<div class="reference-filters"><label><span>${esc(t('source'))}</span><select class="control" id="referenceSourceFilter"><option value="">${esc(t('source'))}</option>${sourceOptions}</select></label><label><span>${esc(t('usage'))}</span><select class="control" id="referenceUsageFilter"><option value="">${esc(t('usage'))}</option>${['read', 'write', 'trigger', 'link'].map(usage => `<option value="${usage}" ${referenceUsageFilter === usage ? 'selected' : ''}>${esc(usage)}</option>`).join('')}</select></label></div></div>${referencePickerError ? `<div class="alert error" role="alert">${esc(referencePickerError)}</div>` : ''}${referenceSearchError ? `<div class="alert error" role="alert">${esc(referenceSearchError)}</div>` : ''}${copyStatus ? `<p class="copy-status" role="status">${esc(t(copyStatus === 'success' ? 'copied' : 'copyFailed'))}</p>` : ''}${referenceSearchLoading ? `<div class="progress" role="status" aria-label="${esc(t('loading'))}"></div>` : ''}${result ? `${targetWarning}${status}${diagnostics}<section class="reference-graph-card"><div class="card-heading"><h3>${esc(t('referenceSearchGraph'))}</h3><span class="muted">${esc(result.targetId)}</span>${result.graph.truncated ? `<span class="badge warn">${esc(t('partialCoverage'))}</span>` : ''}</div>${referenceGraphLegend()}<div class="graph-controls" role="group" aria-label="${esc(t('referenceSearchGraph'))}"><button class="button button-quiet" data-action="referenceBack" aria-label="${esc(t('targetUsagePrevious'))}" title="${esc(t('targetUsagePrevious'))}" ${referenceBackStack.length ? '' : 'disabled'}>←</button><button class="button button-quiet" data-action="referenceForward" aria-label="${esc(t('targetUsageNext'))}" title="${esc(t('targetUsageNext'))}" ${referenceForwardStack.length ? '' : 'disabled'}>→</button><button class="button button-quiet" id="referenceZoomOut" data-action="referenceZoomOut" aria-label="${esc(t('referenceSearchZoomOut'))}" title="${esc(t('referenceSearchZoomOut'))}" ${referenceZoom <= 0.35 ? 'disabled' : ''}>−</button><output class="graph-zoom-level">${Math.round(referenceZoom * 100)}%</output><button class="button button-quiet" id="referenceZoomIn" data-action="referenceZoomIn" aria-label="${esc(t('referenceSearchZoomIn'))}" title="${esc(t('referenceSearchZoomIn'))}" ${referenceZoom >= 1.75 ? 'disabled' : ''}>+</button><button class="button button-quiet" id="referenceZoomFit" data-action="referenceZoomFit" aria-label="${esc(t('referenceSearchZoomFit'))}" title="${esc(t('referenceSearchZoomFit'))}">⤢</button></div>${referenceGraph(result)}${referenceDetails(result)}</section><div class="toolbar reference-results-toolbar"><input class="search" id="referenceResultQuery" type="search" value="${esc(referenceResultQuery)}" placeholder="${esc(t('search'))}" aria-label="${esc(t('search'))}"><label><span>${esc(t('sourceName'))}</span><select class="control" id="referenceSort"><option value="source" ${referenceSort === 'source' ? 'selected' : ''}>${esc(t('sourceName'))}</option><option value="location" ${referenceSort === 'location' ? 'selected' : ''}>${esc(t('location'))}</option><option value="usage" ${referenceSort === 'usage' ? 'selected' : ''}>${esc(t('usage'))}</option><option value="target" ${referenceSort === 'target' ? 'selected' : ''}>ID</option></select></label></div><div class="reference-results-list">${referenceRows}</div><div class="card-heading reference-pagination"><span class="muted">${hits.length} / ${result.total}</span><div><button class="button button-secondary" data-action="referencePage" data-offset="${Math.max(0, result.offset - REFERENCE_PAGE_SIZE)}" ${result.offset === 0 || referenceSearchLoading ? 'disabled' : ''}>${esc(t('targetUsagePrevious'))}</button> <button class="button button-secondary" data-action="referencePage" data-offset="${result.nextPage ?? 0}" ${result.nextPage === undefined || referenceSearchLoading ? 'disabled' : ''}>${esc(t('targetUsageNext'))}</button></div></div>` : ''}</section>`;
}

function scanSettingsFailure(error: unknown): string {
    const detail = error instanceof Error ? error.message : '';
    return detail ? `${t('scanSettingsError')} (${detail})` : t('scanSettingsError');
}

async function loadScanSettings(): Promise<void> {
    const instance = selected;
    scanSettings = undefined;
    try {
        await scanSettingsIdle;
        if (selected !== instance) {
            return;
        }
        const result = await send<ScanSettings>('scanScope');
        if (selected !== instance) {
            return;
        }
        scanSettings = {
            ...result,
            scope: { ...result.scope, includedScripts: result.scope.includedScripts ?? {} },
        };
        scanSettingsMessage = '';
    } catch (error) {
        if (selected !== instance) {
            return;
        }
        scanSettingsMessage = scanSettingsFailure(error);
    }
    if (activeView === 'scanSettings') {
        render();
    }
}

type ScriptTree = { children: Map<string, ScriptTree>; id: string; script: boolean };
function scopeBranchButtons(instance: string, path?: string, disabled = false): string {
    const target = path ? `${path} (${instance})` : instance;
    const label = `${t(path ? 'excludeBranch' : 'excludeInstance')}: ${target}`;
    return `<span class="scope-actions"><button type="button" class="scope-action" data-scope-branch="exclude" data-instance="${esc(instance)}" ${path ? `data-path="${esc(path)}"` : ''} title="${esc(label)}" aria-label="${esc(label)}" ${disabled ? 'disabled' : ''}><span aria-hidden="true">−</span></button></span>`;
}
function renderScriptTree(
    node: ScriptTree,
    instance: string,
    excluded: string[],
    included: string[],
    instanceExcluded: boolean,
): string {
    return [...node.children.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([name, child]) => {
            const checked = !branchExcluded(excluded, included, child.id, instanceExcluded);
            const checkbox = `<input type="checkbox" data-scope-script="${esc(child.id)}" data-instance="${esc(instance)}" aria-label="${esc(`${child.id} (${instance})`)}" ${checked ? 'checked' : ''}>`;
            const content = child.children.size
                ? `<details data-scope-node="${esc(`${instance}:${child.id}`)}"><summary><span>${esc(name)}</span></summary><div class="scope-children">${renderScriptTree(child, instance, excluded, included, instanceExcluded)}</div></details>`
                : `<span class="scope-leaf">${esc(name)}</span>`;
            return `<div class="scope-row${child.children.size ? '' : ' scope-script-leaf'}">${checkbox}${child.children.size ? scopeBranchButtons(instance, child.id) : ''}${content}</div>`;
        })
        .join('');
}
function renderScanSettings(): string {
    if (!scanSettings) {
        return `<section class="card"><p>${esc(scanSettingsMessage || t('loading'))}</p></section>`;
    }
    const { scope, instances, scripts } = scanSettings;
    const rows = instances
        .map(instance => {
            const tree: ScriptTree = { children: new Map(), id: '', script: false };
            if (instance.startsWith('javascript.')) {
                const scopedScripts = [
                    ...scripts,
                    ...(scope.excludedScripts[instance] ?? []).map(id => ({ id, engine: instance, folder: false })),
                    ...(scope.includedScripts[instance] ?? []).map(id => ({ id, engine: instance, folder: false })),
                ];
                for (const script of scopedScripts) {
                    if (!(
                        script.folder ||
                        script.id.startsWith('script.js.global.') ||
                        script.id === 'script.js.global' ||
                        script.engine === instance ||
                        script.engine === `system.adapter.${instance}`
                    )) {
                        continue;
                    }
                    let node = tree;
                    let path = 'script.js';
                    for (const part of script.id.slice('script.js.'.length).split('.')) {
                        path += `.${part}`;
                        if (!node.children.has(part)) {
                            node.children.set(part, { children: new Map(), id: path, script: false });
                        }
                        node = node.children.get(part)!;
                    }
                    node.script = true;
                }
            }
            const instanceCheck = `<input type="checkbox" data-scope-instance="${esc(instance)}" aria-label="${esc(instance)}" ${scope.excludedInstances.includes(instance) ? '' : 'checked'}>`;
            const content = tree.children.size
                ? `<details data-scope-node="${esc(instance)}"><summary><span>${esc(instance)}</span></summary><div class="scope-children">${renderScriptTree(tree, instance, scope.excludedScripts[instance] ?? [], scope.includedScripts[instance] ?? [], scope.excludedInstances.includes(instance))}</div></details>`
                : `<span class="scope-leaf">${esc(instance)}</span>`;
            return `<div class="scope-row scope-instance">${instanceCheck}${scopeBranchButtons(instance)}${content}</div>`;
        })
        .join('');
    return `<section class="card"><h2>${esc(t('scanSettings'))}</h2><p>${esc(t('scanSettingsHelp'))}</p><div class="scope-list">${rows}</div><p><button class="button button-primary" data-action="saveScanSettings">${esc(t('saveScanSettings'))}</button></p><p role="status">${esc(scanSettingsMessage)}</p></section>`;
}

function disconnectFindingsObserver(): void {
    findingsObserver?.disconnect();
    findingsObserver = undefined;
}
function bindFindingsObserver(): void {
    if (typeof IntersectionObserver === 'undefined') {
        return;
    }
    const view = activeView;
    const action =
        view === 'findings' && !findingsAutoLoadBlocked ? 'more' : view === 'targetUsage' ? 'targetUsageMore' : '';
    const moreButton = action && app.querySelector<HTMLButtonElement>(`[data-action="${action}"]`);
    if (!moreButton) {
        return;
    }
    findingsObserver = new IntersectionObserver(
        entries => {
            if (activeView === view && moreButton.isConnected && entries.some(entry => entry.isIntersecting)) {
                if (action === 'more' && !findingsAutoLoadBlocked) {
                    void loadFindings(false);
                } else if (action === 'targetUsageMore') {
                    moreButton.click();
                }
            }
        },
        { rootMargin: '200px 0px' },
    );
    findingsObserver.observe(moreButton);
}
function render(): void {
    disconnectFindingsObserver();
    const openScopeNodes = new Set(
        [...app.querySelectorAll<HTMLDetailsElement>('details[data-scope-node][open]')].map(
            node => node.dataset.scopeNode,
        ),
    );
    const focused = document.activeElement;
    const focusId =
        (focused instanceof HTMLElement || focused instanceof SVGElement) && app.contains(focused) ? focused.id : '';
    const selection = focused instanceof HTMLInputElement ? [focused.selectionStart, focused.selectionEnd] : [];
    const r = currentStatus.report;
    const err = errorMessage
        ? `<div class="alert ${errorMessage === t('acl') || errorMessage === t('offline') ? 'error' : ''}" role="alert">${esc(errorMessage)} <button class="button button-quiet" data-action="retry">${esc(t('retry'))}</button></div>`
        : '';
    const noticeText = enumMemberNotice || aliasRepairNotice;
    const notice = noticeText ? `<div class="alert" role="status">${esc(noticeText)}</div>` : '';
    app.innerHTML = `<header class="topbar"><img class="brand-icon" src="${preview ? '../admin/icon.png' : 'icon.png'}" alt=""><div class="brand"><h1>${esc(t('title'))}</h1><p>${esc(t('subtitle'))}</p></div>${renderInstanceSelector()}<div class="top-status">${renderIntegrationSummary(r)}</div></header>
 ${err}${notice}<nav class="nav" aria-label="${esc(t('title'))}">${[
     ['findings', 'referenceIssuesTab'],
     ['targetUsage', 'targetUsage'],
     ['referenceSearch', 'referenceSearch'],
     ['history', 'history'],
     ['scanSettings', 'scanSettings'],
 ]
     .map(
         ([id, label]) =>
             `<button data-view="${id}" ${activeView === id ? 'aria-current="page"' : ''}>${esc(t(label))}</button>`,
     )
     .join('')}</nav>
 ${activeView === 'scanSettings' ? `<section class="page-action-bar"><h2>${esc(t('scanSettings'))}</h2></section>` : activeView === 'findings' ? renderScanSummary() : activeView === 'targetUsage' ? renderTargetUsageActionBar() : activeView === 'referenceSearch' ? renderReferenceSearchActionBar() : renderHistoryActionBar()}
 ${activeView === 'findings' ? renderFindings() : activeView === 'targetUsage' ? renderTargetUsage() : activeView === 'referenceSearch' ? renderReferenceSearch() : activeView === 'history' ? renderHistory() : renderScanSettings()}
 ${aliasDeletionPreparing ? renderAliasWaitDialog() : aliasDeletionDialog ? renderAliasDeletionDialog() : modalFinding ? renderModal(modalFinding) : targetUsageDetailTarget ? renderTargetUsageDialog() : ''}`;
    app.querySelectorAll<HTMLDetailsElement>('details[data-scope-node]').forEach(node => {
        node.open = openScopeNodes.has(node.dataset.scopeNode);
    });
    if (activeView === 'scanSettings' && scanSettings) {
        updateScopeControls();
    }
    bind();
    bindFindingsObserver();
    if (aliasDeletionPreparing) {
        app.querySelector<HTMLElement>('#aliasWaitDialog')?.focus({ preventScroll: true });
    } else if (focusId) {
        const replacement = document.getElementById(focusId);
        replacement?.focus({ preventScroll: true });
        if (replacement instanceof HTMLInputElement && selection[0] != null && selection[1] != null) {
            replacement.setSelectionRange(selection[0], selection[1]);
        }
    }
}
function renderScanSummary(): string {
    const report = currentStatus.report;
    const active = currentStatus.running;
    const errorKey: Record<string, string> = {
        'source-failure': 'scanSourceFailure',
        'scan-timeout': 'scanTimeout',
        'scan-failed': 'scanFailed',
        'storage-failure': 'scanStorageFailure',
    };
    const summary = active
        ? `${t('scanning')}${report ? ` · ${date(report.finishedAt)}` : ''}`
        : report
          ? `${t('lastScan')}: ${date(report.finishedAt)}`
          : t('noReport');
    return `<section class="page-action-bar scan-summary" aria-labelledby="scanSummaryTitle"><div><h2 id="scanSummaryTitle">${esc(t('referenceIssuesTab'))}</h2><p class="muted">${esc(summary)}</p>${currentStatus.lastError ? `<div class="scan-summary-meta"><span class="badge bad">${esc(t(errorKey[currentStatus.lastError] ?? 'scanError'))}</span></div>` : ''}${active ? `<div class="progress" aria-label="${esc(t('scanning'))}"></div>` : ''}</div><button class="button button-primary" data-action="start" ${active || targetUsageLoading || !selected || errorMessage === t('acl') ? 'disabled' : ''}>${active ? esc(t('scanning')) : esc(t('start'))}</button></section>`;
}
function renderIntegrationSummary(report?: ScanReport): string {
    if (!report) {
        return '';
    }
    const counts = integrationStatusCounts(report.sources);
    const pillCounts = integrationStatusPillCounts(counts);
    const integrationRows = report.sources
        .map(source => {
            const sourceStatus = integrationStatus(source);
            const status =
                sourceStatus === 'succeeded'
                    ? t('integrationSucceeded')
                    : sourceStatus === 'skipped'
                      ? t('skipped')
                      : t('integrationFailed');
            const statusClass = sourceStatus === 'failed' ? 'bad' : sourceStatus === 'skipped' ? 'warn' : 'good';
            const coverage =
                source.coverage === 'partial' ? t('partialCoverage') : source.coverage === 'error' ? t('error') : '';
            const reason =
                sourceStatus !== 'succeeded'
                    ? source.diagnostics.length
                        ? source.diagnostics
                              .map(diagnostic =>
                                  formatCoverageDiagnostic(source.instanceId || source.sourceId, diagnostic),
                              )
                              .join(' · ')
                        : t(
                              source.coverage === 'not-installed'
                                  ? 'notInstalled'
                                  : source.coverage === 'skipped'
                                    ? 'skipped'
                                    : source.coverage === 'partial'
                                      ? 'partialCoverage'
                                      : 'error',
                          )
                    : '';
            return `<li><div class="integration-status-row"><strong>${esc(source.sourceId)}</strong><span class="badge ${statusClass}">${esc(status)}${coverage ? ` · ${esc(coverage)}` : ''}</span></div>${source.instanceId ? `<span class="muted integration-instance">${esc(source.instanceId)}</span>` : ''}${reason ? `<p class="integration-reason">${esc(reason)}</p>` : ''}</li>`;
        })
        .join('');
    const summaryLabel = `${t('sources')}: ${pillCounts.succeeded} ${t('integrationSucceeded')}${pillCounts.failed === undefined ? '' : `, ${pillCounts.failed} ${t('integrationFailed')}`}`;
    return `<div id="integrationSummary" class="integration-summary" tabindex="0" role="group" aria-label="${esc(summaryLabel)}" aria-describedby="integrationStatusDetails"><span class="integration-count-pill" aria-hidden="true"><span class="integration-succeeded">${pillCounts.succeeded} ${esc(t('integrationSucceeded'))}</span>${pillCounts.failed === undefined ? '' : `<span class="integration-failed">${pillCounts.failed} ${esc(t('integrationFailed'))}</span>`}</span><div id="integrationStatusDetails" class="integration-summary-details" role="tooltip"><strong>${esc(t('sources'))}</strong><ul>${integrationRows}</ul></div></div>`;
}
function renderTargetUsageActionBar(): string {
    return `<section class="page-action-bar" aria-labelledby="targetUsageTitle"><div><h2 id="targetUsageTitle">${esc(t('targetUsage'))}</h2><p class="muted">${esc(t('targetUsageIntro'))}</p></div><button class="button button-primary" data-action="targetUsage" ${!selected || currentStatus.running || targetUsageLoading ? 'disabled' : ''}>${esc(targetUsageLoading ? t('targetUsageLoading') : t('targetUsageCheck'))}</button></section>`;
}

function renderTargetUsageIncompleteAlert(): string {
    return `<div class="alert alert-disclosure" role="status"><details><summary>${esc(t('targetUsageIncompleteSummary'))}</summary><p>${esc(t('targetUsageIncomplete'))}</p></details></div>`;
}
function targetUsageLocation(location: TargetUsageLocation): string {
    return (
        [
            location.label,
            location.objectId,
            location.file,
            location.project,
            location.view,
            location.widget,
            location.line
                ? `${t('sourceLineNumber')} ${location.line}${location.column ? `:${location.column}` : ''}`
                : '',
            location.path?.length ? JSON.stringify(location.path) : '',
        ]
            .filter(Boolean)
            .join(' · ') || '—'
    );
}
function renderTargetUsage(): string {
    const result = targetUsageReport;
    if (!result) {
        return `<section class="card">${currentStatus.running ? `<div class="alert">${esc(t('targetUsageScanRunning'))}</div>` : ''}${targetUsageError ? `<div class="alert error" role="alert">${esc(targetUsageError)}</div>` : ''}${targetUsageLoading ? `<div class="progress" aria-label="${esc(t('targetUsageLoading'))}"></div>` : `<div class="empty">${esc(t('targetUsageAwaiting'))}</div>`}</section>`;
    }

    const pages = Math.max(1, Math.ceil(result.matchedTotal / TARGET_USAGE_PAGE_SIZE));
    const visible = result.items;
    const counts = result.counts;
    const rows = targetUsageLoading
        ? `<div class="progress" role="status" aria-label="${esc(t('targetUsageLoading'))}"></div>`
        : visible.length
          ? visible
                .map(item => {
                    const references = item.references
                        .map(
                            reference =>
                                `<div class="finding-location"><strong>${esc(sourceLabel(reference.sourceId))}</strong>${reference.instanceId ? ` · ${esc(reference.instanceId)}` : ''} · ${esc(targetUsageLocation(reference.location))}</div>`,
                        )
                        .join('');
                    const additional = Math.max(0, item.referenceCount - item.references.length);
                    const statusLabel =
                        item.status === 'used'
                            ? t('targetUsageUsedBadge')
                            : item.status === 'not-referenced'
                              ? t('targetUsageNotReferencedBadge')
                              : t('targetUsageUnknownBadge');
                    const statusClass = item.status === 'used' ? 'good' : 'warn';
                    const familyName =
                        item.family === 'alias'
                            ? 'alias.0.*'
                            : item.family === 'user-data'
                              ? '0_userdata.0.*'
                              : t('targetUsageManualObjects');
                    return `<button type="button" class="finding-row target-usage-row" data-action="targetUsageDetails" data-target-id="${esc(item.targetId)}" aria-haspopup="dialog"><span class="finding-content"><span class="finding-id">${esc(item.targetId)}</span><span class="finding-location">${esc(familyName)}</span></span><span class="finding-source">${references || `<span class="finding-instance">—</span>`}${additional ? `<span class="finding-instance">${additional} ${esc(t('targetUsageMoreLocations'))}</span>` : ''}</span><span class="badge finding-outcome ${statusClass}">${esc(statusLabel)}</span></button>`;
                })
                .join('')
          : `<div class="empty">${esc(t('targetUsageNoMatches'))}</div>`;
    const familyDetails = (['alias', 'user-data', 'custom-data'] as const)
        .map(family => {
            const detail = result.families[family];
            const name =
                family === 'alias'
                    ? 'alias.0.*'
                    : family === 'user-data'
                      ? '0_userdata.0.*'
                      : t('targetUsageManualObjects');
            const diagnostics = detail.diagnostics
                .map(code =>
                    targetUsageFamilyDiagnostic(
                        code,
                        t('targetUsageStateListLimit'),
                        t('targetUsageObjectScanIncomplete'),
                    ),
                )
                .join(', ');
            return `<div class="source target-usage-family"><span class="source-name">${esc(name)}</span>${coverageBadge(detail.coverage)}${diagnostics ? `<span class="finding-instance">${esc(diagnostics)}</span>` : ''}</div>`;
        })
        .join('');
    const sourceDetails = result.sources
        .map(
            source =>
                `<div class="source target-usage-source" title="${esc(source.instanceId)}"><span class="source-name">${esc(sourceLabel(source.sourceId))}${source.instanceId ? ` · ${esc(source.instanceId)}` : ''}</span>${coverageBadge(source.coverage)}${source.diagnostics.length ? `<span class="finding-instance">${esc(source.diagnostics.map(code => targetUsageSourceDiagnostic(code, t('targetUsageDynamicTargetUsage'), t('targetUsageObjectScanIncomplete'), t('targetUsageUnsupportedTarget'))).join(', '))}</span>` : ''}</div>`,
        )
        .join('');
    const pageLabel = `${t('targetUsagePage')} ${targetUsagePage + 1}/${pages} · ${visible.length ? result.offset + 1 : 0}-${result.offset + visible.length} / ${result.matchedTotal}`;
    return `<section class="card">${currentStatus.running ? `<div class="alert">${esc(t('targetUsageScanRunning'))}</div>` : ''}${result.coverage !== 'complete' ? renderTargetUsageIncompleteAlert() : ''}${targetUsageError ? `<div class="alert error" role="alert">${esc(targetUsageError)}</div>` : ''}<div><section class="card"><div class="card-heading"><h3>${esc(t('targetUsageStates'))}</h3>${coverageBadge(result.coverage)}</div><div class="stats target-usage-stats"><div class="stat"><strong>${counts.used}</strong><span>${esc(t('targetUsageUsed'))}</span></div><div class="stat"><strong>${counts.notReferenced}</strong><span>${esc(t('targetUsageNotReferenced'))}</span></div><div class="stat"><strong>${counts.unknown}</strong><span>${esc(t('targetUsageUnknown'))}</span></div></div><div class="source-list target-usage-family-list">${familyDetails}</div><details class="coverage-details"><summary>${esc(t('targetUsageSources'))} · ${result.sources.length}</summary><div class="source-list target-usage-source-list">${sourceDetails || `<div class="empty">${esc(t('targetUsageNoStates'))}</div>`}</div>${
        result.diagnostics.filter(code => code !== 'source-coverage-incomplete' && code !== 'uncertain-reference')
            .length
            ? `<ul>${result.diagnostics
                  .filter(code => code !== 'source-coverage-incomplete' && code !== 'uncertain-reference')
                  .map(
                      code =>
                          `<li>${esc(targetUsageSourceDiagnostic(code, t('targetUsageDynamicTargetUsage'), t('targetUsageObjectScanIncomplete'), t('targetUsageUnsupportedTarget')))}</li>`,
                  )
                  .join('')}</ul>`
            : ''
    }</details></section></div><div class="toolbar"><input class="search" id="targetUsageQuery" type="search" placeholder="${esc(t('targetUsageSearch'))}" value="${esc(targetUsageQuery)}" aria-label="${esc(t('targetUsageSearch'))}"><label class="sr-only" for="targetUsageStatus">${esc(t('targetUsageStatus'))}</label><select class="control" id="targetUsageStatus"><option value="review" ${targetUsageStatus === 'review' ? 'selected' : ''}>${esc(t('targetUsageReview'))}</option><option value="used" ${targetUsageStatus === 'used' ? 'selected' : ''}>${esc(t('targetUsageUsed'))}</option><option value="not-referenced" ${targetUsageStatus === 'not-referenced' ? 'selected' : ''}>${esc(t('targetUsageNotReferenced'))}</option><option value="unknown" ${targetUsageStatus === 'unknown' ? 'selected' : ''}>${esc(t('targetUsageUnknown'))}</option></select></div><div class="table-list">${rows}</div><div class="card-heading target-usage-reference-pagination" style="margin-top:14px"><span class="muted">${esc(pageLabel)}</span><div class="target-usage-reference-controls"><button class="button button-secondary" data-action="targetUsagePrevious" ${targetUsagePage === 0 || targetUsageLoading ? 'disabled' : ''}>${esc(t('targetUsagePrevious'))}</button>${targetUsagePage < pages - 1 ? `<button class="button button-secondary" id="targetUsageLoadMore" data-action="targetUsageMore" ${targetUsageLoading ? 'disabled' : ''}>${esc(t('targetUsageNext'))}</button>` : ''}</div></div></section>`;
}
function renderTargetUsageDialog(): string {
    const result = targetUsageDetailResponse;
    const count = result?.referenceCount ?? 0;
    const referenceLimit = result ? result.maxOffset + TARGET_USAGE_REFERENCE_PAGE_SIZE : 0;
    const pages = Math.max(1, Math.ceil(Math.min(count, referenceLimit) / TARGET_USAGE_REFERENCE_PAGE_SIZE));
    const truncated = !!result && count > referenceLimit;
    if (result) {
        targetUsageDetailPage = Math.min(targetUsageDetailPage, pages - 1);
    }
    const references = result?.references ?? [];
    const rows = references
        .map(
            reference =>
                `<div class="usage-reference"><span><span class="finding-source-label">${esc(t('sourceName'))}</span><strong>${esc(sourceLabel(reference.sourceId))}</strong></span><span><span class="finding-source-label">${esc(t('instance'))}</span><strong>${esc(reference.instanceId || '—')}</strong></span><span><span class="finding-source-label">${esc(t('location'))}</span><strong>${esc(targetUsageLocation(reference.location))}</strong></span></div>`,
        )
        .join('');
    const sources = result?.sources
        .map(
            source =>
                `<div class="source" title="${esc(source.instanceId)}"><span class="source-name">${esc(sourceLabel(source.sourceId))}${source.instanceId ? ` · ${esc(source.instanceId)}` : ''}</span>${coverageBadge(source.coverage)}${source.diagnostics.length ? `<span class="finding-instance">${esc(source.diagnostics.map(code => targetUsageSourceDiagnostic(code, t('targetUsageDynamicTargetUsage'), t('targetUsageObjectScanIncomplete'), t('targetUsageUnsupportedTarget'))).join(', '))}</span>` : ''}</div>`,
        )
        .join('');
    return `<div class="modal-backdrop" data-action="targetUsageBackdrop"><section class="dialog" role="dialog" aria-modal="true" aria-labelledby="targetUsageDetailTitle"><div class="dialog-header target-usage-dialog-header"><div class="target-usage-dialog-heading"><h2 id="targetUsageDetailTitle">${esc(t('targetUsageReferenceDetails'))}</h2><div class="finding-id">${esc(targetUsageDetailTarget)}</div></div><button type="button" class="close" data-action="close" aria-label="${esc(t('close'))}">×</button></div>${result?.coverage !== 'complete' && result ? renderTargetUsageIncompleteAlert() : ''}${targetUsageDetailLoading ? `<div class="progress" role="status" aria-label="${esc(t('targetUsageLoading'))}"></div>` : ''}${targetUsageDetailError ? `<div class="alert error" role="alert">${esc(targetUsageDetailError)} <button class="button button-quiet" data-action="targetUsageRetry" ${targetUsageDetailLoading ? 'disabled' : ''}>${esc(t('retry'))}</button></div>` : ''}${
        result
            ? `<div class="card-heading"><strong>${esc(t('targetUsageReferenceCount'))}: ${count}</strong>${coverageBadge(truncated && result.coverage === 'complete' ? 'partial' : result.coverage)}</div>${!targetUsageDetailLoading && !references.length && !targetUsageDetailError ? `<div class="empty">${esc(t('targetUsageNoReferences'))}</div>` : `<div class="table-list">${rows}</div>`}<div class="card-heading target-usage-reference-pagination" style="margin-top:14px"><span class="muted">${esc(t('targetUsagePage'))} ${targetUsageDetailPage + 1}/${pages}</span><div class="target-usage-reference-controls"><button class="button button-secondary" data-action="targetUsageReferencePage" data-page="-1" ${targetUsageDetailPage === 0 || targetUsageDetailLoading ? 'disabled' : ''}>${esc(t('targetUsagePrevious'))}</button> <button class="button button-secondary" data-action="targetUsageReferencePage" data-page="1" ${targetUsageDetailPage >= pages - 1 || targetUsageDetailLoading ? 'disabled' : ''}>${esc(t('targetUsageNext'))}</button>${!targetUsageDetailLoading && count > 0 ? `<button type="button" class="button button-primary target-usage-reference-search" data-action="targetUsageReferenceSearch" aria-label="${esc(t('targetUsageReferenceSearch'))}">${esc(t('targetUsageReferenceSearch'))}</button>` : ''}</div></div><details class="coverage-details"><summary>${esc(t('targetUsageSources'))}</summary><div class="source-list">${sources || `<div class="empty">${esc(t('targetUsageNoStates'))}</div>`}</div>${
                  result.diagnostics.filter(
                      code => code !== 'source-coverage-incomplete' && code !== 'uncertain-reference',
                  ).length
                      ? `<ul>${result.diagnostics
                            .filter(code => code !== 'source-coverage-incomplete' && code !== 'uncertain-reference')
                            .map(
                                code =>
                                    `<li>${esc(targetUsageSourceDiagnostic(code, t('targetUsageDynamicTargetUsage'), t('targetUsageObjectScanIncomplete'), t('targetUsageUnsupportedTarget')))}</li>`,
                            )
                            .join('')}</ul>`
                      : ''
              }</details>`
            : ''
    }</section></div>`;
}
function renderOutcomeFilter(): string {
    const summary = filters.outcomes.length ? filters.outcomes.map(outcomeLabel).join(', ') : t('outcome');
    return `<div class="outcome-filter">
        <button class="control outcome-trigger" type="button" id="filterOutcomeToggle" data-action="toggleOutcomeFilter" aria-label="${esc(`${t('outcomeMenuLabel')}: ${summary}`)}" aria-expanded="${outcomeMenuOpen}" aria-controls="outcomeFilterMenu"><span class="outcome-trigger-text">${esc(summary)}</span><span aria-hidden="true">▾</span></button>
        <div class="outcome-menu" id="outcomeFilterMenu" role="group" aria-label="${esc(t('outcomeMenuLabel'))}" aria-describedby="outcomeFilterHint" ${outcomeMenuOpen ? '' : 'hidden'}>
            <p class="outcome-menu-hint" id="outcomeFilterHint">${esc(t('outcomeMenuHint'))}</p>
            <fieldset class="outcome-options"><legend class="sr-only">${esc(t('outcomeMenuLabel'))}</legend>${OUTCOMES.map(outcome => `<label class="outcome-option" for="outcome-checkbox-${outcome}"><input id="outcome-checkbox-${outcome}" type="checkbox" data-outcome-filter="${outcome}" value="${outcome}" ${filters.outcomes.includes(outcome) ? 'checked' : ''}><span>${esc(outcomeLabel(outcome))}</span></label>`).join('')}</fieldset>
            <button class="button button-quiet outcome-clear" type="button" id="clearOutcomeSelection" data-action="clearOutcomes" ${filters.outcomes.length ? '' : 'disabled'}>${esc(t('outcomeSelectionClear'))}</button>
        </div>
    </div>`;
}
function batchFilterKey(): string {
    return JSON.stringify({
        query: filters.query,
        sourceId: filters.sourceId,
        instanceId: filters.instanceId,
        outcomes: filters.outcomes,
        status: filters.status,
    });
}
function clearAliasDeletionSelection(): void {
    aliasDeletionSelection.clear();
    aliasDeletionSelectionReportId = currentStatus.report?.id ?? '';
    aliasDeletionSelectionNotice = '';
}
function renderAliasWaitDialog(): string {
    const label = t('aliasBatchPreparing');
    return `<div class="modal-backdrop"><section class="dialog alias-wait-dialog" id="aliasWaitDialog" role="dialog" aria-modal="true" aria-labelledby="aliasWaitTitle" tabindex="-1"><h2 id="aliasWaitTitle">${esc(label)}</h2><progress aria-label="${esc(label)}"></progress></section></div>`;
}
function renderAliasDeletionDialog(): string {
    if (!aliasDeletionDialog) {
        return '';
    }
    const { preparation } = aliasDeletionDialog;
    const items = preparation.items
        .map(item => {
            const inbound = item.inbound;
            const references =
                inbound?.references
                    .map(reference => {
                        const location = [reference.location.objectId, reference.location.file, reference.location.path]
                            .filter(Boolean)
                            .map(value => (Array.isArray(value) ? JSON.stringify(value) : String(value)))
                            .join(' · ');
                        return `<li><code>${esc(reference.sourceId)}${reference.instanceId ? ` (${esc(reference.instanceId)})` : ''}</code> · ${esc(reference.usage)} · ${esc(location || reference.kind)}${reference.inactive ? ` · ${esc(t('inactive'))}` : ''}</li>`;
                    })
                    .join('') ?? '';
            const knownReferences = inbound?.count
                ? `<details><summary>${esc(t('aliasBatchKnownReferences'))}: ${inbound.count}${inbound.truncated ? '+' : ''}</summary><ul>${references}</ul></details>`
                : `<p>${esc(t('aliasBatchNoReferences'))}</p>`;
            return `<li class="alias-batch-item"><strong><code>${esc(item.aliasId)}</code></strong><span>→ <code>${esc(item.targetId)}</code></span>${knownReferences}${inbound?.uncertain ? `<p class="muted">${esc(t('partialCoverage'))}</p>` : ''}</li>`;
        })
        .join('');
    const coverageWarning =
        preparation.inboundCoverage !== 'complete' ||
        preparation.reportCoverage !== 'complete' ||
        preparation.inboundDiagnostics.length
            ? `<div class="alert" role="status">${esc(t('aliasBatchCoverageWarning'))}${preparation.inboundDiagnostics.length ? `<details><summary>${esc(t('details'))}</summary><ul>${preparation.inboundDiagnostics.map(item => `<li>${esc(item)}</li>`).join('')}</ul></details>` : ''}</div>`
            : '';
    const backup = `<section class="alias-batch-backup"><strong>${esc(t(preview ? 'aliasBatchBackupPreview' : 'aliasBatchBackupReady'))}</strong><p><code>${esc(preparation.backup.fileName)}</code> (UTC) · ${preparation.backup.byteLength} bytes</p><details><summary>${esc(t('details'))}</summary><p>${esc(t('aliasBatchBackupFormat'))}</p><p>${esc(t('aliasBatchBackupRetention'))}</p><p>${esc(t('aliasBatchBackupRestore'))}</p></details><button class="button button-secondary" data-action="downloadAliasDeletionBackup" ${aliasDeletionBusy ? 'disabled' : ''}>${esc(t('aliasBatchBackupDownload'))}</button></section>`;
    const confirmPhase = aliasDeletionDialog.phase === 'confirm';
    const reasonKeys: Record<string, string> = {
        'inbound-references-changed': 'aliasBatchReferencesChanged',
        'batch-stopped-after-reference-change': 'aliasBatchStoppedAfterReferenceChange',
        'inbound-reference-check-failed': 'aliasBatchReferenceCheckFailed',
    };
    const results =
        aliasDeletionDialog.phase === 'result'
            ? `<h3>${esc(t('aliasBatchResult'))}</h3><ul class="alias-batch-results">${aliasDeletionDialog.result.outcomes
                  .map(
                      outcome =>
                          `<li><span class="badge ${outcome.status === 'deleted' ? 'good' : outcome.status === 'failed' ? 'bad' : 'warn'}">${esc(t(`aliasBatch${outcome.status[0].toUpperCase()}${outcome.status.slice(1)}`))}</span> <code>${esc(outcome.aliasId)}</code> → <code>${esc(outcome.targetId)}</code>${outcome.reason && Object.hasOwn(reasonKeys, outcome.reason) ? ` <span>— ${esc(t(reasonKeys[outcome.reason]))}</span>` : ''}</li>`,
                  )
                  .join(
                      '',
                  )}</ul>${aliasDeletionDialog.result.followUpScan ? `<p class="muted">${esc(t('started'))}</p>` : ''}`
            : `<p class="muted">${esc(t('aliasBatchReviewWarning'))}</p><label class="alias-batch-ack"><input id="aliasBatchRiskAcknowledged" type="checkbox" ${aliasDeletionRiskAcknowledged ? 'checked' : ''}><span>${esc(t('aliasBatchRiskAcknowledgement'))}</span></label>`;
    const confirmEnabled = confirmPhase && !aliasDeletionBusy && aliasDeletionRiskAcknowledged;
    return `<div class="modal-backdrop alias-batch-backdrop" data-action="aliasBatchBackdrop"><section class="dialog alias-batch-dialog" role="dialog" aria-modal="true" aria-labelledby="aliasBatchTitle"><div class="dialog-header"><div><h2 id="aliasBatchTitle">${esc(t('aliasBatchTitle'))}</h2></div><button class="close" id="aliasBatchClose" data-action="closeAliasBatch" aria-label="${esc(t('close'))}" ${aliasDeletionBusy ? 'disabled' : ''}>×</button></div><div class="alias-batch-summary"><strong>${preparation.count}</strong> ${esc(t('aliasBatchSelected'))}</div>${coverageWarning}<ol class="alias-batch-items">${items}</ol>${backup}${results}${aliasDeletionError ? `<div class="alert error" role="alert">${esc(aliasDeletionError)}</div>` : ''}<div class="alias-batch-actions">${confirmPhase ? `<button class="button button-danger" data-action="confirmAliasDeletion" ${confirmEnabled ? '' : 'disabled'}>${esc(aliasDeletionBusy ? t('aliasBatchDeleting') : t('aliasBatchConfirm'))}</button>` : ''}<button class="button button-secondary" data-action="closeAliasBatch" ${aliasDeletionBusy ? 'disabled' : ''}>${esc(t('close'))}</button></div></section></div>`;
}
function renderFindings(): string {
    const selectedCount = aliasDeletionSelection.size;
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
    return `<section class="card"><div class="card-heading"><h3>${esc(t('findings'))} <span class="muted">(${total})</span>${findingCounts ? ` <span class="muted">${esc(t('active'))}: ${findingCounts.active} · ${esc(t('stale'))}: ${findingCounts.stale}</span>` : ''}</h3><button class="button button-secondary" data-action="export">${esc(t('export'))}</button></div><div class="toolbar"><input class="search" id="query" type="search" placeholder="${esc(t('search'))}" value="${esc(filters.query)}" aria-label="${esc(t('search'))}"><div class="filters"><label class="sr-only" for="filterSource">${esc(t('source'))}</label><select class="control" id="filterSource"><option value="">${esc(t('source'))}</option>${sources.map(s => `<option value="${esc(s)}" ${filters.sourceId === s ? 'selected' : ''}>${esc(sourceLabel(s))}</option>`).join('')}</select><label class="sr-only" for="filterInstance">${esc(t('instance'))}</label><select class="control" id="filterInstance"><option value="">${esc(t('instance'))}</option>${sourceInstances.map(id => `<option value="${esc(id)}" ${filters.instanceId === id ? 'selected' : ''}>${esc(id)}</option>`).join('')}</select>${renderOutcomeFilter()}<label class="sr-only" for="filterStatus">${esc(t('status'))}</label><select class="control" id="filterStatus"><option value="">${esc(t('status'))}</option>${['active', 'inactive', 'stale', 'ignored'].map(s => `<option value="${s}" ${filters.status === s ? 'selected' : ''}>${esc(t(s))}</option>`).join('')}</select></div></div><div class="alias-batch-toolbar"><p class="alias-batch-instruction">${esc(t('aliasBatchSelectHint'))}</p><div class="alias-batch-selection"><span class="muted">${esc(t('aliasBatchSelected'))}: ${selectedCount} / 25</span><button class="button button-secondary alias-batch-selection-action" data-action="selectFilteredAliasFindings" title="${esc(t('aliasBatchSelectAll'))}" aria-label="${esc(t('aliasBatchSelectAll'))}" ${!currentStatus.report || currentStatus.running ? 'disabled' : ''}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3h14v14M3 7h14v14H3z"></path><path d="m6 14 3 3 5-6"></path></svg></button><button class="button button-quiet alias-batch-selection-action" data-action="clearAliasDeletionSelection" title="${esc(t('aliasBatchClear'))}" aria-label="${esc(t('aliasBatchClear'))}" ${!selectedCount ? 'disabled' : ''}><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"></rect><path d="m8 8 8 8m0-8-8 8"></path></svg></button></div>${selectedCount ? `<button class="button button-danger alias-batch-review" data-action="prepareAliasDeletion" ${currentStatus.running || aliasDeletionBusy ? 'disabled' : ''}>${esc(aliasDeletionBusy ? t('aliasBatchPreparing') : t('aliasBatchPrepare'))}</button>` : ''}</div>${aliasDeletionSelectionNotice ? `<div class="alert" role="status">${esc(aliasDeletionSelectionNotice)}</div>` : ''}<div class="table-list">${renderFindingList(items)}</div><div class="card-heading" style="margin-top:14px"><span class="muted">${offset >= total ? esc(t('allLoaded')) : `${items.length} / ${total}`}</span>${offset < total ? `<button class="button button-secondary" id="findingsLoadMore" data-action="more">${esc(t('loadingMore'))}</button>` : ''}</div></section>`;
}
function renderFindingList(list: Finding[]): string {
    if (!list.length) {
        const hasNoReportFindings =
            activeView === 'findings' &&
            currentStatus.report?.count === 0 &&
            !filters.query &&
            !filters.sourceId &&
            !filters.instanceId &&
            !filters.outcomes.length &&
            !filters.status;
        return `<div class="empty">${esc(hasNoReportFindings ? t('noFindings') : t('empty'))}</div>`;
    }
    return list
        .map(f => {
            const name = findingId(f) || findingLabel(f);
            const source = findingSource(f);
            const instance = f.kind === 'enum-member' ? '' : f.instanceId.replace(/^system\.adapter\./u, '');
            const severity = !f.stale && (f.outcome === 'missing' || f.outcome === 'invalid') ? 'bad' : 'warn';
            const unconfiguredAlias = f.kind === 'alias-target-unconfigured';
            const outcome = `${findingLabel(f)}${f.stale ? ` · ${t('stale')}` : ''}${f.ignored ? ` · ${t('ignored')}` : ''}`;
            const selectable = activeView === 'findings' && aliasBatchDeletable(f);
            const checked = aliasDeletionSelection.has(f.key);
            const checkbox = selectable
                ? `<label class="alias-batch-checkbox" aria-label="${esc(t('aliasBatchSelectOne'))}: ${esc(name)}"><input id="alias-batch-finding-${esc(f.key)}" type="checkbox" data-action="toggleAliasDeletionFinding" data-finding-key="${esc(f.key)}" ${checked ? 'checked' : ''} ${!checked && aliasDeletionSelection.size >= 25 ? 'disabled' : ''}><span class="sr-only">${esc(t('aliasBatchSelectOne'))}</span></label>`
                : activeView === 'findings'
                  ? '<span class="alias-batch-checkbox-placeholder" aria-hidden="true"></span>'
                  : '';
            const row = `<button class="finding-row${f.stale ? ' finding-row-stale' : ''}${unconfiguredAlias ? ' finding-row-alias-unconfigured' : ''}" data-finding="${esc(f.key)}" aria-label="${esc(t('openFinding'))}: ${esc(name)} · ${esc(source)}${instance ? ` · ${esc(instance)}` : ''}${name !== outcome ? ` · ${esc(outcome)}` : ''}">
            <span class="finding-content"><span class="finding-id">${esc(name)}</span><span class="finding-location">${esc(where(f))}</span></span>
            <span class="finding-source"><span class="finding-source-label">${esc(t('sourceName'))}</span><strong>${esc(source)}</strong>${instance && instance !== source ? `<span class="finding-instance">${esc(instance)}</span>` : ''}</span>
            <span class="badge finding-outcome ${severity}${unconfiguredAlias ? ' alias-without-target' : ''}">${esc(outcome)}</span>
        </button>`;
            return activeView === 'findings' ? `<div class="finding-select-row">${checkbox}${row}</div>` : row;
        })
        .join('');
}
function renderHistoryActionBar(): string {
    return `<section class="page-action-bar" aria-labelledby="historyTitle"><div><h2 id="historyTitle">${esc(t('history'))}</h2><p class="muted">${esc(t('historyIntro'))}</p></div></section>`;
}
function renderHistory(): string {
    const rows = historyRows.map(report => {
        const delta =
            report.newCount === undefined || report.resolvedCount === undefined
                ? esc(t('incomparable'))
                : `${report.newCount} ${esc(t('new'))} · ${report.resolvedCount} ${esc(t('resolved'))}`;
        const seconds = ((report.finishedAt - report.startedAt) / 1000).toFixed(1);
        const sources = report.sources
            .map(source => {
                const reasons = !validHistoryReasons(source.historyReasons)
                    ? source.coverage === 'partial' || source.coverage === 'error' || source.coverage === 'skipped'
                        ? esc(t('historyOldReasons'))
                        : ''
                    : source.historyReasons.length
                      ? source.historyReasons.map(reason => esc(t(`historyReason${reason}`))).join('; ')
                      : source.coverage === 'partial' || source.coverage === 'error' || source.coverage === 'skipped'
                        ? esc(t('historyNoReasons'))
                        : '';
                return `<li>${esc(source.sourceId)} · ${esc(source.instanceId)} · ${esc(t(coverageKey(source.coverage)))}${reasons ? ` — ${reasons}` : ''}</li>`;
            })
            .join('');
        return `<div class="history-row"><div><strong>${esc(date(report.finishedAt))}</strong><div class="muted">${report.count} ${esc(t('found'))} · ${delta} · ${esc(seconds)}${esc(t('durationSeconds'))}</div><details><summary>${esc(t('historySources'))}</summary><ul>${sources}</ul></details></div><div>${coverageBadge(report.coverage)}</div></div>`;
    });
    const options = (selectedId: string): string =>
        historyRows
            .map(
                report =>
                    `<option value="${esc(report.id)}" ${selectedId === report.id ? 'selected' : ''}>${esc(date(report.finishedAt))} · ${report.count}</option>`,
            )
            .join('');
    const changes =
        historyComparison?.changes
            .slice(0, 200)
            .map(change => {
                const label =
                    change.status === 'new'
                        ? t('new')
                        : change.status === 'resolved'
                          ? t('resolved')
                          : change.status === 'unchanged'
                            ? t('historyUnchanged')
                            : t('historyNotVerifiable');
                const target = change.targetId
                    ? `<button class="button button-quiet" data-action="historyChangeTarget" data-target-id="${esc(change.targetId)}">${esc(change.targetId)}</button>`
                    : `<span class="code">${esc(change.key)}</span>`;
                return `<div class="history-change"><span class="badge ${change.status === 'new' ? 'bad' : change.status === 'resolved' ? 'good' : 'warn'}">${esc(label)}</span>${target}<span class="muted">${esc(change.sourceId ?? '')}</span></div>`;
            })
            .join('') ?? '';
    const comparison = historyComparison
        ? `<div class="history-comparison-result"><div class="stats"><div class="stat"><strong>${historyComparison.counts.new}</strong><span>${esc(t('new'))}</span></div><div class="stat"><strong>${historyComparison.counts.resolved}</strong><span>${esc(t('resolved'))}</span></div><div class="stat"><strong>${historyComparison.counts.unchanged}</strong><span>${esc(t('historyUnchanged'))}</span></div><div class="stat"><strong>${historyComparison.counts['not-verifiable']}</strong><span>${esc(t('historyNotVerifiable'))}</span></div></div>${!historyComparison.coverageComparable || !historyComparison.historyDataAvailable || historyComparison.truncated ? `<div class="alert" role="status">${esc(t('historyNotVerifiable'))}</div>` : ''}<div class="history-change-list">${changes || `<div class="empty">${esc(t('historyEmpty'))}</div>`}</div>${historyComparison.changes.length > 200 ? `<p class="muted">${esc(t('partialCoverage'))} · ${historyComparison.changes.length - 200}</p>` : ''}</div>`
        : '';
    return `<section class="card">${rows.length ? rows.join('') : `<div class="empty">${esc(t('historyEmpty'))}</div>`}<section class="history-compare"><div class="card-heading"><h3>${esc(t('historyCompare'))}</h3></div><div class="history-compare-controls"><label><span>${esc(t('historyCompareFrom'))}</span><select class="control" id="historyCompareFrom">${options(historyCompareFrom)}</select></label><label><span>${esc(t('historyCompareTo'))}</span><select class="control" id="historyCompareTo">${options(historyCompareTo)}</select></label><button class="button button-secondary" data-action="compareScans" ${historyRows.length < 2 || historyCompareLoading ? 'disabled' : ''}>${esc(historyCompareLoading ? t('loading') : t('historyCompareRun'))}</button></div>${historyCompareError ? `<div class="alert error" role="alert">${esc(historyCompareError)}</div>` : ''}${historyComparison ? `<p class="muted">${esc(date(historyComparison.fromFinishedAt))} → ${esc(date(historyComparison.toFinishedAt))}</p>${comparison}` : ''}</section></section>`;
}
function sourceLineAvailable(f: Finding): boolean {
    return !!javascriptSourceLineLocation(f);
}
function renderSourceLine(f: Finding): string {
    if (!sourceLineAvailable(f)) {
        return '';
    }
    const result = sourceLineResult?.key === f.key ? sourceLineResult : undefined;
    const loading = sourceLineLoadingKey === f.key;
    return `<section class="source-line-panel" aria-labelledby="sourceLineHeading">
        <h3 id="sourceLineHeading">${esc(t('sourceLineTitle'))}</h3>
        ${result?.failed ? `<p class="source-line-error" role="alert">${esc(t('sourceLineUnavailable'))}</p>` : ''}
        ${loading ? `<p role="status">${esc(t('sourceLineLoading'))}</p>` : ''}
        ${result?.data ? `<p class="source-line-number">${esc(t('sourceLineNumber'))} ${result.data.line}</p><pre class="source-line-code"><code>${esc(result.data.text)}</code></pre>${result.data.truncated ? `<p class="muted">${esc(t('sourceLineTruncated'))}</p>` : ''}${f.location.label === 'generated Blockly code' ? `<p class="muted">${esc(t('sourceLineBlockly'))}</p>` : ''}` : ''}
        <button class="button button-secondary" id="sourceLineButton" data-action="sourceLine" ${loading ? 'disabled' : ''}>${esc(loading ? t('sourceLineLoading') : result?.data ? t('sourceLineReload') : t('sourceLine'))}</button>
    </section>`;
}
async function loadSourceLine(finding: Finding): Promise<void> {
    if (!sourceLineAvailable(finding)) {
        return;
    }
    const instance = selected;
    const reportId = currentStatus.report?.id;
    const revision = ++sourceLineRevision;
    sourceLineLoadingKey = finding.key;
    sourceLineResult = undefined;
    render();
    if (!reportId) {
        sourceLineLoadingKey = '';
        sourceLineResult = { key: finding.key, failed: true };
        render();
        return;
    }
    try {
        const data = await send<SourceLineResponse>('javascriptSourceLine', { key: finding.key, reportId });
        if (revision === sourceLineRevision && instance === selected && modalFinding?.key === finding.key) {
            sourceLineResult = { key: finding.key, data };
        }
    } catch {
        if (revision === sourceLineRevision && instance === selected && modalFinding?.key === finding.key) {
            sourceLineResult = { key: finding.key, failed: true };
        }
    } finally {
        if (revision === sourceLineRevision) {
            sourceLineLoadingKey = '';
            if (modalFinding?.key === finding.key) {
                render();
            }
        }
    }
}
async function vis2EditorUrlForFinding(finding: Finding): Promise<string | undefined> {
    if (!connection) {
        return undefined;
    }

    const [vis2Instances, webInstances, currentInstance] = await Promise.all([
        connection.getAdapterInstances('vis-2', true),
        connection.getAdapterInstances('web', true),
        connection.getCurrentInstance(),
    ]);
    const vis2Instance = vis2Instances.find(instance => instance._id === `system.adapter.${finding.instanceId}`);
    if (!vis2Instance) {
        return undefined;
    }
    const vis2Host = vis2Instance.common.host;
    const defaultLink = vis2Instance.common.localLinks?._default;
    const linkTemplate = typeof defaultLink === 'string' ? defaultLink : defaultLink?.link;
    if (!vis2Host || !linkTemplate) {
        return undefined;
    }

    const matchingWebInstances = webInstances.filter(
        instance => instance.common.enabled && instance.common.host === vis2Host,
    );
    if (matchingWebInstances.length !== 1) {
        return undefined;
    }

    const adminInstances = currentInstance.startsWith('admin.')
        ? await connection.getAdapterInstances('admin', true)
        : [];
    const currentAdmin = adminInstances.find(instance => instance._id === `system.adapter.${currentInstance}`);
    const adminHost = currentAdmin?.common.host;
    const webInstance = matchingWebInstances[0];
    const configuredAddress = webInstance.native.bind || webInstance.native.ip;
    const needsHostAddress =
        typeof configuredAddress !== 'string' ||
        !configuredAddress ||
        configuredAddress === '0.0.0.0' ||
        configuredAddress === '::' ||
        configuredAddress === '*';
    const hostAddresses =
        needsHostAddress && webInstance.common.host !== adminHost
            ? await connection.getIpAddresses(webInstance.common.host)
            : [];

    return resolveVis2EditorUrl(
        linkTemplate,
        webInstances,
        vis2Host,
        adminHost,
        window.parent.location.hostname,
        hostAddresses,
    );
}

async function auraFrontendUrlForFinding(finding: Finding): Promise<string | undefined> {
    const adminConnection = connection;
    if (!adminConnection) {
        return undefined;
    }

    const [auraInstances, webInstances, currentInstance] = await Promise.all([
        adminConnection.getAdapterInstances('aura', true),
        adminConnection.getAdapterInstances('web', true),
        adminConnection.getCurrentInstance(),
    ]);
    const adminInstances = currentInstance.startsWith('admin.')
        ? await adminConnection.getAdapterInstances('admin', true)
        : [];
    const currentAdmin = adminInstances.find(instance => instance._id === `system.adapter.${currentInstance}`);

    return resolveAuraFrontendUrl(
        finding.instanceId,
        auraInstances,
        webInstances,
        currentAdmin?.common.host,
        window.parent.location.hostname,
        host => adminConnection.getIpAddresses(host),
    );
}

function renderModal(f: Finding): string {
    const loc = f.location;
    const guidance = findingGuidance(f);
    const aliasRepairError =
        !!aliasRepairStatus && !['aliasRepairLoading', 'aliasRepairSaving'].includes(aliasRepairStatus);
    const enumMemberError = !!enumMemberStatus && enumMemberStatus !== 'enumMemberRemoving';
    const canRemoveEnumMember =
        findingActionKey(f) === 'removeEnumMember' && enumMemberRemovable(f) && !!enumMemberDetails(f);
    const location = findingDetailLocation(f);
    const secondary = findingSecondaryField(f);
    const secondaryValue =
        secondary.label === 'aliasTarget'
            ? [secondary.value, loc.path && JSON.stringify(loc.path)].filter(Boolean).join(' · ')
            : secondary.label === 'enumMember'
              ? (secondary.value ?? location)
              : location;
    const destination = findingDetailAdminDestination(f);
    const adminDestinationAction = destination
        ? destination.label === 'openVis2Editor' || destination.label === 'openAuraFrontend'
            ? `<button class="button button-secondary" data-action="adminDestination">${esc(t(destination.label))}</button>`
            : destination.hash
              ? opensAdminDestinationInNewTab(destination)
                  ? `<a class="button button-secondary" href="${esc(new URL(destination.hash, window.parent.location.href).href)}" target="_blank" rel="noopener">${esc(t(destination.label))}</a>`
                  : `<button class="button button-secondary" data-action="adminDestination">${esc(t(destination.label))}</button>`
              : ''
        : '';
    const canRemoveAliasObject = !!aliasDeletionId(f);
    const primaryActions = `${adminDestinationAction}${aliasRepairable(f) ? `<button class="button button-secondary" id="repairAliasTarget" data-action="repairAlias" ${currentStatus.running || aliasRepairStatus === 'aliasRepairLoading' || aliasRepairStatus === 'aliasRepairSaving' ? 'disabled' : ''}>${esc(t('repairAlias'))}</button>` : ''}`;
    const otherActions = findingId(f)
        ? `<button class="button button-secondary" id="copyFindingId" data-action="copy">${esc(t('copy'))}</button>`
        : '';
    const ignoreActions = `<button class="button button-quiet" data-action="ignore" data-key="${esc(f.key)}" ${currentStatus.running ? 'disabled' : ''}>${esc(f.ignored ? t('unignore') : t('ignore'))}</button>`;
    const destructiveActions = `${canRemoveEnumMember ? `<button class="button button-danger" id="removeEnumMember" data-action="removeEnumMember" ${currentStatus.running || enumMemberStatus === 'enumMemberRemoving' ? 'disabled' : ''}>${esc(t(enumMemberStatus === 'enumMemberRemoving' ? 'enumMemberRemoving' : 'removeEnumMember'))}</button>` : ''}${canRemoveAliasObject ? `<button class="button button-danger" id="removeAliasObject" data-action="removeAlias" ${currentStatus.running ? 'disabled' : ''}>${esc(t('removeAliasObject'))}</button>` : ''}`;
    const actionGroup = (key: string, actions: string, className = ''): string =>
        actions
            ? `<div class="finding-action-group ${className}" role="group" aria-label="${esc(t(key))}">${actions}</div>`
            : '';
    const actionGroups = `<div class="finding-action-groups">${actionGroup('findingPrimaryActions', primaryActions)}${actionGroup('findingOtherActions', otherActions)}${actionGroup('findingIgnoreActions', ignoreActions)}${actionGroup('findingDestructiveActions', destructiveActions, 'finding-action-group-destructive')}</div>`;
    return `<div class="modal-backdrop" data-action="backdrop">
        <section class="dialog finding-dialog" role="dialog" aria-modal="true" aria-labelledby="detailTitle">
            <div class="dialog-header finding-dialog-header">
                <h2 id="detailTitle">${esc(t('details'))}</h2>
                <div class="badge finding-dialog-status ${f.outcome === 'missing' ? 'bad' : 'warn'}">${esc(findingLabel(f))}</div>
                <button class="close" data-action="close" aria-label="${esc(t('close'))}">×</button>
            </div>
            <details class="finding-guidance-disclosure">
                <summary>${esc(t('guidanceToggle'))}</summary>
                <section class="finding-guidance" aria-labelledby="meaningTitle">
                    <div><h3 id="meaningTitle">${esc(t('meaningTitle'))}</h3><p>${esc(guidance.meaning)}</p></div>
                    <div><h3 id="actionTitle">${esc(t('actionTitle'))}</h3><p>${esc(guidance.action)}</p></div>
                </section>
            </details>
            <dl class="detail-grid">
                <dt>ID</dt><dd class="code">${esc(findingId(f) || '—')}</dd>
                <dt>${esc(t('sourceName'))}</dt><dd>${esc(findingSource(f))}${f.kind !== 'enum-member' && f.instanceId ? ` (${esc(f.instanceId)})` : ''}</dd>
                <dt>${esc(t(secondary.label))}</dt><dd>${esc(secondaryValue)}</dd>
                <dt>${esc(t('expected'))}</dt><dd>${esc(f.expected.join(', ') || '—')}</dd>
                ${f.actualType ? `<dt>${esc(t('actualType'))}</dt><dd>${esc(f.actualType)}</dd>` : ''}
                <dt>${esc(t('usage'))}</dt><dd>${esc(f.usage)}</dd>
                <dt>${esc(t('kind'))}</dt><dd>${esc(findingKind(f))}</dd>
            </dl>
            ${renderSourceLine(f)}
            ${actionGroups}
            ${vis2EditorError && destination?.label === 'openVis2Editor' ? `<p class="copy-status failure" role="alert">${esc(t('vis2EditorUnavailable'))}</p>` : ''}
            ${auraFrontendError && destination?.label === 'openAuraFrontend' ? `<p class="copy-status failure" role="alert">${esc(t('auraFrontendUnavailable'))}</p>` : ''}
            ${aliasRepairStatus ? `<p class="copy-status ${aliasRepairError ? 'failure' : ''}" role="${aliasRepairError ? 'alert' : 'status'}">${esc(t(aliasRepairStatus))}</p>` : ''}
            ${enumMemberStatus ? `<p class="copy-status ${enumMemberError ? 'failure' : ''}" role="${enumMemberError ? 'alert' : 'status'}">${esc(t(enumMemberStatus))}</p>` : ''}
            ${aliasObjectStatus ? `<p class="copy-status failure" role="alert">${esc(t(aliasObjectStatus))}</p>` : ''}
            ${copyStatus ? `<p class="copy-status ${copyStatus}" role="${copyStatus === 'failure' ? 'alert' : 'status'}">${esc(t(copyStatus === 'success' ? 'copied' : 'copyFailed'))}</p>` : ''}
        </section>
    </div>`;
}
function updateScopeControls(instance?: string): void {
    const settings = scanSettings;
    if (!settings) {
        return;
    }
    app.querySelectorAll<HTMLInputElement>('[data-scope-instance], [data-scope-script]').forEach(input => {
        const inputInstance = input.dataset.scopeInstance ?? input.dataset.instance;
        if (!inputInstance || (instance && inputInstance !== instance)) {
            return;
        }
        const paths = settings.scope.excludedScripts[inputInstance] ?? [];
        const included = settings.scope.includedScripts[inputInstance] ?? [];
        const instanceExcluded = settings.scope.excludedInstances.includes(inputInstance);
        if (input.dataset.scopeInstance === inputInstance) {
            input.checked = !instanceExcluded;
            input.indeterminate = hasMixedBranchState(paths, included, 'script.js', instanceExcluded);
        } else if (input.dataset.scopeScript) {
            const path = input.dataset.scopeScript;
            input.checked = !branchExcluded(paths, included, path, instanceExcluded);
            input.indeterminate = hasMixedBranchState(paths, included, path, instanceExcluded);
        }
    });
}
function bind(): void {
    const instanceSelect = app.querySelector<HTMLSelectElement>('#instanceSelect');
    if (instanceSelect) {
        instanceSelect.addEventListener('change', () => selectInstance(instanceSelect.value));
    }
    app.querySelectorAll<HTMLButtonElement>('[data-scope-branch]').forEach(button => {
        button.addEventListener('click', () => {
            if (!scanSettings || !button.dataset.instance) {
                return;
            }
            const instance = button.dataset.instance;
            const path = button.dataset.path;
            if (path) {
                scanSettings.scope.excludedScripts[instance] = setBranchExcluded(
                    scanSettings.scope.excludedScripts[instance] ?? [],
                    path,
                    true,
                );
                scanSettings.scope.includedScripts[instance] = setBranchExcluded(
                    scanSettings.scope.includedScripts[instance] ?? [],
                    path,
                    false,
                );
            } else {
                scanSettings.scope.excludedInstances = [
                    ...new Set([...scanSettings.scope.excludedInstances, instance]),
                ];
                scanSettings.scope.includedScripts[instance] = [];
            }
            updateScopeControls(instance);
        });
    });
    app.querySelectorAll<HTMLInputElement>('[data-scope-instance], [data-scope-script]').forEach(input => {
        input.addEventListener('change', () => {
            if (!scanSettings) {
                return;
            }
            const instance = input.dataset.scopeInstance ?? input.dataset.instance!;
            const path = input.dataset.scopeScript;
            if (path) {
                const next = setBranchState(
                    scanSettings.scope.excludedScripts[instance] ?? [],
                    scanSettings.scope.includedScripts[instance] ?? [],
                    path,
                    !input.checked,
                    scanSettings.scope.excludedInstances.includes(instance),
                );
                scanSettings.scope.excludedScripts[instance] = next.excluded;
                scanSettings.scope.includedScripts[instance] = next.included;
            } else {
                if (input.checked) {
                    scanSettings.scope.excludedInstances = scanSettings.scope.excludedInstances.filter(
                        id => id !== instance,
                    );
                    scanSettings.scope.excludedScripts[instance] = [];
                    scanSettings.scope.includedScripts[instance] = [];
                } else {
                    scanSettings.scope.excludedInstances = [
                        ...new Set([...scanSettings.scope.excludedInstances, instance]),
                    ];
                    scanSettings.scope.includedScripts[instance] = [];
                }
            }
            updateScopeControls(instance);
        });
    });
    app.querySelectorAll<HTMLElement>('[data-view]').forEach(el =>
        el.addEventListener('click', () => {
            activeView = el.dataset.view!;
            render();
            if (activeView === 'findings') {
                void loadFindings(true);
            }
            if (activeView === 'scanSettings') {
                void loadScanSettings();
            }
            if (activeView === 'history') {
                void loadHistory();
            }
            if (activeView === 'referenceSearch') {
                scheduleReferenceSuggestions();
            }
        }),
    );
    app.querySelectorAll<HTMLElement>('[data-action]').forEach(el =>
        el.addEventListener('click', event => {
            void action(el.dataset.action!, el, event as MouseEvent).catch(() => showError(undefined));
        }),
    );
    app.querySelector<HTMLInputElement>('#aliasBatchRiskAcknowledged')?.addEventListener('change', event => {
        aliasDeletionRiskAcknowledged = (event.target as HTMLInputElement).checked;
        const button = app.querySelector<HTMLButtonElement>('[data-action="confirmAliasDeletion"]');
        if (button && aliasDeletionDialog?.phase === 'confirm') {
            button.disabled = aliasDeletionBusy || !aliasDeletionRiskAcknowledged;
        }
    });
    const graphViewport = app.querySelector<HTMLElement>('.dependency-graph-scroll');
    graphViewport?.addEventListener('pointerdown', event => {
        if (event.button !== 0 || (event.target instanceof Element && event.target.closest('[data-reference-node]'))) {
            return;
        }
        referenceGraphPan = {
            pointerId: event.pointerId,
            startX: event.clientX,
            startY: event.clientY,
            scrollLeft: graphViewport.scrollLeft,
            scrollTop: graphViewport.scrollTop,
        };
        graphViewport.setPointerCapture(event.pointerId);
        graphViewport.classList.add('panning');
        event.preventDefault();
    });
    graphViewport?.addEventListener('pointermove', event => {
        const pan = referenceGraphPan;
        if (!pan || pan.pointerId !== event.pointerId) {
            return;
        }
        graphViewport.scrollLeft = pan.scrollLeft - (event.clientX - pan.startX);
        graphViewport.scrollTop = pan.scrollTop - (event.clientY - pan.startY);
    });
    const stopGraphPan = (event: PointerEvent): void => {
        if (referenceGraphPan?.pointerId !== event.pointerId) {
            return;
        }
        if (graphViewport?.hasPointerCapture(event.pointerId)) {
            graphViewport.releasePointerCapture(event.pointerId);
        }
        graphViewport?.classList.remove('panning');
        referenceGraphPan = undefined;
    };
    graphViewport?.addEventListener('pointerup', stopGraphPan);
    graphViewport?.addEventListener('pointercancel', stopGraphPan);
    app.querySelectorAll<SVGGElement>('[data-reference-node]').forEach(node => {
        node.addEventListener('pointerdown', event => {
            if (event.button !== 0 || !node.ownerSVGElement) {
                return;
            }
            const svg = node.ownerSVGElement;
            const matrix = svg.getScreenCTM();
            if (!matrix) {
                return;
            }
            const point = svg.createSVGPoint();
            point.x = event.clientX;
            point.y = event.clientY;
            const local = point.matrixTransform(matrix.inverse());
            const x = Number(node.dataset.x);
            const y = Number(node.dataset.y);
            referenceNodeDrag = {
                nodeId: node.dataset.referenceNode!,
                element: node,
                pointerId: event.pointerId,
                offsetX: local.x - x,
                offsetY: local.y - y,
                moved: false,
            };
            node.setPointerCapture(event.pointerId);
        });
        node.addEventListener('pointermove', event => {
            const drag = referenceNodeDrag;
            const svg = node.ownerSVGElement;
            const matrix = svg?.getScreenCTM();
            if (!drag || drag.element !== node || drag.pointerId !== event.pointerId || !svg || !matrix) {
                return;
            }
            const point = svg.createSVGPoint();
            point.x = event.clientX;
            point.y = event.clientY;
            const local = point.matrixTransform(matrix.inverse());
            const side = Number(node.dataset.side);
            const x = clampReferenceNodeX(local.x - drag.offsetX, side);
            const y = Math.max(
                0,
                Math.min(svg.viewBox.baseVal.height - REFERENCE_GRAPH_NODE_HEIGHT, local.y - drag.offsetY),
            );
            drag.moved ||= Math.abs(x - Number(node.dataset.x)) > 1 || Math.abs(y - Number(node.dataset.y)) > 1;
            node.dataset.x = `${x}`;
            node.dataset.y = `${y}`;
            node.setAttribute('transform', `translate(${x} ${y})`);
            referenceNodePositions.set(drag.nodeId, { x, y });
            moveReferenceEdges(drag.nodeId, x, y, side);
        });
        node.addEventListener('pointerup', event => {
            const drag = referenceNodeDrag;
            if (!drag || drag.element !== node || drag.pointerId !== event.pointerId) {
                return;
            }
            if (node.hasPointerCapture(event.pointerId)) {
                node.releasePointerCapture(event.pointerId);
            }
            referenceNodeDrag = undefined;
            if (drag.moved) {
                focusReferenceNode(drag.nodeId);
            }
        });
        node.addEventListener('pointercancel', () => {
            if (referenceNodeDrag?.element === node) {
                referenceNodeDrag = undefined;
            }
        });
        node.addEventListener('mouseenter', () => highlightReferenceNode(node.dataset.referenceNode));
        node.addEventListener('mouseleave', () =>
            highlightReferenceNode(document.activeElement === node ? node.dataset.referenceNode : ''),
        );
        node.addEventListener('focus', () => highlightReferenceNode(node.dataset.referenceNode));
        node.addEventListener('blur', () => highlightReferenceNode());
        node.addEventListener('click', () => focusReferenceNode(node.dataset.referenceNode!));
        node.addEventListener('keydown', event => {
            if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                focusReferenceNode(node.dataset.referenceNode!);
            }
        });
    });
    app.querySelectorAll<HTMLElement>('[data-finding]').forEach(el =>
        el.addEventListener('click', () => {
            modalOpenerKey = el.dataset.finding ?? '';
            modalFinding = items.find(f => f.key === el.dataset.finding);
            vis2EditorError = false;
            auraFrontendError = false;
            sourceLineRevision++;
            sourceLineLoadingKey = '';
            sourceLineResult = undefined;
            copyStatus = '';
            aliasRepairStatus = '';
            enumMemberStatus = '';
            enumMemberNotice = '';
            aliasObjectStatus = '';
            render();
            if (modalFinding) {
                void loadSourceLine(modalFinding);
            }
            app.querySelector<HTMLButtonElement>('.close')?.focus();
        }),
    );
    app.querySelector<HTMLInputElement>('#query')?.addEventListener('input', e => {
        filters.query = (e.target as HTMLInputElement).value;
        debounceFindings();
    });
    for (const [id, key] of [
        ['filterSource', 'sourceId'],
        ['filterInstance', 'instanceId'],
        ['filterStatus', 'status'],
    ] as const) {
        app.querySelector<HTMLSelectElement>(`#${id}`)?.addEventListener('change', e => {
            filters[key] = (e.target as HTMLSelectElement).value;
            clearAliasDeletionSelection();
            void loadFindings(true);
        });
    }
    app.querySelectorAll<HTMLInputElement>('[data-outcome-filter]').forEach(checkbox =>
        checkbox.addEventListener('change', () => {
            const outcome = checkbox.value as Outcome;
            if (!OUTCOMES.includes(outcome)) {
                return;
            }
            const selectedOutcomes = new Set(filters.outcomes);
            if (checkbox.checked) {
                selectedOutcomes.add(outcome);
            } else {
                selectedOutcomes.delete(outcome);
            }
            filters.outcomes = OUTCOMES.filter(value => selectedOutcomes.has(value));
            clearAliasDeletionSelection();
            void loadFindings(true);
        }),
    );
    app.querySelector<HTMLInputElement>('#targetUsageQuery')?.addEventListener('input', e => {
        targetUsageQuery = (e.target as HTMLInputElement).value;
        scheduleTargetUsagePage();
    });
    app.querySelector<HTMLSelectElement>('#targetUsageStatus')?.addEventListener('change', e => {
        const value = (e.target as HTMLSelectElement).value;
        if (value !== 'review' && value !== 'used' && value !== 'not-referenced' && value !== 'unknown') {
            return;
        }
        targetUsageStatus = value;
        void loadTargetUsagePage(0);
    });
    app.querySelector<HTMLInputElement>('#referenceTarget')?.addEventListener('input', event => {
        referenceTargetQuery = (event.target as HTMLInputElement).value;
        referencePickerError = '';
        referenceSearchRevision++;
        referenceSearchResult = undefined;
        referenceSearchError = '';
        referenceSelectedNode = '';
        referenceSelectedHit = '';
        referenceBackStack.length = 0;
        referenceForwardStack.length = 0;
        scheduleReferenceSuggestions();
        render();
    });
    app.querySelector<HTMLInputElement>('#referenceTarget')?.addEventListener('keydown', event => {
        if (event.key === 'Enter' && !referenceSearchLoading) {
            void loadReferenceSearch();
        }
    });
    app.querySelector<HTMLSelectElement>('#referenceObjectType')?.addEventListener('change', event => {
        referenceObjectType = (event.target as HTMLSelectElement).value;
        scheduleReferenceSuggestions();
    });
    app.querySelector<HTMLSelectElement>('#referenceSourceFilter')?.addEventListener('change', event => {
        referenceSourceFilter = (event.target as HTMLSelectElement).value;
        referenceSearchResult = undefined;
        referenceSearchError = '';
        render();
    });
    app.querySelector<HTMLSelectElement>('#referenceUsageFilter')?.addEventListener('change', event => {
        referenceUsageFilter = (event.target as HTMLSelectElement).value;
        referenceSearchResult = undefined;
        referenceSearchError = '';
        render();
    });
    app.querySelector<HTMLInputElement>('#referenceResultQuery')?.addEventListener('input', event => {
        referenceResultQuery = (event.target as HTMLInputElement).value;
        scheduleReferencePage();
        render();
    });
    app.querySelector<HTMLSelectElement>('#referenceSort')?.addEventListener('change', event => {
        referenceSort = (event.target as HTMLSelectElement).value;
        scheduleReferencePage();
        render();
    });
    app.querySelector<HTMLSelectElement>('#historyCompareFrom')?.addEventListener('change', event => {
        historyCompareFrom = (event.target as HTMLSelectElement).value;
        historyComparison = undefined;
        historyCompareError = '';
        render();
    });
    app.querySelector<HTMLSelectElement>('#historyCompareTo')?.addEventListener('change', event => {
        historyCompareTo = (event.target as HTMLSelectElement).value;
        historyComparison = undefined;
        historyCompareError = '';
        render();
    });
}
document.addEventListener('click', event => {
    const insideFilter = event
        .composedPath()
        .some(target => target instanceof Element && target.matches('.outcome-filter'));
    if (outcomeMenuOpen && !insideFilter) {
        outcomeMenuOpen = false;
        render();
    }
});
document.addEventListener(
    'keydown',
    event => {
        if (event.key === 'Escape' && outcomeMenuOpen) {
            event.preventDefault();
            outcomeMenuOpen = false;
            render();
            app.querySelector<HTMLButtonElement>('#filterOutcomeToggle')?.focus();
        }
    },
    true,
);
async function copyText(value: string): Promise<boolean> {
    if (!value) {
        return false;
    }
    try {
        if (typeof navigator.clipboard?.writeText === 'function') {
            await navigator.clipboard.writeText(value);
            return true;
        }
    } catch {
        // Fall through to the legacy copy command used by some Admin iframe contexts.
    }

    const active = document.activeElement;
    const inputSelection =
        active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement
            ? { start: active.selectionStart, end: active.selectionEnd, direction: active.selectionDirection }
            : undefined;
    const selection = document.getSelection();
    const ranges = selection
        ? Array.from({ length: selection.rangeCount }, (_, index) => selection.getRangeAt(index).cloneRange())
        : [];
    const textarea = document.createElement('textarea');
    textarea.value = value;
    textarea.readOnly = true;
    textarea.tabIndex = -1;
    textarea.setAttribute('aria-hidden', 'true');
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    textarea.style.top = '0';
    textarea.style.opacity = '0';
    textarea.style.pointerEvents = 'none';
    let copied = false;
    try {
        document.body.append(textarea);
        textarea.focus({ preventScroll: true });
        textarea.select();
        copied = document.execCommand('copy') === true;
    } catch {
        copied = false;
    } finally {
        textarea.remove();
        if (active instanceof HTMLElement && active.isConnected) {
            try {
                active.focus({ preventScroll: true });
                if (inputSelection && (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement)) {
                    active.setSelectionRange(
                        inputSelection.start,
                        inputSelection.end,
                        inputSelection.direction ?? undefined,
                    );
                }
            } catch {
                // Some input types do not support focus or selection restoration.
            }
        }
        if (selection) {
            try {
                selection.removeAllRanges();
                ranges.forEach(range => selection.addRange(range));
            } catch {
                // The original selection may no longer be valid after a focus change.
            }
        }
    }
    return copied;
}
function isRecord(value: unknown): value is Record<string, unknown> {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}
function hasAliasConfiguration(value: unknown): boolean {
    return isRecord(value) && isRecord(value.common) && isRecord(value.common.alias);
}
function isSelectableAliasTarget(id: string, value: unknown): boolean {
    return !id.startsWith('alias.') && isRecord(value) && value.type === 'state' && !hasAliasConfiguration(value);
}
function isCurrentAliasFinding(finding: Finding, instance: string, reportId: string): boolean {
    return selected === instance && modalFinding?.key === finding.key && currentStatus.report?.id === reportId;
}
async function saveAliasTarget(finding: Finding, targetId: string, reportId: string, instance: string): Promise<void> {
    if (!isCurrentAliasFinding(finding, instance, reportId)) {
        return;
    }
    aliasRepairStatus = 'aliasRepairSaving';
    render();
    try {
        await send('setAliasTarget', { key: finding.key, reportId, targetId });
        if (!isCurrentAliasFinding(finding, instance, reportId)) {
            return;
        }
        aliasRepairNotice = t('aliasRepairSuccess');
        aliasRepairStatus = '';
        modalFinding = undefined;
        sourceLineRevision++;
        sourceLineLoadingKey = '';
        sourceLineResult = undefined;
        copyStatus = '';
        render();
        restoreFindingFocus();
        await refresh();
    } catch (error) {
        if (!isCurrentAliasFinding(finding, instance, reportId)) {
            return;
        }
        const message = error instanceof Error ? error.message : '';
        aliasRepairStatus = message.includes('changed')
            ? 'aliasRepairStale'
            : message === 'forbidden'
              ? 'aliasRepairForbidden'
              : message === 'offline'
                ? 'aliasRepairOffline'
                : message === 'Choose an existing non-alias state'
                  ? 'aliasRepairTargetInvalid'
                  : 'aliasRepairFailure';
        render();
    }
}
function isCurrentEnumMemberFinding(finding: Finding, instance: string, reportId: string): boolean {
    return selected === instance && modalFinding?.key === finding.key && currentStatus.report?.id === reportId;
}
async function removeEnumMemberWithConfirmation(finding: Finding): Promise<void> {
    const reportId = currentStatus.report?.id;
    const instance = selected;
    const member = enumMemberDetails(finding);
    if (!reportId || !member || !enumMemberRemovable(finding) || currentStatus.running) {
        enumMemberStatus = 'enumMemberStale';
        render();
        return;
    }
    const confirmation = `${t('confirmRemoveEnumMember')}\n\n${member.enumId}\ncommon.members[${member.index}] = ${finding.targetId}`;
    if (!window.confirm(confirmation)) {
        return;
    }
    if (!isCurrentEnumMemberFinding(finding, instance, reportId)) {
        enumMemberStatus = 'enumMemberStale';
        render();
        return;
    }
    enumMemberStatus = 'enumMemberRemoving';
    render();
    try {
        await send('removeEnumMember', { key: finding.key, reportId, targetId: finding.targetId });
        if (!isCurrentEnumMemberFinding(finding, instance, reportId)) {
            return;
        }
        enumMemberNotice = t('enumMemberSuccess');
        enumMemberStatus = '';
        modalFinding = undefined;
        sourceLineRevision++;
        sourceLineLoadingKey = '';
        sourceLineResult = undefined;
        copyStatus = '';
        render();
        restoreFindingFocus();
        await refresh();
    } catch (error) {
        if (!isCurrentEnumMemberFinding(finding, instance, reportId)) {
            return;
        }
        const message = error instanceof Error ? error.message : '';
        enumMemberStatus =
            message.includes('changed') || message.includes('report')
                ? 'enumMemberStale'
                : message === 'forbidden'
                  ? 'aliasRepairForbidden'
                  : message === 'offline'
                    ? 'aliasRepairOffline'
                    : 'enumMemberFailure';
        render();
    }
}
function isCurrentAliasObjectFinding(finding: Finding, instance: string, reportId: string): boolean {
    return selected === instance && modalFinding?.key === finding.key && currentStatus.report?.id === reportId;
}
async function removeAliasObjectWithConfirmation(finding: Finding): Promise<void> {
    const reportId = currentStatus.report?.id;
    const instance = selected;
    if (
        !reportId ||
        !aliasDeletionId(finding) ||
        !aliasBatchDeletable(finding) ||
        currentStatus.running ||
        !isCurrentAliasObjectFinding(finding, instance, reportId)
    ) {
        aliasObjectStatus = 'aliasObjectStale';
        render();
        return;
    }
    clearAliasDeletionSelection();
    aliasDeletionSelection.add(finding.key);
    aliasDeletionSelectionReportId = reportId;
    aliasDeletionSelectionNotice = '';
    aliasObjectStatus = '';
    modalFinding = undefined;
    sourceLineRevision++;
    sourceLineLoadingKey = '';
    sourceLineResult = undefined;
    copyStatus = '';
    await prepareAliasDeletionBatch();
}
async function openAliasPicker(finding: Finding): Promise<void> {
    const reportId = currentStatus.report?.id;
    const instance = selected;
    const adminConnection = connection;
    if (!reportId || !aliasRepairable(finding)) {
        aliasRepairStatus = 'aliasRepairStale';
        render();
        return;
    }
    if (!adminConnection) {
        aliasRepairStatus = 'aliasRepairOffline';
        render();
        return;
    }
    aliasRepairStatus = 'aliasRepairLoading';
    render();
    try {
        let currentId = '';
        if (finding.targetId) {
            try {
                const currentObject = await adminConnection.getObject(finding.targetId);
                if (isSelectableAliasTarget(finding.targetId, currentObject)) {
                    currentId = finding.targetId;
                }
            } catch {
                // Missing or inaccessible targets should not be preselected.
            }
        }
        if (!isCurrentAliasFinding(finding, instance, reportId)) {
            return;
        }
        openAliasTargetPicker({
            connection: adminConnection,
            currentId,
            lang,
            title: t('aliasPickerTitle'),
            isSelectable: (selection, objects) => {
                const ids = Array.isArray(selection) ? selection : [selection];
                return Promise.resolve(ids.length === 1 && ids.every(id => isSelectableAliasTarget(id, objects[id])));
            },
            onSelect: targetId => void saveAliasTarget(finding, targetId, reportId, instance),
        });
        aliasRepairStatus = '';
        render();
    } catch {
        if (isCurrentAliasFinding(finding, instance, reportId)) {
            aliasRepairStatus = 'aliasPickerFailure';
            render();
        }
    }
}
let searchTimer: number | undefined;
async function loadTargetUsagePage(page: number): Promise<void> {
    const report = targetUsageReport;
    const instance = selected;
    if (!report) {
        return;
    }
    if (targetUsagePageTimer !== undefined) {
        clearTimeout(targetUsagePageTimer);
        targetUsagePageTimer = undefined;
    }
    const revision = ++targetUsageRevision;
    const reportId = report.reportId;
    targetUsagePage = page;
    targetUsageLoading = true;
    targetUsageError = '';
    render();
    try {
        const result = await send<TargetUsageReport>('targetUsagePage', {
            reportId,
            offset: page * TARGET_USAGE_PAGE_SIZE,
            limit: TARGET_USAGE_PAGE_SIZE,
            query: targetUsageQuery,
            status: targetUsageStatus,
            lineLabel: t('sourceLineNumber'),
        });
        if (revision !== targetUsageRevision || instance !== selected || reportId !== result.reportId) {
            return;
        }
        const lastPage = Math.max(0, Math.ceil(result.matchedTotal / TARGET_USAGE_PAGE_SIZE) - 1);
        if (page > lastPage) {
            await loadTargetUsagePage(lastPage);
            return;
        }
        targetUsageReport = result;
    } catch (error) {
        if (revision !== targetUsageRevision || instance !== selected) {
            return;
        }
        const message = error instanceof Error ? error.message : '';
        if (message.includes('Target usage report expired')) {
            targetUsageReport = undefined;
            targetUsagePage = 0;
        }
        targetUsageError =
            message === 'scan-running' || message === 'usage-running'
                ? t('targetUsageScanRunning')
                : message === 'forbidden'
                  ? t('acl')
                  : message === 'offline'
                    ? t('offline')
                    : t('targetUsageFailure');
    } finally {
        if (revision === targetUsageRevision && instance === selected) {
            targetUsageLoading = false;
            render();
        }
    }
}
function scheduleTargetUsagePage(): void {
    targetUsagePage = 0;
    if (targetUsagePageTimer !== undefined) {
        clearTimeout(targetUsagePageTimer);
        targetUsagePageTimer = undefined;
    }
    if (!targetUsageReport) {
        render();
        return;
    }
    targetUsageRevision++;
    targetUsageReport = { ...targetUsageReport, offset: 0, matchedTotal: 0, items: [] };
    targetUsageLoading = true;
    targetUsageError = '';
    render();
    targetUsagePageTimer = window.setTimeout(() => {
        targetUsagePageTimer = undefined;
        void loadTargetUsagePage(0);
    }, 180);
}
async function loadTargetUsageReferences(page: number): Promise<void> {
    const targetId = targetUsageDetailTarget;
    const reportId = targetUsageReport?.reportId;
    const instance = selected;
    if (!targetId || !reportId) {
        return;
    }
    const revision = ++targetUsageDetailRevision;
    targetUsageDetailPage = page;
    targetUsageDetailResponse = undefined;
    targetUsageDetailLoading = true;
    targetUsageDetailError = '';
    render();
    try {
        const result = await send<TargetUsageReferencePage>('targetUsageReferences', {
            reportId,
            targetId,
            offset: page * TARGET_USAGE_REFERENCE_PAGE_SIZE,
            limit: TARGET_USAGE_REFERENCE_PAGE_SIZE,
        });
        if (
            revision !== targetUsageDetailRevision ||
            instance !== selected ||
            targetId !== targetUsageDetailTarget ||
            reportId !== targetUsageReport?.reportId ||
            result.reportId !== reportId
        ) {
            return;
        }
        const lastPage = Math.max(
            0,
            Math.min(
                Math.ceil(result.referenceCount / TARGET_USAGE_REFERENCE_PAGE_SIZE) - 1,
                Math.floor(result.maxOffset / TARGET_USAGE_REFERENCE_PAGE_SIZE),
            ),
        );
        if (page > lastPage) {
            await loadTargetUsageReferences(lastPage);
            return;
        }
        targetUsageDetailResponse = result;
    } catch (error) {
        if (
            revision !== targetUsageDetailRevision ||
            instance !== selected ||
            targetId !== targetUsageDetailTarget ||
            reportId !== targetUsageReport?.reportId
        ) {
            return;
        }
        const message = error instanceof Error ? error.message : '';
        if (message.includes('Target usage references expired') && page > 0) {
            await loadTargetUsageReferences(0);
            return;
        }
        targetUsageDetailError =
            message === 'scan-running' || message === 'usage-running'
                ? t('targetUsageScanRunning')
                : message === 'forbidden'
                  ? t('acl')
                  : message === 'offline'
                    ? t('offline')
                    : t('targetUsageFailure');
    } finally {
        if (revision === targetUsageDetailRevision && instance === selected && targetId === targetUsageDetailTarget) {
            targetUsageDetailLoading = false;
            render();
        }
    }
}
function closeTargetUsageDialog(): void {
    const targetId = targetUsageDetailTarget;
    targetUsageDetailRevision++;
    targetUsageDetailTarget = '';
    targetUsageDetailPage = 0;
    targetUsageDetailResponse = undefined;
    targetUsageDetailLoading = false;
    targetUsageDetailError = '';
    render();
    if (targetUsageDetailOpener?.isConnected) {
        targetUsageDetailOpener.focus();
    } else if (targetId) {
        [...app.querySelectorAll<HTMLButtonElement>('[data-action="targetUsageDetails"]')]
            .find(button => button.dataset.targetId === targetId)
            ?.focus();
    }
    targetUsageDetailOpener = null;
}
function debounceFindings(): void {
    clearTimeout(searchTimer);
    clearAliasDeletionSelection();
    searchTimer = window.setTimeout(() => void loadFindings(true), 280);
}
async function prepareAliasDeletionBatch(): Promise<void> {
    const reportId = currentStatus.report?.id;
    const instance = selected;
    const filterKey = batchFilterKey();
    const keys = [...aliasDeletionSelection];
    if (!reportId || !keys.length || keys.length > 25 || currentStatus.running || aliasDeletionBusy) {
        return;
    }
    const isCurrent = (): boolean =>
        selected === instance &&
        currentStatus.report?.id === reportId &&
        !currentStatus.running &&
        batchFilterKey() === filterKey &&
        keys.length === aliasDeletionSelection.size &&
        keys.every(key => aliasDeletionSelection.has(key));
    aliasDeletionBusy = true;
    aliasDeletionPreparing = true;
    aliasDeletionError = '';
    render();
    try {
        const preparation = await send<AliasDeletionBatchPreparation>(
            'prepareAliasDeletion',
            { reportId, keys },
            instance,
            true,
        );
        if (!validAliasDeletionPreparation(preparation, reportId, keys)) {
            if (typeof preparation?.preparationId === 'string') {
                await send('cancelAliasDeletion', { preparationId: preparation.preparationId }, instance, true).catch(
                    () => undefined,
                );
            }
            throw new Error('Invalid preparation response');
        }
        if (!isCurrent()) {
            await send('cancelAliasDeletion', { preparationId: preparation.preparationId }, instance, true).catch(
                () => undefined,
            );
            return;
        }
        aliasDeletionDialog = { phase: 'confirm', preparation };
        aliasDeletionRiskAcknowledged = false;
        aliasDeletionSelectionReportId = reportId;
        aliasDeletionBusy = false;
        aliasDeletionPreparing = false;
        render();
        app.querySelector<HTMLButtonElement>('#aliasBatchClose')?.focus();
    } catch (error) {
        if (!isCurrent()) {
            return;
        }
        const message = error instanceof Error ? error.message : '';
        aliasDeletionSelectionNotice =
            message === 'forbidden'
                ? t('aliasObjectForbidden')
                : message === 'offline'
                  ? t('offline')
                  : t('aliasBatchError');
    } finally {
        aliasDeletionPreparing = false;
        aliasDeletionBusy = false;
        render();
        app.querySelector<HTMLButtonElement>(
            aliasDeletionDialog ? '#aliasBatchClose' : '[data-action="prepareAliasDeletion"]',
        )?.focus();
    }
}
async function confirmAliasDeletionBatch(): Promise<void> {
    if (!aliasDeletionDialog || aliasDeletionDialog.phase !== 'confirm' || aliasDeletionBusy) {
        return;
    }
    const { preparation } = aliasDeletionDialog;
    const instance = selected;
    if (!aliasDeletionRiskAcknowledged || currentStatus.report?.id !== preparation.reportId) {
        return;
    }
    aliasDeletionBusy = true;
    aliasDeletionError = '';
    render();
    try {
        const result = await send<AliasDeletionBatchResult>('confirmAliasDeletion', {
            preparationId: preparation.preparationId,
            confirmedCount: preparation.count,
            riskAcknowledged: true,
        });
        if (selected !== instance || currentStatus.report?.id !== preparation.reportId) {
            return;
        }
        aliasDeletionDialog = { phase: 'result', preparation, result };
        aliasDeletionSelection.clear();
        aliasDeletionSelectionNotice = '';
        aliasDeletionRiskAcknowledged = false;
        render();
        await refresh();
    } catch (error) {
        if (instance !== selected || isSelectionChanged(error)) {
            return;
        }
        const message = error instanceof Error ? error.message : '';
        aliasDeletionSelectionNotice =
            message === 'forbidden'
                ? t('aliasObjectForbidden')
                : message === 'offline'
                  ? t('offline')
                  : t('aliasBatchError');
        aliasDeletionDialog = undefined;
        aliasDeletionRiskAcknowledged = false;
        render();
    } finally {
        aliasDeletionBusy = false;
        if (instance === selected) {
            render();
        }
    }
}
async function downloadAliasDeletionBackup(): Promise<void> {
    const preparation = aliasDeletionDialog?.preparation;
    if (!preparation || !preparation.backup.ready) {
        return;
    }
    const instance = selected;
    aliasDeletionBusy = true;
    aliasDeletionError = '';
    render();
    try {
        const backup = await send<{ fileName: string; contents: string }>('downloadAliasDeletionBackup', {
            backupId: preparation.backup.backupId,
        });
        if (instance !== selected || aliasDeletionDialog?.preparation.preparationId !== preparation.preparationId) {
            return;
        }
        if (
            !/^alias-deletion-(?:[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}|\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}(?:-[1-9]\d*)?)\.json$/u.test(
                backup.fileName,
            )
        ) {
            throw new Error('Invalid backup filename');
        }
        const url = URL.createObjectURL(new Blob([backup.contents], { type: 'application/json' }));
        const link = document.createElement('a');
        link.href = url;
        link.download = backup.fileName;
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
        if (instance !== selected || isSelectionChanged(error)) {
            return;
        }
        const message = error instanceof Error ? error.message : '';
        aliasDeletionError =
            message === 'forbidden'
                ? t('aliasObjectForbidden')
                : message === 'offline'
                  ? t('offline')
                  : t('aliasBatchError');
    } finally {
        aliasDeletionBusy = false;
        if (instance === selected) {
            render();
        }
    }
}
async function closeAliasDeletionBatch(): Promise<void> {
    const dialog = aliasDeletionDialog;
    aliasDeletionDialog = undefined;
    aliasDeletionRiskAcknowledged = false;
    aliasDeletionError = '';
    render();
    app.querySelector<HTMLButtonElement>('[data-action="prepareAliasDeletion"]')?.focus();
    if (dialog?.phase === 'confirm') {
        await send(
            'cancelAliasDeletion',
            { preparationId: dialog.preparation.preparationId },
            dialog.preparation.instanceId,
            true,
        ).catch(() => undefined);
    }
}
async function saveScanSettings(): Promise<void> {
    if (!scanSettings || !selected) {
        return;
    }
    scanSettingsQueue.push({ settings: scanSettings, instance: selected, scope: structuredClone(scanSettings.scope) });
    if (scanSettingsSaving) {
        return;
    }
    scanSettingsSaving = true;
    scanSettingsMessage = '';
    let markIdle!: () => void;
    scanSettingsIdle = new Promise<void>(resolve => (markIdle = resolve));
    try {
        while (scanSettingsQueue.length) {
            const { settings, instance, scope } = scanSettingsQueue.shift()!;
            try {
                await send('setScanScope', { scope }, instance);
                if (
                    scanSettings === settings &&
                    selected === instance &&
                    JSON.stringify(settings.scope) === JSON.stringify(scope)
                ) {
                    scanSettingsMessage = t('scanSettingsSaved');
                }
            } catch (error) {
                if (scanSettings === settings && selected === instance) {
                    scanSettingsMessage = scanSettingsFailure(error);
                }
            }
        }
    } finally {
        scanSettingsSaving = false;
        markIdle();
        render();
    }
}
async function checkTargetUsage(): Promise<void> {
    const instance = selected;
    const query = targetUsageQuery;
    const status = targetUsageStatus;
    const revision = ++targetUsageRevision;
    if (targetUsagePageTimer !== undefined) {
        clearTimeout(targetUsagePageTimer);
        targetUsagePageTimer = undefined;
    }
    targetUsageLoading = true;
    targetUsageError = '';
    targetUsageReport = undefined;
    targetUsagePage = 0;
    render();
    try {
        const result = await send<TargetUsageReport>('targetUsage', {
            offset: 0,
            limit: TARGET_USAGE_PAGE_SIZE,
            query,
            status,
            lineLabel: t('sourceLineNumber'),
        });
        if (revision !== targetUsageRevision || instance !== selected) {
            return;
        }
        targetUsageReport = result;
        if (query !== targetUsageQuery || status !== targetUsageStatus) {
            targetUsageReport = { ...result, offset: 0, matchedTotal: 0, items: [] };
            await loadTargetUsagePage(0);
        }
    } catch (error) {
        if (revision !== targetUsageRevision || instance !== selected) {
            return;
        }
        const message = error instanceof Error ? error.message : '';
        targetUsageError =
            message === 'scan-running' || message === 'usage-running'
                ? t('targetUsageScanRunning')
                : message === 'forbidden'
                  ? t('acl')
                  : message === 'offline'
                    ? t('offline')
                    : t('targetUsageFailure');
    } finally {
        if (revision === targetUsageRevision && instance === selected) {
            targetUsageLoading = false;
            render();
        }
    }
}
async function action(name: string, el: HTMLElement, event: MouseEvent): Promise<void> {
    if (name === 'saveScanSettings') {
        await saveScanSettings();
        return;
    }

    if (name === 'referenceBrowse') {
        referencePickerError = '';
        if (!connection) {
            referencePickerError = t('referencePickerUnavailable');
            render();
            return;
        }
        try {
            openAdminObjectPicker({
                connection,
                currentId: referenceTargetQuery.trim(),
                dialogName: 'refcheck-reference-search',
                lang,
                title: t('referenceSearchBrowse'),
                types: REFERENCE_PICKER_TYPES,
                filters: referenceTargetQuery.trim() ? { id: `${referenceTargetQuery.trim()}*` } : undefined,
                onSelect: selectReferenceTarget,
            });
            render();
        } catch {
            referencePickerError = t('referencePickerUnavailable');
            render();
        }
        return;
    }
    if (name === 'referenceBack' || name === 'referenceForward') {
        const current = snapshotReferenceView();
        const source = name === 'referenceBack' ? referenceBackStack : referenceForwardStack;
        const destination = name === 'referenceBack' ? referenceForwardStack : referenceBackStack;
        const previous = source.pop();
        if (current && previous) {
            destination.push(current);
            if (destination.length > 20) {
                destination.shift();
            }
            restoreReferenceView(previous);
        }
        return;
    }
    if (name === 'referenceExpand') {
        const objectId = el.dataset.objectId;
        const current = snapshotReferenceView();
        if (!objectId || !current) {
            return;
        }
        referenceBackStack.push(current);
        if (referenceBackStack.length > 20) {
            referenceBackStack.shift();
        }
        referenceForwardStack.length = 0;
        referenceTargetQuery = objectId;
        referenceSearchResult = undefined;
        referenceSelectedNode = '';
        referenceSelectedHit = '';
        referenceResultQuery = '';
        await loadReferenceSearch();
        return;
    }
    if (name === 'referenceZoomIn' || name === 'referenceZoomOut' || name === 'referenceZoomFit') {
        if (name === 'referenceZoomFit') {
            const viewport = app.querySelector<HTMLElement>('.dependency-graph-scroll');
            const svg = viewport?.querySelector<SVGSVGElement>('.dependency-graph');
            const graphHeight = svg?.viewBox.baseVal.height ?? 360;
            referenceZoom = Math.max(0.35, Math.min(1, (viewport?.clientWidth ?? 1000) / 1000, 620 / graphHeight));
        } else {
            referenceZoom =
                name === 'referenceZoomIn'
                    ? Math.min(1.75, Math.round((referenceZoom + 0.15) * 100) / 100)
                    : Math.max(0.35, Math.round((referenceZoom - 0.15) * 100) / 100);
        }
        renderPreservingPageScroll(render, window);
        if (name === 'referenceZoomFit') {
            app.querySelector<HTMLElement>('.dependency-graph-scroll')?.scrollTo({ left: 0, top: 0 });
        }
        return;
    }
    if (name === 'referenceSearch') {
        copyStatus = '';
        await loadReferenceSearch();
        return;
    }
    if (name === 'referencePage') {
        const offset = Number(el.dataset.offset);
        if (referenceSearchResult && Number.isSafeInteger(offset) && offset >= 0) {
            copyStatus = '';
            await loadReferenceSearch(offset, true);
        }
        return;
    }
    if (name === 'referenceFocus') {
        const hit = referenceSearchResult?.references.find(reference => reference.id === el.dataset.hitId);
        const edge = referenceSearchResult?.graph.edges.find(item =>
            item.references.some(reference => reference.id === hit?.id),
        );
        if (edge && hit) {
            focusReferenceNode(edge.source, hit.id);
        }
        return;
    }
    if (name === 'referenceCopy') {
        const id = el.dataset.copyId;
        if (!id) {
            return;
        }
        try {
            await navigator.clipboard.writeText(id);
            copyStatus = 'success';
        } catch {
            copyStatus = 'failure';
        }
        render();
        return;
    }
    if (name === 'compareScans') {
        if (!historyCompareFrom || !historyCompareTo || historyCompareFrom === historyCompareTo) {
            historyCompareError = t('historyNotVerifiable');
            render();
            return;
        }
        const instance = selected;
        historyCompareLoading = true;
        historyCompareError = '';
        historyComparison = undefined;
        render();
        try {
            const comparison = await send<HistoryComparison>('compareScans', {
                fromId: historyCompareFrom,
                toId: historyCompareTo,
            });
            if (instance === selected && activeView === 'history') {
                historyComparison = comparison;
            }
        } catch (error) {
            if (instance === selected && activeView === 'history') {
                const message = error instanceof Error ? error.message : '';
                historyCompareError =
                    message === 'forbidden' ? t('acl') : message === 'offline' ? t('offline') : t('failed');
            }
        } finally {
            if (instance === selected && activeView === 'history') {
                historyCompareLoading = false;
                render();
            }
        }
        return;
    }
    if (name === 'historyChangeTarget') {
        const targetId = el.dataset.targetId;
        if (!targetId) {
            return;
        }
        referenceTargetQuery = targetId;
        referenceSearchResult = undefined;
        referenceSearchError = '';
        referenceSelectedNode = '';
        activeView = 'referenceSearch';
        render();
        await loadReferenceSearch();
        return;
    }
    if (name === 'targetUsageReferenceSearch') {
        const targetId = targetUsageDetailTarget;
        if (!targetId) {
            return;
        }
        findingsRevision++;
        targetUsageRevision++;
        if (targetUsagePageTimer !== undefined) {
            clearTimeout(targetUsagePageTimer);
            targetUsagePageTimer = undefined;
        }
        targetUsageLoading = false;
        targetUsageDetailRevision++;
        targetUsageDetailTarget = '';
        targetUsageDetailPage = 0;
        targetUsageDetailResponse = undefined;
        targetUsageDetailLoading = false;
        targetUsageDetailError = '';
        targetUsageDetailOpener = null;
        referenceSearchRevision++;
        referenceSuggestionRevision++;
        clearTimeout(referenceSuggestionTimer);
        clearTimeout(referenceResultTimer);
        referenceTargetQuery = targetId;
        referenceSourceFilter = '';
        referenceUsageFilter = '';
        referenceResultQuery = '';
        referenceSuggestions = undefined;
        referenceSearchResult = undefined;
        referenceSearchLoading = false;
        referenceSearchError = '';
        referenceSelectedNode = '';
        referenceSelectedHit = '';
        referenceBackStack.length = 0;
        referenceForwardStack.length = 0;
        referenceZoom = 1;
        copyStatus = '';
        activeView = 'referenceSearch';
        render();
        app.querySelector<HTMLInputElement>('#referenceTarget')?.focus();
        await loadReferenceSearch();
        return;
    }
    if (name === 'targetUsageDetails') {
        const targetId = el.dataset.targetId;
        if (!targetId) {
            return;
        }
        modalFinding = undefined;
        targetUsageDetailTarget = targetId;
        targetUsageDetailPage = 0;
        targetUsageDetailResponse = undefined;
        targetUsageDetailError = '';
        targetUsageDetailOpener = el;
        void loadTargetUsageReferences(0);
        app.querySelector<HTMLButtonElement>('.dialog .close')?.focus();
        return;
    }
    if (name === 'targetUsageRetry') {
        if (!targetUsageDetailLoading && targetUsageDetailTarget) {
            await loadTargetUsageReferences(targetUsageDetailPage);
        }
        return;
    }
    if (name === 'targetUsageReferencePage') {
        if (!targetUsageDetailResponse || targetUsageDetailLoading) {
            return;
        }
        const pageCount = Math.max(
            1,
            Math.min(
                Math.ceil(targetUsageDetailResponse.referenceCount / TARGET_USAGE_REFERENCE_PAGE_SIZE),
                Math.floor(targetUsageDetailResponse.maxOffset / TARGET_USAGE_REFERENCE_PAGE_SIZE) + 1,
            ),
        );
        const page = Math.max(0, Math.min(pageCount - 1, targetUsageDetailPage + Number(el.dataset.page || 0)));
        if (page !== targetUsageDetailPage) {
            await loadTargetUsageReferences(page);
        }
        return;
    }
    if (name === 'targetUsageMore' || name === 'targetUsagePrevious') {
        const page = targetUsagePage + (name === 'targetUsageMore' ? 1 : -1);
        if (page >= 0) {
            await loadTargetUsagePage(page);
        }
        return;
    }
    if (name === 'targetUsage') {
        await checkTargetUsage();
        return;
    }
    if (name === 'toggleOutcomeFilter') {
        outcomeMenuOpen = !outcomeMenuOpen;
        render();
        return;
    }
    if (name === 'clearOutcomes') {
        filters.outcomes = [];
        clearAliasDeletionSelection();
        await loadFindings(true);
        return;
    }
    if (name === 'close' && targetUsageDetailTarget) {
        closeTargetUsageDialog();
        return;
    }
    if (name === 'close') {
        modalFinding = undefined;
        sourceLineRevision++;
        sourceLineLoadingKey = '';
        sourceLineResult = undefined;
        copyStatus = '';
        aliasRepairStatus = '';
        enumMemberStatus = '';
        aliasObjectStatus = '';
        render();
        restoreFindingFocus();
        return;
    }
    if (name === 'targetUsageBackdrop') {
        if (event.target === el) {
            closeTargetUsageDialog();
        }
        return;
    }
    if (name === 'backdrop' && event.target !== el) {
        return;
    }
    if (name === 'start') {
        const instance = selected;
        aliasRepairNotice = '';
        enumMemberNotice = '';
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
        findingsAutoLoadBlocked = false;
        await loadFindings(false);
        return;
    }
    if (name === 'toggleAliasDeletionFinding') {
        if (aliasDeletionSelectionReportId !== currentStatus.report?.id) {
            clearAliasDeletionSelection();
        }
        const key = el.dataset.findingKey;
        const finding = items.find(item => item.key === key);
        if (!key || !finding || !aliasBatchDeletable(finding)) {
            return;
        }
        if (aliasDeletionSelection.has(key)) {
            aliasDeletionSelection.delete(key);
        } else if (aliasDeletionSelection.size < 25) {
            aliasDeletionSelection.add(key);
        } else {
            aliasDeletionSelectionNotice = t('aliasBatchSelectLimitExceeded');
        }
        renderPreservingPageScroll(render, window);
        return;
    }
    if (name === 'selectFilteredAliasFindings') {
        const reportId = currentStatus.report?.id;
        const instance = selected;
        const filterKey = batchFilterKey();
        if (!reportId) {
            return;
        }
        try {
            const result = await send<{
                reportId: string;
                eligibleCount: number;
                eligibleKeys: string[];
            }>('aliasDeletionCandidates', { reportId, ...filters });
            if (instance !== selected || reportId !== currentStatus.report?.id || filterKey !== batchFilterKey()) {
                return;
            }
            aliasDeletionSelection.clear();
            result.eligibleKeys.slice(0, 25).forEach(key => aliasDeletionSelection.add(key));
            aliasDeletionSelectionReportId = reportId;
            aliasDeletionSelectionNotice =
                result.eligibleCount > 25
                    ? t('aliasBatchFirst25Selected')
                    : result.eligibleCount === 0
                      ? t('aliasBatchNoEligible')
                      : '';
        } catch (error) {
            aliasDeletionSelectionNotice =
                error instanceof Error && error.message === 'forbidden'
                    ? t('aliasObjectForbidden')
                    : t('aliasBatchError');
        }
        renderPreservingPageScroll(render, window);
        return;
    }
    if (name === 'clearAliasDeletionSelection') {
        clearAliasDeletionSelection();
        renderPreservingPageScroll(render, window);
        return;
    }
    if (name === 'prepareAliasDeletion') {
        await prepareAliasDeletionBatch();
        return;
    }
    if (name === 'confirmAliasDeletion') {
        await confirmAliasDeletionBatch();
        return;
    }
    if (name === 'downloadAliasDeletionBackup') {
        await downloadAliasDeletionBackup();
        return;
    }
    if (name === 'closeAliasBatch' || (name === 'aliasBatchBackdrop' && event.target === el)) {
        await closeAliasDeletionBatch();
        return;
    }
    if (name === 'export') {
        await exportReport();
        return;
    }
    if (name === 'repairAlias' && modalFinding) {
        await openAliasPicker(modalFinding);
        return;
    }
    if (name === 'removeEnumMember' && modalFinding) {
        await removeEnumMemberWithConfirmation(modalFinding);
        return;
    }
    if (name === 'removeAlias' && modalFinding) {
        await removeAliasObjectWithConfirmation(modalFinding);
        return;
    }
    if (name === 'adminDestination' && modalFinding) {
        const destination = findingDetailAdminDestination(modalFinding);
        if (destination?.label === 'openVis2Editor') {
            const editorWindow = window.parent.open('about:blank', '_blank');
            if (!editorWindow) {
                vis2EditorError = true;
                render();
                return;
            }
            editorWindow.opener = null;
            try {
                const editorUrl = await vis2EditorUrlForFinding(modalFinding);
                if (!editorUrl) {
                    editorWindow.close();
                    vis2EditorError = true;
                } else {
                    editorWindow.location.href = editorUrl;
                    vis2EditorError = false;
                }
            } catch {
                editorWindow.close();
                vis2EditorError = true;
            }
            render();
            return;
        }
        if (destination?.label === 'openAuraFrontend') {
            const auraFinding = modalFinding;
            const frontendWindow = window.parent.open('about:blank', '_blank');
            if (!frontendWindow) {
                auraFrontendError = true;
                render();
                return;
            }
            frontendWindow.opener = null;
            try {
                const frontendUrl = await auraFrontendUrlForFinding(auraFinding);
                if (!frontendUrl) {
                    frontendWindow.close();
                    auraFrontendError = true;
                } else {
                    frontendWindow.location.href = frontendUrl;
                    auraFrontendError = false;
                }
            } catch {
                frontendWindow.close();
                auraFrontendError = true;
            }
            render();
            return;
        }
        if (destination?.hash) {
            try {
                window.parent.location.hash = destination.hash;
            } catch {
                return;
            }
        }
        return;
    }
    if (name === 'sourceLine' && modalFinding) {
        await loadSourceLine(modalFinding);
        return;
    }
    if (name === 'copy' && modalFinding) {
        const finding = modalFinding;
        const copied = await copyText(findingId(finding));
        if (modalFinding?.key === finding.key) {
            copyStatus = copied ? 'success' : 'failure';
            render();
        }
        return;
    }
    if (name === 'ignore' && modalFinding) {
        const f = modalFinding;
        try {
            await send('ignore', { key: f.key, ignored: !f.ignored });
            modalFinding = undefined;
            errorMessage = '';
            await loadFindings(true);
            restoreFindingFocus();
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
    const revision = ++statusRevision;
    try {
        const status = await send<Status>('status');
        if (revision !== statusRevision) {
            return;
        }
        const previousReportId = currentStatus.report?.id;
        const scanStarted = status.running && status.scanId && status.scanId !== currentStatus.scanId;
        currentStatus = status;
        if (scanStarted || previousReportId !== status.report?.id) {
            targetUsageRevision++;
            if (targetUsagePageTimer !== undefined) {
                clearTimeout(targetUsagePageTimer);
                targetUsagePageTimer = undefined;
            }
            targetUsageReport = undefined;
            targetUsagePage = 0;
            targetUsageLoading = false;
            targetUsageError = '';
        }
        if (previousReportId !== status.report?.id) {
            clearAliasDeletionSelection();
            if (aliasDeletionDialog?.phase === 'confirm') {
                void closeAliasDeletionBatch();
            }
        }
        errorMessage = '';
        render();
        if (activeView === 'findings') {
            await loadFindings(true);
        }
        if (status.running) {
            watchStatus();
        }
    } catch (e) {
        if (revision === statusRevision) {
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
            const previousReportId = currentStatus.report?.id;
            currentStatus = s;
            if (previousReportId !== s.report?.id) {
                clearAliasDeletionSelection();
                if (aliasDeletionDialog?.phase === 'confirm') {
                    void closeAliasDeletionBatch();
                }
            }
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
function loadFindings(reset: boolean): Promise<void> {
    if (reset) {
        findingsRevision++;
        offset = 0;
        items = [];
        findingCounts = undefined;
        findingsResetPending = true;
        findingsAutoLoadBlocked = false;
    }
    if (findingsRequest) {
        return findingsRequest;
    }
    const request = (async () => {
        let resetRequest = findingsResetPending;
        while (true) {
            findingsResetPending = false;
            const revision = ++findingsRevision;
            const requestedOffset = resetRequest ? 0 : offset;
            const requestInstance = selected;
            try {
                const response = await send<{ reportId?: string; total: number; items: Finding[] }>('findings', {
                    offset: requestedOffset,
                    limit: RESULT_LIMIT,
                    ...filters,
                });
                const counts = resetRequest
                    ? await Promise.all(
                          ['active', 'stale'].map(status =>
                              send<{ reportId?: string; total: number }>('findings', {
                                  ...filters,
                                  status,
                                  offset: 0,
                                  limit: 1,
                                  reportId: response.reportId,
                              }),
                          ),
                      ).catch(() => undefined)
                    : undefined;
                if (revision === findingsRevision && requestInstance === selected) {
                    if (response.reportId !== aliasDeletionSelectionReportId) {
                        clearAliasDeletionSelection();
                        aliasDeletionSelectionReportId = response.reportId ?? '';
                    }
                    const pageItems = response.items || [];
                    const previousItems = resetRequest ? [] : items;
                    const knownKeys = new Set(previousItems.map(item => item.key));
                    const newItems = pageItems.filter(item => {
                        if (knownKeys.has(item.key)) {
                            return false;
                        }
                        knownKeys.add(item.key);
                        return true;
                    });
                    items = previousItems.concat(newItems);
                    total = response.total || 0;
                    if (counts && counts.every(count => count.reportId === response.reportId)) {
                        findingCounts = { active: counts[0].total, stale: counts[1].total };
                    }
                    offset = requestedOffset + pageItems.length;
                    findingsAutoLoadBlocked = pageItems.length === 0 && offset < total;
                    render();
                }
            } catch (e) {
                if (revision === findingsRevision && requestInstance === selected) {
                    findingsAutoLoadBlocked = true;
                    showError(e);
                }
            }
            if (!findingsResetPending) {
                break;
            }
            resetRequest = true;
        }
    })();
    const trackedRequest = request.finally(() => {
        if (findingsRequest === trackedRequest) {
            findingsRequest = undefined;
        }
    });
    findingsRequest = trackedRequest;
    return trackedRequest;
}
async function loadHistory(): Promise<void> {
    const instance = selected;
    try {
        const items = await send<typeof historyRows>('history');
        if (instance === selected && activeView === 'history') {
            historyRows = items;
            const ids = new Set(historyRows.map(item => item.id));
            if (!ids.has(historyCompareFrom)) {
                historyCompareFrom = historyRows[1]?.id ?? '';
            }
            if (!ids.has(historyCompareTo)) {
                historyCompareTo = historyRows[0]?.id ?? '';
            }
            render();
        }
    } catch (e) {
        if (instance === selected && activeView === 'history') {
            showError(e);
        }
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
async function reloadSelectedInstanceView(): Promise<void> {
    const revision = selectionRevision;
    await refresh();
    if (revision !== selectionRevision || !selected) {
        return;
    }
    if (activeView === 'history') {
        await loadHistory();
    } else if (activeView === 'scanSettings') {
        await loadScanSettings();
    } else if (activeView === 'targetUsage') {
        await checkTargetUsage();
    } else if (activeView === 'referenceSearch' && referenceTargetQuery.trim()) {
        await loadReferenceSearch();
    }
}
function selectInstance(instance: string): void {
    if (!instances.some(candidate => instanceId(candidate) === instance) || selected === instance) {
        return;
    }
    const previous = selected;
    const pendingPreparation = aliasDeletionDialog?.phase === 'confirm' ? aliasDeletionDialog.preparation : undefined;
    if (pendingPreparation && previous) {
        void send('cancelAliasDeletion', { preparationId: pendingPreparation.preparationId }, previous, true).catch(
            () => undefined,
        );
    }
    selected = instance;
    storeSelectedInstance(instance);
    selectionRevision++;
    statusRevision++;
    findingsRevision++;
    findingsRequest = undefined;
    findingsResetPending = false;
    findingsAutoLoadBlocked = false;
    items = [];
    total = 0;
    findingCounts = undefined;
    offset = 0;
    currentStatus = { running: false };
    errorMessage = '';
    scanSettings = undefined;
    scanSettingsMessage = '';
    clearTimeout(searchTimer);
    if (statusTimer !== undefined) {
        clearTimeout(statusTimer);
        statusTimer = undefined;
    }
    targetUsageRevision++;
    if (targetUsagePageTimer !== undefined) {
        clearTimeout(targetUsagePageTimer);
        targetUsagePageTimer = undefined;
    }
    targetUsageReport = undefined;
    targetUsageLoading = false;
    targetUsageError = '';
    targetUsagePage = 0;
    targetUsageDetailRevision++;
    targetUsageDetailTarget = '';
    targetUsageDetailResponse = undefined;
    targetUsageDetailLoading = false;
    targetUsageDetailError = '';
    targetUsageDetailOpener = null;
    referenceSearchRevision++;
    referenceSuggestionRevision++;
    clearTimeout(referenceSuggestionTimer);
    clearTimeout(referenceResultTimer);
    referenceSuggestions = undefined;
    referenceSearchResult = undefined;
    referenceSearchLoading = false;
    referenceSearchError = '';
    referencePickerError = '';
    referenceSelectedNode = '';
    referenceSelectedHit = '';
    referenceBackStack.length = 0;
    referenceForwardStack.length = 0;
    referenceNodePositions.clear();
    historyRows = [];
    historyComparison = undefined;
    historyCompareLoading = false;
    historyCompareError = '';
    historyCompareFrom = '';
    historyCompareTo = '';
    modalFinding = undefined;
    sourceLineRevision++;
    sourceLineLoadingKey = '';
    sourceLineResult = undefined;
    copyStatus = '';
    aliasRepairStatus = '';
    aliasRepairNotice = '';
    enumMemberStatus = '';
    enumMemberNotice = '';
    aliasObjectStatus = '';
    clearAliasDeletionSelection();
    aliasDeletionDialog = undefined;
    aliasDeletionBusy = false;
    aliasDeletionPreparing = false;
    aliasDeletionError = '';
    aliasDeletionRiskAcknowledged = false;
    vis2EditorError = false;
    auraFrontendError = false;
    render();
    void reloadSelectedInstanceView();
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
            lang = languageKey(language);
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
        instances = (await connection.getAdapterInstances('refcheck', true)).filter(
            instance => instance.common?.enabled !== false,
        );
        const ids = instances.map(instanceId);
        const stored = readStoredInstance();
        if (!ids.includes(selected)) {
            selected = ids.includes(stored) ? stored : (ids[0] ?? '');
        }
        if (selected) {
            storeSelectedInstance(selected);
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
        if (aliasDeletionPreparing) {
            if (event.key === 'Tab' || event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                app.querySelector<HTMLElement>('#aliasWaitDialog')?.focus();
            }
            return;
        }
        if (aliasDeletionDialog && event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            if (!aliasDeletionBusy) {
                void closeAliasDeletionBatch();
            }
            return;
        }
        if (event.key === 'Escape' && isObjectPickerOpen()) {
            closeObjectPicker();
            event.preventDefault();
            event.stopPropagation();
            return;
        }
        if (event.key === 'Escape' && targetUsageDetailTarget) {
            closeTargetUsageDialog();
            event.preventDefault();
            return;
        }
        if (event.key === 'Escape' && modalFinding) {
            modalFinding = undefined;
            sourceLineRevision++;
            sourceLineLoadingKey = '';
            sourceLineResult = undefined;
            copyStatus = '';
            aliasRepairStatus = '';
            enumMemberStatus = '';
            aliasObjectStatus = '';
            render();
            restoreFindingFocus();
        }
    });
    const theme = new URLSearchParams(location.search).get('react');
    if (theme === 'dark' || theme === 'light') {
        document.documentElement.dataset.theme = theme;
    }
    if (!preview && window.parent !== window && location.origin !== 'null') {
        window.parent.postMessage('iobLoaded', location.origin);
    }
    window.addEventListener(
        'pagehide',
        () => {
            closeObjectPicker();
            connection?.destroy();
        },
        { once: true },
    );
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
