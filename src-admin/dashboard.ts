import { AdminConnection, isPermissionError } from '@iobroker/socket-client';
import { closeAliasTargetPicker, isAliasTargetPickerOpen, openAliasTargetPicker } from './alias-picker';
import { formatCoverageDiagnostic } from './coverage-presentation';
import {
    aliasDeletionId,
    enumMemberDetails,
    enumMemberRemovable,
    findingAdminDestination,
    findingId,
    findingSecondaryField,
    opensAdminDestinationInNewTab,
} from './finding-actions';
import { findingActionKey, findingGuidanceKeys, findingLabelKey } from './finding-presentation';
import {
    targetUsageFamilyDiagnostic,
    targetUsageFilterMatches,
    targetUsageSourceDiagnostic,
    type TargetUsageFilter,
} from './target-usage-presentation';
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
    family: 'alias' | 'user-data';
    status: TargetUsageState;
    references: { sourceId: string; instanceId: string; location: TargetUsageLocation }[];
    referenceCount: number;
};
type TargetUsageReport = {
    coverage: 'complete' | 'partial';
    sources: { sourceId: string; instanceId: string; coverage: Coverage; diagnostics: string[] }[];
    families: Record<'alias' | 'user-data', { coverage: 'complete' | 'partial' | 'error'; diagnostics: string[] }>;
    items: TargetUsageItem[];
    diagnostics: string[];
};
type TargetUsageReferencePage = {
    targetId: string;
    offset: number;
    limit: number;
    referenceCount: number;
    coverage: 'complete' | 'partial';
    sources: TargetUsageReport['sources'];
    references: TargetUsageItem['references'];
    diagnostics: string[];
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
        targetUsage: 'Unused custom data points',
        targetUsageIntro:
            'Check exact IDs under alias.0.* and 0_userdata.0.* in stored common/native object values (including enum members), scanned JavaScript/Blockly scripts, and recognized adapter configuration. The default review list distinguishes “No reference found” from “Unknown”: the first means no exact match in inspected data, not confirmed unused; the second marks a possible reference associated with this data point but not resolved. Use the Referenced filter to inspect found matches. Overall partial coverage is shown separately. This checks stored data, not runtime access. Results are not saved.',
        targetUsageCheck: 'Check configuration',
        targetUsageLoading: 'Checking configuration…',
        targetUsageAwaiting:
            'Run a check to see current objects and the configuration locations where their IDs are found.',
        targetUsageIncomplete:
            'Overall coverage is partial. An item without an exact match is shown as “No reference found,” not as confirmed unused. “Unknown” marks a possible reference associated with that specific data point but not resolved. Partial coverage is shown separately, and listed matches may also be incomplete.',
        targetUsageDynamicTargetUsage:
            'Some JavaScript/Blockly IDs are built at runtime (for example, getState(prefix + name)). A targetless dynamic candidate stays unknown because it may point to an ID that cannot be determined; other items without an exact match show “No reference found”.',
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
        targetUsageReferenceCount: 'Known configuration matches',
        targetUsageObjectConfiguration: 'Object configuration',
        targetUsageObjectScanIncomplete: 'Object configuration scan is incomplete; some matches may be missing.',
        targetUsageNoReferences: 'No matching IDs were found in the inspected configuration.',
        targetUsageStateListLimit: 'The state list was limited to 2,000 items; counts include only returned items.',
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
        checkedSources: 'sources checked',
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
        confirmRemoveAliasObject: 'Delete this entire alias object? This cannot be undone.',
        aliasObjectRemoving: 'Deleting alias object…',
        aliasObjectSuccess: 'Alias object deleted. A new scan has started.',
        aliasObjectStale: 'The alias or report changed. Refresh the finding and try again.',
        aliasObjectFailure: 'Could not delete the alias object. It may have changed; refresh the finding and retry.',
        aliasObjectForbidden: 'Admin denied the deletion. Sign in with an administrator account and retry.',
        aliasObjectOffline:
            'The Admin connection or Refcheck instance is unavailable. Refresh Admin and confirm Refcheck is running.',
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
        aliasRepairForbidden: 'Admin denied the save. Sign in with an administrator account and retry.',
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
        aliasTarget: 'Alias target',
        openScriptObject: 'Open script object in Admin',
        openScriptsTab: 'Open JavaScript Scripts tab',
        openYahkaSettings: 'Open Yahka settings in Admin',
        openSourceSettings: 'Open source settings in Admin',
        openFindingObject: 'Open finding object in Admin',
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
        targetUsage: 'Unbenutzte Custom-Datenpunkte',
        targetUsageIntro:
            'Prüfe exakte IDs unter alias.0.* und 0_userdata.0.* in gespeicherten common-/native-Werten aller Objekte (einschließlich Enum-Mitgliedern), gescannten JavaScript-/Blockly-Skripten und erkannten Adapterkonfigurationen. Die Standardansicht unterscheidet „Keine Referenz/Verbindung gefunden“ von „Unbekannt“: Ersteres bedeutet, dass in den geprüften Daten kein exakter Treffer vorliegt, nicht dass der Datenpunkt bestätigt unbenutzt ist; Letzteres steht für eine diesem Datenpunkt zugeordnete, aber nicht verifizierte mögliche Referenz. Bestätigte Treffer findest du über den Filter „Verwendet“. Eine teilweise Gesamtabdeckung wird separat angezeigt. Geprüft werden gespeicherte Daten, nicht die Laufzeitnutzung. Ergebnisse werden nicht gespeichert.',
        targetUsageCheck: 'Referenzen prüfen',
        targetUsageLoading: 'Referenzen werden geprüft…',
        targetUsageAwaiting: 'Starte eine Prüfung, um aktuelle Objekte und Fundorte der Referenzen anzuzeigen.',
        targetUsageIncomplete:
            'Die Gesamtabdeckung ist teilweise. Ohne exakten Treffer wird „Keine Referenz/Verbindung gefunden“ angezeigt, nicht „bestätigt unbenutzt“. „Unbekannt“ kennzeichnet eine diesem Datenpunkt zugeordnete, aber nicht verifizierte mögliche Referenz. Die Teilabdeckung wird separat angezeigt; auch angezeigte Treffer können unvollständig sein.',
        targetUsageDynamicTargetUsage:
            'Einige JavaScript-/Blockly-Ziel-IDs werden zur Laufzeit zusammengesetzt (z. B. getState(prefix + name)). Eine dynamische Referenz ohne konkretes Ziel bleibt unbekannt, weil die tatsächliche ID nicht ermittelt werden kann; bei anderen Datenpunkten ohne exakten Treffer wird „Keine Referenz/Verbindung gefunden“ angezeigt.',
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
        targetUsageReferenceCount: 'Bekannte Anzahl der Referenzen',
        targetUsageObjectConfiguration: 'Objektkonfiguration',
        targetUsageObjectScanIncomplete:
            'Die Prüfung der Objektkonfiguration ist unvollständig; einige Treffer können fehlen.',
        targetUsageNoReferences: 'In den geprüften Quellen wurden keine Referenzen gefunden.',
        targetUsageStateListLimit:
            'Die Objektliste wurde auf 2.000 Einträge begrenzt; die Zählung umfasst nur zurückgegebene Einträge.',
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
        checkedSources: 'Quellen geprüft',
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
        confirmRemoveAliasObject:
            'Dieses vollständige Alias-Objekt löschen? Dieser Schritt kann nicht rückgängig gemacht werden.',
        aliasObjectRemoving: 'Alias-Objekt wird gelöscht…',
        aliasObjectSuccess: 'Alias-Objekt gelöscht. Ein neuer Scan wurde gestartet.',
        aliasObjectStale:
            'Das Alias oder der Bericht hat sich geändert. Aktualisiere den Befund und versuche es erneut.',
        aliasObjectFailure:
            'Das Alias-Objekt konnte nicht gelöscht werden. Es wurde möglicherweise geändert; aktualisiere den Befund und versuche es erneut.',
        aliasObjectForbidden:
            'Admin hat das Löschen verweigert. Melde dich mit einem Administratorkonto an und versuche es erneut.',
        aliasObjectOffline:
            'Die Admin-Verbindung oder die Refcheck-Instanz ist nicht verfügbar. Aktualisiere Admin und prüfe, ob Refcheck läuft.',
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
            'Admin hat das Speichern abgelehnt. Melde dich mit einem Administratorkonto an und versuche es erneut.',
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
        aliasTarget: 'Alias-Ziel',
        openScriptObject: 'Skriptobjekt in Admin öffnen',
        openScriptsTab: 'JavaScript-Skripte in Admin öffnen',
        openYahkaSettings: 'Yahka-Einstellungen in Admin öffnen',
        openSourceSettings: 'Quelleneinstellungen in Admin öffnen',
        openFindingObject: 'Fehlerhaftes Objekt in Admin öffnen',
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
    ru: {
        title: 'Проверка ссылок',
        subtitle: 'Найдите и отслеживайте повреждённые ссылки в вашей системе ioBroker.',
        dashboard: 'Обзор',
        targetUsage: 'Неиспользуемые пользовательские точки данных',
        targetUsageIntro:
            'Проверьте точные ID из alias.0.* и 0_userdata.0.* в значениях common/native объектов (включая элементы enum), скриптах JavaScript/Blockly и распознанной конфигурации адаптеров. Список проверки различает «Ссылка не найдена» и «Неизвестно»: первое означает, что в проверенных данных нет точного совпадения, а не подтверждённое отсутствие использования; второе обозначает возможную ссылку на этот объект, которую не удалось проверить. Фильтр «Используется» показывает найденные совпадения. Частичное общее покрытие показывается отдельно. Проверяются сохранённые данные, а не выполнение во время работы. Результаты не сохраняются.',
        targetUsageCheck: 'Проверить ссылки',
        targetUsageLoading: 'Проверка ссылок…',
        targetUsageAwaiting: 'Запустите проверку, чтобы увидеть текущие объекты и места ссылок.',
        targetUsageIncomplete:
            'Общее покрытие частичное. Для элемента без точного совпадения отображается «Ссылка не найдена», а не подтверждённое отсутствие использования. Статус «Неизвестно» обозначает возможную ссылку, относящуюся к этому объекту, которую не удалось проверить. Частичное покрытие показано отдельно; список найденных ссылок тоже может быть неполным.',
        targetUsageDynamicTargetUsage:
            'Некоторые ID JavaScript/Blockly формируются во время выполнения (например, getState(prefix + name)). Динамический кандидат без конкретной цели остаётся неизвестным, поскольку фактический ID определить нельзя; для остальных элементов без точного совпадения отображается «Ссылка не найдена».',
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
        targetUsageReferenceCount: 'Количество найденных ссылок',
        targetUsageObjectConfiguration: 'Конфигурация объектов',
        targetUsageObjectScanIncomplete:
            'Проверка конфигурации объектов не завершена; некоторые совпадения могут отсутствовать.',
        targetUsageNoReferences: 'В проверенных источниках ссылки не найдены.',
        targetUsageStateListLimit:
            'Список состояний ограничен 2 000 элементами; подсчёты включают только возвращённые элементы.',
        findings: 'Результаты',
        history: 'История',
        profiles: 'Профили',
        start: 'Начать сканирование',
        scanning: 'Сканирование выполняется',
        lastScan: 'Последнее сканирование',
        coverage: 'Охват проверки',
        checked: 'Проверенные источники',
        partialSources: 'Источники с ограниченной проверкой',
        issues: 'Результаты',
        sources: 'Источники',
        recent: 'Последние результаты',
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
        checkedSources: 'проверенных источников',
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
        confirmRemoveAliasObject: 'Удалить весь этот объект псевдонима? Это действие нельзя отменить.',
        aliasObjectRemoving: 'Удаление объекта псевдонима…',
        aliasObjectSuccess: 'Объект псевдонима удалён. Запущено новое сканирование.',
        aliasObjectStale: 'Псевдоним или отчёт изменился. Обновите результат и повторите попытку.',
        aliasObjectFailure:
            'Не удалось удалить объект псевдонима. Возможно, он изменился. Обновите результат и повторите попытку.',
        aliasObjectForbidden:
            'Admin запретил удаление. Войдите под учётной записью администратора и повторите попытку.',
        aliasObjectOffline:
            'Нет связи с Admin или экземпляр Refcheck недоступен. Обновите Admin и проверьте, запущен ли Refcheck.',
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
            'Admin запретил сохранение. Войдите с учётной записью администратора и повторите попытку.',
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
        offline: 'Нет доступных экземпляров Refcheck. Выберите или запустите экземпляр в ioBroker Admin.',
        acl: 'Доступ запрещён. Включите аутентификацию в ioBroker Admin и войдите как администратор.',
        failed: 'Запрос не выполнен. Повторите попытку.',
        loading: 'Загрузка Refcheck…',
        started: 'Сканирование запущено.',
        already: 'Сканирование уже выполняется.',
        since: 'Начато',
        duration: 'Длительность',
        new: 'новых',
        resolved: 'устранено',
        historyEmpty: 'Завершённые сканирования появятся здесь.',
        profilesEmpty: 'Информация о профилях недоступна.',
        builtIn: 'Встроенные источники',
        automatic: 'Автоматически обнаруженные профили адаптеров',
        automaticProfilesEmpty: 'Ни один установленный адаптер не предоставляет профиль Refcheck.',
        custom: 'Пользовательские профили',
        profileImport: 'Импортировать профиль',
        exportProfile: 'Экспортировать профиль',
        profileError: 'Не удалось импортировать профиль.',
        enabled: 'Включено',
        disabled: 'Отключено',
        settings: 'Выберите экземпляр',
        disabledInstance: 'Отключён',
        noFindings: 'В этом отчёте нет результатов.',
        scanError: 'При последнем сканировании произошла ошибка.',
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
        aliasTarget: 'Цель псевдонима',
        openScriptObject: 'Открыть объект скрипта в Admin',
        openScriptsTab: 'Открыть вкладку скриптов JavaScript в Admin',
        openYahkaSettings: 'Открыть настройки Yahka в Admin',
        openSourceSettings: 'Открыть настройки источника в Admin',
        openFindingObject: 'Открыть объект с проблемой в Admin',
        close: 'Закрыть',
        openFinding: 'Открыть подробности',
        loadingMore: 'Загрузка…',
        allLoaded: 'Все результаты загружены',
        selected: 'Выбранный экземпляр',
        problem: 'Состояние службы',
        durationSeconds: 'с',
        importOk: 'Профиль импортирован.',
        ignoreFailure: 'Не удалось изменить статус игнорирования.',
        exportFailure: 'Не удалось завершить экспорт: результаты сканирования изменились или произошла ошибка запроса.',
        unknown: 'Неизвестно',
    },
    pt: {
        title: 'Verificação de referências',
        subtitle: 'Encontre e acompanhe referências quebradas em todo o seu sistema ioBroker.',
        dashboard: 'Visão geral',
        targetUsage: 'Pontos de dados personalizados não utilizados',
        targetUsageIntro:
            'Verifique IDs exatos de alias.0.* e 0_userdata.0.* nos valores common/native guardados dos objetos (incluindo membros enum), nos scripts JavaScript/Blockly analisados e nas configurações reconhecidas dos adaptadores. A lista de revisão distingue “Nenhuma referência encontrada” de “Desconhecido”: o primeiro significa que não há correspondência exata nos dados verificados, não que o ponto esteja confirmado como não utilizado; o segundo indica uma possível referência associada a este ponto de dados, mas não verificada. Use o filtro Referenciado para ver as correspondências encontradas. A cobertura parcial geral é mostrada separadamente. Verifica dados guardados, não o acesso em tempo de execução. Os resultados não são guardados.',
        targetUsageCheck: 'Verificar referências',
        targetUsageLoading: 'A verificar referências…',
        targetUsageAwaiting: 'Execute uma verificação para ver os objetos atuais e a localização das referências.',
        targetUsageIncomplete:
            'A cobertura geral é parcial. Sem correspondência exata, o item é mostrado como “Nenhuma referência encontrada”, não como confirmado sem uso. “Desconhecido” indica uma possível referência associada a este ponto de dados, mas não verificada. A cobertura parcial é mostrada separadamente; as referências listadas também podem estar incompletas.',
        targetUsageDynamicTargetUsage:
            'Alguns IDs JavaScript/Blockly são construídos durante a execução (por exemplo, getState(prefix + name)). Um candidato dinâmico sem destino concreto permanece desconhecido, pois o ID real não pode ser determinado; para os outros itens sem correspondência exata, aparece “Nenhuma referência encontrada”.',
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
        targetUsageReferenceCount: 'Número de referências encontradas',
        targetUsageObjectConfiguration: 'Configuração de objetos',
        targetUsageObjectScanIncomplete:
            'A verificação da configuração dos objetos está incompleta; podem faltar correspondências.',
        targetUsageNoReferences: 'Não foram encontradas referências nas fontes verificadas.',
        targetUsageStateListLimit:
            'A lista de estados foi limitada a 2.000 itens; as contagens incluem apenas os itens devolvidos.',
        findings: 'Resultados',
        history: 'Histórico',
        profiles: 'Perfis',
        start: 'Iniciar análise',
        scanning: 'Análise em curso',
        lastScan: 'Última análise',
        coverage: 'Cobertura',
        checked: 'Fontes verificadas',
        partialSources: 'Fontes com verificação limitada',
        issues: 'Resultados',
        sources: 'Fontes',
        recent: 'Resultados recentes',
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
        checkedSources: 'fontes verificadas',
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
        confirmRemoveAliasObject: 'Eliminar todo este objeto de alias? Esta ação não pode ser anulada.',
        aliasObjectRemoving: 'A eliminar objeto de alias…',
        aliasObjectSuccess: 'Objeto de alias eliminado. Foi iniciada uma nova análise.',
        aliasObjectStale: 'O alias ou o relatório foi alterado. Atualize o resultado e tente novamente.',
        aliasObjectFailure:
            'Não foi possível eliminar o objeto de alias. Pode ter sido alterado; atualize o resultado e tente novamente.',
        aliasObjectForbidden:
            'O Admin recusou a eliminação. Inicie sessão com uma conta de administrador e tente novamente.',
        aliasObjectOffline:
            'A ligação ao Admin ou a instância Refcheck não está disponível. Atualize o Admin e confirme que o Refcheck está em execução.',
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
            'O Admin recusou a gravação. Inicie sessão com uma conta de administrador e tente novamente.',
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
        offline: 'Não está disponível nenhuma instância Refcheck. Selecione ou inicie uma instância no ioBroker Admin.',
        acl: 'Acesso negado. Ative a autenticação no ioBroker Admin e inicie sessão como administrador.',
        failed: 'O pedido falhou. Tente novamente.',
        loading: 'A carregar Refcheck…',
        started: 'Análise iniciada.',
        already: 'Já existe uma análise em curso.',
        since: 'Iniciada',
        duration: 'Duração',
        new: 'novos',
        resolved: 'resolvidos',
        historyEmpty: 'As análises concluídas serão apresentadas aqui.',
        profilesEmpty: 'Não estão disponíveis informações sobre perfis.',
        builtIn: 'Fontes integradas',
        automatic: 'Perfis de adaptador detetados automaticamente',
        automaticProfilesEmpty: 'Nenhum adaptador instalado fornece um perfil Refcheck.',
        custom: 'Perfis personalizados',
        profileImport: 'Importar perfil',
        exportProfile: 'Exportar perfil',
        profileError: 'Não foi possível importar o perfil.',
        enabled: 'Ativado',
        disabled: 'Desativado',
        settings: 'Escolher uma instância',
        disabledInstance: 'Desativada',
        noFindings: 'Não há resultados neste relatório.',
        scanError: 'A última análise comunicou um erro.',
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
        aliasTarget: 'Destino do alias',
        openScriptObject: 'Abrir objeto do script no Admin',
        openScriptsTab: 'Abrir a aba de scripts JavaScript no Admin',
        openYahkaSettings: 'Abrir configurações do Yahka no Admin',
        openSourceSettings: 'Abrir configurações da origem no Admin',
        openFindingObject: 'Abrir o objeto do problema no Admin',
        close: 'Fechar',
        openFinding: 'Abrir detalhes',
        loadingMore: 'A carregar mais…',
        allLoaded: 'Todos os resultados foram carregados',
        selected: 'Instância selecionada',
        problem: 'Estado do serviço',
        durationSeconds: 's',
        importOk: 'Perfil importado.',
        ignoreFailure: 'Não foi possível atualizar o estado de ignorado.',
        exportFailure:
            'Não foi possível concluir a exportação porque os resultados da análise foram alterados ou ocorreu uma falha no pedido.',
        unknown: 'Desconhecido',
    },
    nl: {
        title: 'Referentiecontrole',
        subtitle: 'Vind en volg defecte verwijzingen in uw ioBroker-systeem.',
        dashboard: 'Overzicht',
        targetUsage: 'Ongebruikte aangepaste gegevenspunten',
        targetUsageIntro:
            'Controleer exacte ID’s onder alias.0.* en 0_userdata.0.* in opgeslagen common-/native-waarden van objecten (inclusief enumleden), gescande JavaScript-/Blockly-scripts en herkende adapterconfiguraties. De standaardlijst onderscheidt “Geen verwijzing gevonden” van “Onbekend”: het eerste betekent dat er geen exacte overeenkomst in de gecontroleerde gegevens is, niet dat het datapunt bevestigd ongebruikt is; het tweede duidt op een mogelijke verwijzing naar dit datapunt die niet kon worden bevestigd. Gebruik de filter Gevonden om treffers te bekijken. De totale gedeeltelijke dekking wordt apart getoond. Dit controleert opgeslagen gegevens, geen runtimegebruik. Resultaten worden niet opgeslagen.',
        targetUsageCheck: 'Referenties controleren',
        targetUsageLoading: 'Referenties controleren…',
        targetUsageAwaiting: 'Start een controle om de huidige objecten en locaties van verwijzingen te bekijken.',
        targetUsageIncomplete:
            'De totale dekking is gedeeltelijk. Zonder exacte overeenkomst wordt “Geen verwijzing gevonden” getoond, niet bevestigd ongebruikt. “Onbekend” duidt op een mogelijke verwijzing naar dit datapunt die niet kon worden bevestigd. Gedeeltelijke dekking wordt apart getoond; ook de getoonde verwijzingen kunnen onvolledig zijn.',
        targetUsageDynamicTargetUsage:
            'Sommige JavaScript-/Blockly-ID’s worden tijdens runtime samengesteld (bijvoorbeeld getState(prefix + name)). Een dynamische kandidaat zonder concreet doel blijft onbekend omdat de werkelijke ID niet kan worden bepaald; bij andere items zonder exacte overeenkomst wordt “Geen verwijzing gevonden” getoond.',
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
        targetUsageReferenceCount: 'Aantal gevonden verwijzingen',
        targetUsageObjectConfiguration: 'Objectconfiguratie',
        targetUsageObjectScanIncomplete:
            'De controle van objectconfiguratie is onvolledig; sommige treffers kunnen ontbreken.',
        targetUsageNoReferences: 'Er zijn geen verwijzingen gevonden in de gecontroleerde bronnen.',
        targetUsageStateListLimit:
            'De lijst met statusobjecten is beperkt tot 2.000 items; de telling omvat alleen geretourneerde items.',
        findings: 'Bevindingen',
        history: 'Geschiedenis',
        profiles: 'Profielen',
        start: 'Scan starten',
        scanning: 'Scan wordt uitgevoerd',
        lastScan: 'Laatste scan',
        coverage: 'Dekking',
        checked: 'Gecontroleerde bronnen',
        partialSources: 'Beperkt gecontroleerde bronnen',
        issues: 'Bevindingen',
        sources: 'Bronnen',
        recent: 'Recente bevindingen',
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
        checkedSources: 'bronnen gecontroleerd',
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
        confirmRemoveAliasObject: 'Dit volledige aliasobject verwijderen? Dit kan niet ongedaan worden gemaakt.',
        aliasObjectRemoving: 'Aliasobject verwijderen…',
        aliasObjectSuccess: 'Aliasobject verwijderd. Er is een nieuwe scan gestart.',
        aliasObjectStale: 'Het alias of rapport is gewijzigd. Vernieuw de bevinding en probeer het opnieuw.',
        aliasObjectFailure:
            'Het aliasobject kan niet worden verwijderd. Het is mogelijk gewijzigd; vernieuw de bevinding en probeer het opnieuw.',
        aliasObjectForbidden:
            'Admin heeft de verwijdering geweigerd. Meld u aan met een beheerdersaccount en probeer het opnieuw.',
        aliasObjectOffline:
            'De Admin-verbinding of de Refcheck-instantie is niet beschikbaar. Vernieuw Admin en controleer of Refcheck actief is.',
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
            'Admin heeft het opslaan geweigerd. Meld u aan met een beheerdersaccount en probeer het opnieuw.',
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
        offline: 'Er is geen Refcheck-instantie beschikbaar. Selecteer of start een instantie in ioBroker Admin.',
        acl: 'Toegang geweigerd. Schakel authenticatie in ioBroker Admin in en meld u aan als beheerder.',
        failed: 'Verzoek mislukt. Probeer het opnieuw.',
        loading: 'Refcheck laden…',
        started: 'Scan gestart.',
        already: 'Er wordt al een scan uitgevoerd.',
        since: 'Gestart',
        duration: 'Duur',
        new: 'nieuw',
        resolved: 'opgelost',
        historyEmpty: 'Voltooide scans verschijnen hier.',
        profilesEmpty: 'Er is geen profielinformatie beschikbaar.',
        builtIn: 'Ingebouwde bronnen',
        automatic: 'Automatisch gevonden adapterprofielen',
        automaticProfilesEmpty: 'Geen geïnstalleerde adapters leveren een Refcheck-profiel.',
        custom: 'Aangepaste profielen',
        profileImport: 'Profiel importeren',
        exportProfile: 'Profiel exporteren',
        profileError: 'Het profiel kon niet worden geïmporteerd.',
        enabled: 'Ingeschakeld',
        disabled: 'Uitgeschakeld',
        settings: 'Een instantie kiezen',
        disabledInstance: 'Uitgeschakeld',
        noFindings: 'Geen bevindingen in dit rapport.',
        scanError: 'De laatste scan heeft een fout gemeld.',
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
        aliasTarget: 'Aliasdoel',
        openScriptObject: 'Scriptobject openen in Admin',
        openScriptsTab: 'JavaScript-scripttab openen in Admin',
        openYahkaSettings: 'Yahka-instellingen openen in Admin',
        openSourceSettings: 'Broninstellingen openen in Admin',
        openFindingObject: 'Object met probleem openen in Admin',
        close: 'Sluiten',
        openFinding: 'Details openen',
        loadingMore: 'Meer laden…',
        allLoaded: 'Alle bevindingen geladen',
        selected: 'Geselecteerde instantie',
        problem: 'Servicestatus',
        durationSeconds: 's',
        importOk: 'Profiel geïmporteerd.',
        ignoreFailure: 'De negeerstatus kon niet worden bijgewerkt.',
        exportFailure:
            'De export kon niet worden voltooid omdat de scanresultaten zijn gewijzigd of een verzoek is mislukt.',
        unknown: 'Onbekend',
    },
    fr: {
        title: 'Vérification des références',
        subtitle: 'Repérez et suivez les références rompues dans votre installation ioBroker.',
        dashboard: 'Vue d’ensemble',
        targetUsage: 'Points de données personnalisés inutilisés',
        targetUsageIntro:
            'Vérifiez les ID exacts sous alias.0.* et 0_userdata.0.* dans les valeurs common/native des objets enregistrés (y compris les membres enum), les scripts JavaScript/Blockly analysés et les configurations reconnues des adaptateurs. La liste distingue « Aucune référence trouvée » de « Inconnu » : le premier signifie qu’aucune correspondance exacte n’a été trouvée dans les données inspectées, pas que le point est confirmé inutilisé ; le second indique une référence possible associée à ce point de données, mais non vérifiée. Utilisez le filtre Référencé pour voir les correspondances trouvées. La couverture globale partielle est indiquée séparément. Les données enregistrées sont vérifiées, pas l’accès à l’exécution. Les résultats ne sont pas sauvegardés.',
        targetUsageCheck: 'Vérifier les références',
        targetUsageLoading: 'Vérification des références…',
        targetUsageAwaiting:
            'Lancez une vérification pour afficher les objets actuels et les emplacements des références.',
        targetUsageIncomplete:
            'La couverture globale est partielle. Sans correspondance exacte, l’élément est affiché comme « Aucune référence trouvée », et non comme confirmé inutilisé. « Inconnu » indique une référence possible associée à ce point de données, mais non vérifiée. La couverture partielle est indiquée séparément ; les correspondances affichées peuvent aussi être incomplètes.',
        targetUsageDynamicTargetUsage:
            'Certaines cibles JavaScript/Blockly sont construites à l’exécution (par exemple getState(prefix + name)). Un candidat dynamique sans cible concrète reste inconnu, car son ID réel ne peut pas être déterminé ; les autres éléments sans correspondance exacte affichent « Aucune référence trouvée ».',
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
        targetUsageReferenceCount: 'Nombre de références trouvées',
        targetUsageObjectConfiguration: 'Configuration d’objet',
        targetUsageObjectScanIncomplete:
            'La vérification de la configuration des objets est incomplète ; certaines correspondances peuvent manquer.',
        targetUsageNoReferences: 'Aucune référence n’a été trouvée dans les sources vérifiées.',
        targetUsageStateListLimit:
            'La liste des états a été limitée à 2 000 éléments ; les décomptes ne portent que sur les éléments renvoyés.',
        findings: 'Résultats',
        history: 'Historique',
        profiles: 'Profils',
        start: 'Lancer l’analyse',
        scanning: 'Analyse en cours',
        lastScan: 'Dernière analyse',
        coverage: 'Couverture',
        checked: 'Sources vérifiées',
        partialSources: 'Sources vérifiées partiellement',
        issues: 'Résultats',
        sources: 'Sources',
        recent: 'Résultats récents',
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
        checkedSources: 'sources vérifiées',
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
        confirmRemoveAliasObject: 'Supprimer cet objet alias dans son intégralité ? Cette action est irréversible.',
        aliasObjectRemoving: 'Suppression de l’objet alias…',
        aliasObjectSuccess: 'Objet alias supprimé. Une nouvelle analyse a démarré.',
        aliasObjectStale: 'L’alias ou le rapport a changé. Actualisez le constat et réessayez.',
        aliasObjectFailure:
            'Impossible de supprimer l’objet alias. Il a peut-être changé ; actualisez le constat et réessayez.',
        aliasObjectForbidden:
            'Admin a refusé la suppression. Connectez-vous avec un compte administrateur et réessayez.',
        aliasObjectOffline:
            'La connexion Admin ou l’instance Refcheck est indisponible. Actualisez Admin et vérifiez que Refcheck est actif.',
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
            'Admin a refusé l’enregistrement. Connectez-vous avec un compte administrateur et réessayez.',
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
        offline:
            'Aucune instance Refcheck n’est disponible. Sélectionnez ou démarrez une instance dans ioBroker Admin.',
        acl: 'Accès refusé. Activez l’authentification dans ioBroker Admin et connectez-vous en tant qu’administrateur.',
        failed: 'La requête a échoué. Veuillez réessayer.',
        loading: 'Chargement de Refcheck…',
        started: 'Analyse lancée.',
        already: 'Une analyse est déjà en cours.',
        since: 'Démarrée',
        duration: 'Durée',
        new: 'nouveaux',
        resolved: 'résolus',
        historyEmpty: 'Les analyses terminées apparaîtront ici.',
        profilesEmpty: 'Aucune information sur les profils n’est disponible.',
        builtIn: 'Sources intégrées',
        automatic: 'Profils d’adaptateur détectés automatiquement',
        automaticProfilesEmpty: 'Aucun adaptateur installé ne fournit de profil Refcheck.',
        custom: 'Profils personnalisés',
        profileImport: 'Importer un profil',
        exportProfile: 'Exporter le profil',
        profileError: 'Impossible d’importer le profil.',
        enabled: 'Activé',
        disabled: 'Désactivé',
        settings: 'Choisir une instance',
        disabledInstance: 'Désactivée',
        noFindings: 'Aucun résultat dans ce rapport.',
        scanError: 'La dernière analyse a signalé une erreur.',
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
        aliasTarget: 'Cible de l’alias',
        openScriptObject: 'Ouvrir l’objet script dans Admin',
        openScriptsTab: 'Ouvrir l’onglet des scripts JavaScript dans Admin',
        openYahkaSettings: 'Ouvrir les paramètres Yahka dans Admin',
        openSourceSettings: 'Ouvrir les paramètres de la source dans Admin',
        openFindingObject: 'Ouvrir l’objet concerné dans Admin',
        close: 'Fermer',
        openFinding: 'Ouvrir les détails',
        loadingMore: 'Chargement…',
        allLoaded: 'Tous les résultats sont chargés',
        selected: 'Instance sélectionnée',
        problem: 'État du service',
        durationSeconds: 's',
        importOk: 'Profil importé.',
        ignoreFailure: 'Impossible de modifier l’état d’ignorance.',
        exportFailure:
            'L’export n’a pas pu aboutir, car les résultats de l’analyse ont changé ou une requête a échoué.',
        unknown: 'Inconnu',
    },
    it: {
        title: 'Controllo dei riferimenti',
        subtitle: 'Trova e segui i riferimenti interrotti nel tuo sistema ioBroker.',
        dashboard: 'Panoramica',
        targetUsage: 'Punti dati personalizzati non utilizzati',
        targetUsageIntro:
            'Verifica gli ID esatti in alias.0.* e 0_userdata.0.* nei valori common/native salvati degli oggetti (inclusi i membri enum), negli script JavaScript/Blockly analizzati e nelle configurazioni riconosciute degli adattatori. L’elenco distingue “Nessun riferimento trovato” da “Sconosciuto”: il primo indica che non è stata trovata una corrispondenza esatta nei dati controllati, non che il punto sia confermato come inutilizzato; il secondo indica un possibile riferimento associato a questo punto dati, ma non verificato. Usa il filtro Referenziato per visualizzare le corrispondenze trovate. La copertura parziale complessiva è mostrata separatamente. Vengono controllati i dati salvati, non l’accesso in esecuzione. I risultati non vengono salvati.',
        targetUsageCheck: 'Verifica i riferimenti',
        targetUsageLoading: 'Verifica dei riferimenti…',
        targetUsageAwaiting: 'Avvia una verifica per vedere gli oggetti correnti e le posizioni dei riferimenti.',
        targetUsageIncomplete:
            'La copertura complessiva è parziale. Senza una corrispondenza esatta, l’elemento è mostrato come “Nessun riferimento trovato”, non come confermato inutilizzato. “Sconosciuto” indica un possibile riferimento associato a questo punto dati, ma non verificato. La copertura parziale è mostrata separatamente; anche i riferimenti elencati potrebbero essere incompleti.',
        targetUsageDynamicTargetUsage:
            'Alcuni ID JavaScript/Blockly sono composti durante l’esecuzione (ad esempio getState(prefix + name)). Un candidato dinamico senza destinazione concreta resta sconosciuto, perché non è possibile determinare l’ID effettivo; per gli altri elementi senza corrispondenza esatta viene mostrato “Nessun riferimento trovato”.',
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
        targetUsageReferenceCount: 'Numero di riferimenti trovati',
        targetUsageObjectConfiguration: 'Configurazione oggetto',
        targetUsageObjectScanIncomplete:
            'La verifica della configurazione degli oggetti è incompleta; potrebbero mancare alcune corrispondenze.',
        targetUsageNoReferences: 'Nessun riferimento trovato nelle fonti controllate.',
        targetUsageStateListLimit:
            'L’elenco degli stati è limitato a 2.000 elementi; i conteggi includono solo gli elementi restituiti.',
        findings: 'Risultati',
        history: 'Cronologia',
        profiles: 'Profili',
        start: 'Avvia scansione',
        scanning: 'Scansione in corso',
        lastScan: 'Ultima scansione',
        coverage: 'Copertura',
        checked: 'Origini controllate',
        partialSources: 'Origini controllate parzialmente',
        issues: 'Risultati',
        sources: 'Origini',
        recent: 'Risultati recenti',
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
        checkedSources: 'origini controllate',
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
        confirmRemoveAliasObject: 'Eliminare l’intero oggetto alias? Questa operazione non può essere annullata.',
        aliasObjectRemoving: 'Eliminazione dell’oggetto alias…',
        aliasObjectSuccess: 'Oggetto alias eliminato. È stata avviata una nuova scansione.',
        aliasObjectStale: 'L’alias o il rapporto è cambiato. Aggiorna il rilievo e riprova.',
        aliasObjectFailure:
            'Impossibile eliminare l’oggetto alias. Potrebbe essere cambiato; aggiorna il rilievo e riprova.',
        aliasObjectForbidden: 'Admin ha rifiutato l’eliminazione. Accedi con un account amministratore e riprova.',
        aliasObjectOffline:
            'La connessione Admin o l’istanza Refcheck non è disponibile. Aggiorna Admin e verifica che Refcheck sia in esecuzione.',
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
        aliasRepairForbidden: 'Admin ha rifiutato il salvataggio. Accedi con un account amministratore e riprova.',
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
        offline: 'Nessuna istanza Refcheck disponibile. Seleziona o avvia un’istanza in ioBroker Admin.',
        acl: 'Accesso negato. Attiva l’autenticazione in ioBroker Admin e accedi come amministratore.',
        failed: 'Richiesta non riuscita. Riprova.',
        loading: 'Caricamento di Refcheck…',
        started: 'Scansione avviata.',
        already: 'È già in corso una scansione.',
        since: 'Avviata',
        duration: 'Durata',
        new: 'nuovi',
        resolved: 'risolti',
        historyEmpty: 'Le scansioni completate appariranno qui.',
        profilesEmpty: 'Nessuna informazione sui profili disponibile.',
        builtIn: 'Origini integrate',
        automatic: 'Profili degli adattatori rilevati automaticamente',
        automaticProfilesEmpty: 'Nessun adattatore installato fornisce un profilo Refcheck.',
        custom: 'Profili personalizzati',
        profileImport: 'Importa profilo',
        exportProfile: 'Esporta profilo',
        profileError: 'Impossibile importare il profilo.',
        enabled: 'Abilitato',
        disabled: 'Disabilitato',
        settings: 'Scegli un’istanza',
        disabledInstance: 'Disabilitata',
        noFindings: 'Nessun risultato in questo rapporto.',
        scanError: 'L’ultima scansione ha segnalato un errore.',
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
        aliasTarget: 'Destinazione alias',
        openScriptObject: 'Apri l’oggetto script in Admin',
        openScriptsTab: 'Apri la scheda degli script JavaScript in Admin',
        openYahkaSettings: 'Apri le impostazioni Yahka in Admin',
        openSourceSettings: 'Apri le impostazioni della sorgente in Admin',
        openFindingObject: 'Apri l’oggetto del riscontro in Admin',
        close: 'Chiudi',
        openFinding: 'Apri dettagli',
        loadingMore: 'Caricamento di altri risultati…',
        allLoaded: 'Tutti i risultati sono stati caricati',
        selected: 'Istanza selezionata',
        problem: 'Stato del servizio',
        durationSeconds: 's',
        importOk: 'Profilo importato.',
        ignoreFailure: 'Impossibile aggiornare lo stato di ignoramento.',
        exportFailure:
            'Impossibile completare l’esportazione perché i risultati della scansione sono cambiati o una richiesta non è riuscita.',
        unknown: 'Sconosciuto',
    },
    es: {
        title: 'Comprobación de referencias',
        subtitle: 'Encuentra y sigue las referencias rotas en todo tu sistema ioBroker.',
        dashboard: 'Resumen',
        targetUsage: 'Puntos de datos personalizados sin usar',
        targetUsageIntro:
            'Comprueba los ID exactos de alias.0.* y 0_userdata.0.* en los valores common/native guardados de los objetos (incluidos los miembros enum), en scripts JavaScript/Blockly analizados y en configuraciones reconocidas de adaptadores. La lista distingue «No se encontró ninguna referencia» de «Desconocido»: lo primero significa que no hay una coincidencia exacta en los datos revisados, no que se confirme que el punto no se usa; lo segundo indica una posible referencia asociada a este punto de datos, pero no verificada. Usa el filtro Referenciado para ver las coincidencias encontradas. La cobertura parcial general se muestra por separado. Se comprueban datos guardados, no el acceso en tiempo de ejecución. Los resultados no se guardan.',
        targetUsageCheck: 'Comprobar referencias',
        targetUsageLoading: 'Comprobando referencias…',
        targetUsageAwaiting:
            'Ejecuta una comprobación para ver los objetos actuales y las ubicaciones de las referencias.',
        targetUsageIncomplete:
            'La cobertura general es parcial. Si no hay una coincidencia exacta, se muestra «No se encontró ninguna referencia», no como confirmado sin uso. «Desconocido» indica una posible referencia asociada a este punto de datos, pero no verificada. La cobertura parcial se muestra por separado; las referencias mostradas también pueden estar incompletas.',
        targetUsageDynamicTargetUsage:
            'Algunos ID de JavaScript/Blockly se construyen durante la ejecución (por ejemplo, getState(prefix + name)). Un candidato dinámico sin destino concreto sigue siendo desconocido porque no se puede determinar el ID real; para los demás elementos sin coincidencia exacta se muestra «No se encontró ninguna referencia».',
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
        targetUsageReferenceCount: 'Número de referencias encontradas',
        targetUsageObjectConfiguration: 'Configuración de objeto',
        targetUsageObjectScanIncomplete:
            'La comprobación de la configuración de objetos está incompleta; podrían faltar coincidencias.',
        targetUsageNoReferences: 'No se encontraron referencias en las fuentes revisadas.',
        targetUsageStateListLimit:
            'La lista de estados se limitó a 2.000 elementos; los recuentos incluyen solo los elementos devueltos.',
        findings: 'Resultados',
        history: 'Historial',
        profiles: 'Perfiles',
        start: 'Iniciar análisis',
        scanning: 'Análisis en curso',
        lastScan: 'Último análisis',
        coverage: 'Cobertura',
        checked: 'Fuentes comprobadas',
        partialSources: 'Fuentes con comprobación limitada',
        issues: 'Resultados',
        sources: 'Fuentes',
        recent: 'Resultados recientes',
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
        checkedSources: 'fuentes comprobadas',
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
        confirmRemoveAliasObject: '¿Eliminar todo este objeto de alias? Esta acción no se puede deshacer.',
        aliasObjectRemoving: 'Eliminando objeto de alias…',
        aliasObjectSuccess: 'Objeto de alias eliminado. Se ha iniciado un nuevo análisis.',
        aliasObjectStale: 'El alias o el informe ha cambiado. Actualiza el hallazgo e inténtalo de nuevo.',
        aliasObjectFailure:
            'No se pudo eliminar el objeto de alias. Puede haber cambiado; actualiza el hallazgo e inténtalo de nuevo.',
        aliasObjectForbidden:
            'Admin ha rechazado la eliminación. Inicia sesión con una cuenta de administrador e inténtalo de nuevo.',
        aliasObjectOffline:
            'La conexión con Admin o la instancia de Refcheck no está disponible. Actualiza Admin y confirma que Refcheck está en ejecución.',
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
            'Admin ha denegado el guardado. Inicia sesión con una cuenta de administrador e inténtalo de nuevo.',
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
        offline: 'No hay ninguna instancia Refcheck disponible. Selecciona o inicia una instancia en ioBroker Admin.',
        acl: 'Acceso denegado. Activa la autenticación en ioBroker Admin e inicia sesión como administrador.',
        failed: 'La solicitud ha fallado. Inténtalo de nuevo.',
        loading: 'Cargando Refcheck…',
        started: 'Análisis iniciado.',
        already: 'Ya hay un análisis en curso.',
        since: 'Iniciado',
        duration: 'Duración',
        new: 'nuevos',
        resolved: 'resueltos',
        historyEmpty: 'Los análisis completados aparecerán aquí.',
        profilesEmpty: 'No hay información de perfiles disponible.',
        builtIn: 'Fuentes integradas',
        automatic: 'Perfiles de adaptador detectados automáticamente',
        automaticProfilesEmpty: 'Ningún adaptador instalado proporciona un perfil de Refcheck.',
        custom: 'Perfiles personalizados',
        profileImport: 'Importar perfil',
        exportProfile: 'Exportar perfil',
        profileError: 'No se pudo importar el perfil.',
        enabled: 'Activado',
        disabled: 'Desactivado',
        settings: 'Elegir una instancia',
        disabledInstance: 'Desactivada',
        noFindings: 'No hay resultados en este informe.',
        scanError: 'El último análisis notificó un error.',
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
        aliasTarget: 'Destino del alias',
        openScriptObject: 'Abrir el objeto del script en Admin',
        openScriptsTab: 'Abrir la pestaña de scripts JavaScript en Admin',
        openYahkaSettings: 'Abrir los ajustes de Yahka en Admin',
        openSourceSettings: 'Abrir los ajustes del origen en Admin',
        openFindingObject: 'Abrir el objeto del hallazgo en Admin',
        close: 'Cerrar',
        openFinding: 'Abrir detalles',
        loadingMore: 'Cargando más…',
        allLoaded: 'Se han cargado todos los resultados',
        selected: 'Instancia seleccionada',
        problem: 'Estado del servicio',
        durationSeconds: 's',
        importOk: 'Perfil importado.',
        ignoreFailure: 'No se pudo actualizar el estado de ignorado.',
        exportFailure:
            'No se pudo completar la exportación porque cambiaron los resultados del análisis o falló una solicitud.',
        unknown: 'Desconocido',
    },
    pl: {
        title: 'Kontrola odwołań',
        subtitle: 'Znajdź i śledź błędne odwołania w całym systemie ioBroker.',
        dashboard: 'Przegląd',
        targetUsage: 'Nieużywane niestandardowe punkty danych',
        targetUsageIntro:
            'Sprawdź dokładne identyfikatory z alias.0.* i 0_userdata.0.* w zapisanych wartościach common/native obiektów (w tym członkach enum), skanowanych skryptach JavaScript/Blockly oraz rozpoznanych konfiguracjach adapterów. Lista rozróżnia „Nie znaleziono odwołania” i „Nieznany”: pierwsze oznacza brak dokładnego dopasowania w sprawdzonych danych, a nie potwierdzenie, że punkt jest nieużywany; drugie oznacza możliwe odwołanie powiązane z tym punktem danych, którego nie udało się potwierdzić. Filtr Używane pokazuje znalezione odwołania. Ogólne częściowe pokrycie jest pokazywane osobno. Sprawdzane są zapisane dane, nie dostęp w czasie działania. Wyniki nie są zapisywane.',
        targetUsageCheck: 'Sprawdź odwołania',
        targetUsageLoading: 'Sprawdzanie odwołań…',
        targetUsageAwaiting: 'Uruchom sprawdzanie, aby zobaczyć bieżące obiekty i lokalizacje odwołań.',
        targetUsageIncomplete:
            'Ogólne pokrycie jest częściowe. Bez dokładnego dopasowania wyświetlany jest komunikat „Nie znaleziono odwołania”, a nie potwierdzenie braku użycia. Status „Nieznany” oznacza możliwe odwołanie powiązane z tym punktem danych, którego nie udało się potwierdzić. Częściowe pokrycie jest pokazywane osobno; lista znalezionych odwołań też może być niepełna.',
        targetUsageDynamicTargetUsage:
            'Niektóre identyfikatory JavaScript/Blockly są składane w czasie działania (np. getState(prefix + name)). Dynamiczny kandydat bez konkretnego celu pozostaje nieznany, ponieważ nie można ustalić rzeczywistego ID; dla pozostałych elementów bez dokładnego dopasowania wyświetlany jest komunikat „Nie znaleziono odwołania”.',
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
        targetUsageReferenceCount: 'Liczba znalezionych odwołań',
        targetUsageObjectConfiguration: 'Konfiguracja obiektu',
        targetUsageObjectScanIncomplete:
            'Sprawdzanie konfiguracji obiektów jest niepełne; niektóre odwołania mogą brakować.',
        targetUsageNoReferences: 'Nie znaleziono odwołań w sprawdzonych źródłach.',
        targetUsageStateListLimit:
            'Lista stanów została ograniczona do 2 000 pozycji; zliczenia obejmują tylko zwrócone pozycje.',
        findings: 'Wyniki',
        history: 'Historia',
        profiles: 'Profile',
        start: 'Rozpocznij skanowanie',
        scanning: 'Trwa skanowanie',
        lastScan: 'Ostatnie skanowanie',
        coverage: 'Zakres kontroli',
        checked: 'Sprawdzone źródła',
        partialSources: 'Źródła sprawdzone częściowo',
        issues: 'Wyniki',
        sources: 'Źródła',
        recent: 'Ostatnie wyniki',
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
        checkedSources: 'sprawdzonych źródeł',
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
        confirmRemoveAliasObject: 'Usunąć cały ten obiekt aliasu? Tej operacji nie można cofnąć.',
        aliasObjectRemoving: 'Usuwanie obiektu aliasu…',
        aliasObjectSuccess: 'Obiekt aliasu został usunięty. Rozpoczęto nowe skanowanie.',
        aliasObjectStale: 'Alias lub raport uległ zmianie. Odśwież wynik i spróbuj ponownie.',
        aliasObjectFailure: 'Nie udało się usunąć obiektu aliasu. Mógł ulec zmianie; odśwież wynik i spróbuj ponownie.',
        aliasObjectForbidden: 'Admin odmówił usunięcia. Zaloguj się na konto administratora i spróbuj ponownie.',
        aliasObjectOffline:
            'Połączenie z Admin lub instancja Refcheck są niedostępne. Odśwież Admin i sprawdź, czy Refcheck działa.',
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
        aliasRepairForbidden: 'Admin odmówił zapisu. Zaloguj się na konto administratora i spróbuj ponownie.',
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
        offline: 'Brak dostępnej instancji Refcheck. Wybierz lub uruchom instancję w ioBroker Admin.',
        acl: 'Odmowa dostępu. Włącz uwierzytelnianie w ioBroker Admin i zaloguj się jako administrator.',
        failed: 'Żądanie nie powiodło się. Spróbuj ponownie.',
        loading: 'Ładowanie Refcheck…',
        started: 'Rozpoczęto skanowanie.',
        already: 'Skanowanie jest już uruchomione.',
        since: 'Rozpoczęto',
        duration: 'Czas trwania',
        new: 'nowe',
        resolved: 'rozwiązane',
        historyEmpty: 'Tutaj pojawią się zakończone skanowania.',
        profilesEmpty: 'Informacje o profilach są niedostępne.',
        builtIn: 'Wbudowane źródła',
        automatic: 'Automatycznie wykryte profile adapterów',
        automaticProfilesEmpty: 'Żaden zainstalowany adapter nie udostępnia profilu Refcheck.',
        custom: 'Profile niestandardowe',
        profileImport: 'Importuj profil',
        exportProfile: 'Eksportuj profil',
        profileError: 'Nie udało się zaimportować profilu.',
        enabled: 'Włączony',
        disabled: 'Wyłączony',
        settings: 'Wybierz instancję',
        disabledInstance: 'Wyłączona',
        noFindings: 'W tym raporcie nie ma wyników.',
        scanError: 'Ostatnie skanowanie zgłosiło błąd.',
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
        aliasTarget: 'Cel aliasu',
        openScriptObject: 'Otwórz obiekt skryptu w Admin',
        openScriptsTab: 'Otwórz kartę skryptów JavaScript w Admin',
        openYahkaSettings: 'Otwórz ustawienia Yahka w Admin',
        openSourceSettings: 'Otwórz ustawienia źródła w Admin',
        openFindingObject: 'Otwórz obiekt problemu w Admin',
        close: 'Zamknij',
        openFinding: 'Otwórz szczegóły',
        loadingMore: 'Ładowanie kolejnych…',
        allLoaded: 'Wszystkie wyniki zostały załadowane',
        selected: 'Wybrana instancja',
        problem: 'Stan usługi',
        durationSeconds: 's',
        importOk: 'Zaimportowano profil.',
        ignoreFailure: 'Nie udało się zmienić stanu ignorowania.',
        exportFailure:
            'Nie udało się ukończyć eksportu, ponieważ wyniki skanowania uległy zmianie lub żądanie zakończyło się niepowodzeniem.',
        unknown: 'Nieznany',
    },
    uk: {
        title: 'Перевірка посилань',
        subtitle: 'Знаходьте й відстежуйте пошкоджені посилання у вашій системі ioBroker.',
        dashboard: 'Огляд',
        targetUsage: 'Невикористовувані користувацькі точки даних',
        targetUsageIntro:
            'Перевірте точні ID з alias.0.* і 0_userdata.0.* у збережених значеннях common/native об’єктів (зокрема членах enum), сканованих скриптах JavaScript/Blockly та розпізнаних конфігураціях адаптерів. Список розрізняє «Посилання не знайдено» та «Невідомо»: перше означає, що в перевірених даних немає точного збігу, а не підтверджену відсутність використання; друге позначає можливе посилання на цей об’єкт, яке не вдалося перевірити. Фільтр «Використовується» показує знайдені посилання. Загальне часткове охоплення показується окремо. Перевіряються збережені дані, а не доступ під час виконання. Результати не зберігаються.',
        targetUsageCheck: 'Перевірити посилання',
        targetUsageLoading: 'Перевірка посилань…',
        targetUsageAwaiting: 'Запустіть перевірку, щоб переглянути поточні об’єкти та розташування посилань.',
        targetUsageIncomplete:
            'Загальне охоплення часткове. За відсутності точного збігу показується «Посилання не знайдено», а не підтвердження, що об’єкт не використовується. «Невідомо» позначає можливе посилання на цей об’єкт, яке не вдалося перевірити. Часткове охоплення показується окремо; список знайдених посилань також може бути неповним.',
        targetUsageDynamicTargetUsage:
            'Деякі ID JavaScript/Blockly формуються під час виконання (наприклад, getState(prefix + name)). Динамічний кандидат без конкретної цілі залишається невідомим, оскільки фактичний ID визначити неможливо; для інших об’єктів без точного збігу показується «Посилання не знайдено».',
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
        targetUsageReferenceCount: 'Кількість знайдених посилань',
        targetUsageObjectConfiguration: 'Конфігурація об’єкта',
        targetUsageObjectScanIncomplete: 'Перевірка конфігурації об’єктів неповна; деякі збіги можуть бути відсутні.',
        targetUsageNoReferences: 'У перевірених джерелах посилань не знайдено.',
        targetUsageStateListLimit:
            'Список станів обмежено 2 000 елементами; підрахунки охоплюють лише повернуті елементи.',
        findings: 'Результати',
        history: 'Історія',
        profiles: 'Профілі',
        start: 'Почати сканування',
        scanning: 'Триває сканування',
        lastScan: 'Останнє сканування',
        coverage: 'Охоплення',
        checked: 'Перевірені джерела',
        partialSources: 'Джерела з обмеженою перевіркою',
        issues: 'Результати',
        sources: 'Джерела',
        recent: 'Останні результати',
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
        checkedSources: 'перевірених джерел',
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
        confirmRemoveAliasObject: 'Видалити весь цей об’єкт псевдоніма? Цю дію неможливо скасувати.',
        aliasObjectRemoving: 'Видалення об’єкта псевдоніма…',
        aliasObjectSuccess: 'Об’єкт псевдоніма видалено. Запущено нове сканування.',
        aliasObjectStale: 'Псевдонім або звіт змінився. Оновіть результат і спробуйте ще раз.',
        aliasObjectFailure:
            'Не вдалося видалити об’єкт псевдоніма. Можливо, він змінився; оновіть результат і спробуйте ще раз.',
        aliasObjectForbidden: 'Admin відмовив у видаленні. Увійдіть як адміністратор і спробуйте ще раз.',
        aliasObjectOffline:
            'З’єднання з Admin або екземпляр Refcheck недоступні. Оновіть Admin і перевірте, чи запущений Refcheck.',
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
            'Admin заборонив збереження. Увійдіть з обліковим записом адміністратора й повторіть спробу.',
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
        offline: 'Немає доступного екземпляра Refcheck. Виберіть або запустіть екземпляр в ioBroker Admin.',
        acl: 'Доступ заборонено. Увімкніть автентифікацію в ioBroker Admin і ввійдіть як адміністратор.',
        failed: 'Не вдалося виконати запит. Повторіть спробу.',
        loading: 'Завантаження Refcheck…',
        started: 'Сканування розпочато.',
        already: 'Сканування вже виконується.',
        since: 'Розпочато',
        duration: 'Тривалість',
        new: 'нових',
        resolved: 'усунуто',
        historyEmpty: 'Завершені сканування з’являться тут.',
        profilesEmpty: 'Інформація про профілі недоступна.',
        builtIn: 'Вбудовані джерела',
        automatic: 'Автоматично виявлені профілі адаптерів',
        automaticProfilesEmpty: 'Жоден установлений адаптер не надає профіль Refcheck.',
        custom: 'Власні профілі',
        profileImport: 'Імпортувати профіль',
        exportProfile: 'Експортувати профіль',
        profileError: 'Не вдалося імпортувати профіль.',
        enabled: 'Увімкнено',
        disabled: 'Вимкнено',
        settings: 'Виберіть екземпляр',
        disabledInstance: 'Вимкнено',
        noFindings: 'У цьому звіті немає результатів.',
        scanError: 'Під час останнього сканування сталася помилка.',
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
        aliasTarget: 'Ціль псевдоніма',
        openScriptObject: 'Відкрити об’єкт скрипту в Admin',
        openScriptsTab: 'Відкрити вкладку скриптів JavaScript в Admin',
        openYahkaSettings: 'Відкрити налаштування Yahka в Admin',
        openSourceSettings: 'Відкрити налаштування джерела в Admin',
        openFindingObject: 'Відкрити проблемний об’єкт в Admin',
        close: 'Закрити',
        openFinding: 'Відкрити подробиці',
        loadingMore: 'Завантаження…',
        allLoaded: 'Усі результати завантажено',
        selected: 'Вибраний екземпляр',
        problem: 'Стан служби',
        durationSeconds: 'с',
        importOk: 'Профіль імпортовано.',
        ignoreFailure: 'Не вдалося оновити стан ігнорування.',
        exportFailure: 'Не вдалося завершити експорт, оскільки результати сканування змінилися або стався збій запиту.',
        unknown: 'Невідомо',
    },
    'zh-cn': {
        title: '引用检查',
        subtitle: '查找并跟踪 ioBroker 系统中的失效引用。',
        dashboard: '概览',
        targetUsage: '未使用的自定义数据点',
        targetUsageIntro:
            '检查 alias.0.* 和 0_userdata.0.* 下的精确 ID 是否出现在对象已保存的 common/native 值（包括枚举成员）、已扫描的 JavaScript/Blockly 脚本或已识别的适配器配置中。默认列表区分“未找到引用”和“未知”：前者表示在已检查的数据中没有精确匹配，并不代表已确认未使用；后者表示与该数据点相关但尚未验证的可能引用。使用“已引用”筛选器查看找到的匹配项。总体覆盖不完整时会单独显示警告。检查的是保存的数据，而不是运行时访问。结果不会保存。',
        targetUsageCheck: '检查引用',
        targetUsageLoading: '正在检查引用…',
        targetUsageAwaiting: '运行检查以查看当前对象及引用位置。',
        targetUsageIncomplete:
            '总体覆盖不完整。没有精确匹配时显示“未找到引用”，而不是已确认未使用。“未知”表示与该数据点相关但尚未验证的可能引用。总体覆盖不完整时会单独显示警告；已列出的引用也可能不完整。',
        targetUsageDynamicTargetUsage:
            '部分 JavaScript/Blockly ID 在运行时生成（例如 getState(prefix + name)）。没有具体目标的动态候选仍标记为未知，因为无法确定实际 ID；其他没有精确匹配的对象显示“未找到引用”。',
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
        targetUsageReferenceCount: '已知引用数量',
        targetUsageObjectConfiguration: '对象配置',
        targetUsageObjectScanIncomplete: '对象配置检查未完成，可能遗漏部分匹配项。',
        targetUsageNoReferences: '在已检查的来源中未找到引用。',
        targetUsageStateListLimit: '状态列表最多返回 2,000 项；计数仅包含已返回的项目。',
        findings: '检查结果',
        history: '历史记录',
        profiles: '配置档案',
        start: '开始扫描',
        scanning: '正在扫描',
        lastScan: '上次扫描',
        coverage: '检查范围',
        checked: '已检查的来源',
        partialSources: '检查受限的来源',
        issues: '检查结果',
        sources: '来源',
        recent: '最近的结果',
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
        checkedSources: '个来源已检查',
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
        confirmRemoveAliasObject: '确定删除整个别名对象吗？此操作无法撤销。',
        aliasObjectRemoving: '正在删除别名对象…',
        aliasObjectSuccess: '别名对象已删除。已启动新的扫描。',
        aliasObjectStale: '别名或报告已更改。请刷新此问题并重试。',
        aliasObjectFailure: '无法删除别名对象。它可能已更改；请刷新此问题并重试。',
        aliasObjectForbidden: 'Admin 拒绝了删除操作。请使用管理员帐户登录后重试。',
        aliasObjectOffline: 'Admin 连接或 Refcheck 实例不可用。请刷新 Admin 并确认 Refcheck 正在运行。',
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
        aliasRepairForbidden: 'Admin 拒绝了保存操作。请使用管理员帐户登录后重试。',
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
        offline: '没有可用的 Refcheck 实例。请在 ioBroker Admin 中选择或启动一个实例。',
        acl: '访问被拒绝。请在 ioBroker Admin 中启用身份验证并以管理员身份登录。',
        failed: '请求失败，请重试。',
        loading: '正在加载 Refcheck…',
        started: '扫描已开始。',
        already: '扫描已在运行。',
        since: '开始时间',
        duration: '持续时间',
        new: '新增',
        resolved: '已解决',
        historyEmpty: '已完成的扫描会显示在这里。',
        profilesEmpty: '没有可用的配置档案信息。',
        builtIn: '内置来源',
        automatic: '自动发现的适配器配置档案',
        automaticProfilesEmpty: '没有已安装的适配器提供 Refcheck 配置档案。',
        custom: '自定义配置档案',
        profileImport: '导入配置档案',
        exportProfile: '导出配置档案',
        profileError: '无法导入配置档案。',
        enabled: '已启用',
        disabled: '已禁用',
        settings: '选择实例',
        disabledInstance: '已禁用',
        noFindings: '此报告中没有检查结果。',
        scanError: '上次扫描报告了错误。',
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
        aliasTarget: '别名目标',
        openScriptObject: '在 Admin 中打开脚本对象',
        openScriptsTab: '在 Admin 中打开 JavaScript 脚本标签页',
        openYahkaSettings: '在 Admin 中打开 Yahka 设置',
        openSourceSettings: '在 Admin 中打开来源设置',
        openFindingObject: '在 Admin 中打开问题对象',
        close: '关闭',
        openFinding: '打开详情',
        loadingMore: '正在加载更多…',
        allLoaded: '已加载所有结果',
        selected: '所选实例',
        problem: '服务状态',
        durationSeconds: '秒',
        importOk: '配置档案已导入。',
        ignoreFailure: '无法更新忽略状态。',
        exportFailure: '扫描结果已更改或请求失败，无法完成导出。',
        unknown: '未知',
    },
};
const SOURCES = ['javascript', 'vis-2', 'text2command', 'matter', 'iot', 'yahka', 'alexa2', 'echarts', 'alias'];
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
let connection: AdminConnection | undefined;
let currentStatus: Status = { running: false };
let activeView = 'dashboard';
let items: Finding[] = [];
let total = 0;
let offset = 0;
const filters = { query: '', sourceId: '', instanceId: '', outcomes: [] as Outcome[], status: '' };
let outcomeMenuOpen = false;
let requestRevision = 0;
let statusTimer: number | undefined;
let errorMessage = '';
let targetUsageReport: TargetUsageReport | undefined;
let targetUsageLoading = false;
let targetUsageError = '';
let targetUsageRevision = 0;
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
let modalFinding: Finding | undefined;
let modalOpener: HTMLElement | null = null;
let sourceLineLoadingKey = '';
let sourceLineRevision = 0;
let sourceLineResult: { key: string; data?: SourceLineResponse; failed?: boolean } | undefined;
let copyStatus: 'success' | 'failure' | '' = '';
let aliasRepairStatus = '';
let aliasRepairNotice = '';
let enumMemberStatus = '';
let enumMemberNotice = '';
let aliasObjectStatus = '';
let aliasObjectNotice = '';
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
            count: 7,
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
            f.location.line ? `${t('sourceLineNumber')} ${f.location.line}` : '',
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
                (!(Array.isArray(args.outcomes) ? args.outcomes.length : args.outcome) ||
                    (Array.isArray(args.outcomes) ? args.outcomes : [args.outcome]).includes(f.outcome)) &&
                (!args.status || args.status === 'active'),
        );
        found.sort(compareFindings);
        const offset = Number(args.offset || 0);
        return { total: found.length, items: found.slice(offset, offset + Number(args.limit || 100)) } as T;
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
        ] as T;
    }
    if (action === 'profiles') {
        return { builtIn: SOURCES, automatic: [], custom: [] } as T;
    }
    if (action === 'targetUsage') {
        return {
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
            },
            diagnostics: ['source-coverage-incomplete', 'uncertain-reference'],
            items: [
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
            ],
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
            targetId,
            offset,
            limit,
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
    const noticeText = enumMemberNotice || aliasRepairNotice || aliasObjectNotice;
    const notice = noticeText ? `<div class="alert" role="status">${esc(noticeText)}</div>` : '';
    const active = currentStatus.running;
    app.innerHTML = `<header class="topbar"><img class="brand-icon" src="${preview ? '../admin/refcheck.svg' : 'refcheck.svg'}" alt=""><div class="brand"><h1>${esc(t('title'))}</h1><p>${esc(t('subtitle'))}</p></div><div class="top-actions"><label class="instance-picker"><span>${esc(t('instance'))}</span><select id="instanceSelect" aria-label="${esc(t('settings'))}" ${instances.length < 2 ? 'disabled' : ''}>${instances.map(i => `<option value="${esc(i._id.replace('system.adapter.', ''))}" ${i._id.replace('system.adapter.', '') === selected ? 'selected' : ''}>${esc(i.common?.title || i.common?.name || i._id.replace('system.adapter.', ''))}${i.common?.enabled === false ? ` (${esc(t('disabledInstance'))})` : ''}</option>`).join('')}</select></label><button class="button button-secondary" data-action="export" ${r ? '' : 'disabled'}>${esc(t('export'))}</button></div></header>
 ${err}${notice}<section class="hero" aria-label="${esc(t('problem'))}"><div class="hero-content"><div class="eyebrow">${esc(t('problem'))}</div><h2>${r ? `${r.count} ${esc(t('found'))}` : esc(t('noReport'))}</h2><p>${r ? `${esc(t('lastScan'))}: ${esc(date(r.finishedAt))}` : esc(t('subtitle'))}</p><div class="hero-meta"><span><i class="dot ${active ? 'good' : ''}" aria-hidden="true"></i>${active ? esc(t('scanning')) : `${esc(t('checkedSources'))}: ${r?.sources.length || 0}`}</span>${r ? `<span>${esc(t('coverage'))}: ${coverageBadge(r.coverage)}</span>` : ''}${currentStatus.lastError ? `<span class="badge bad">${esc(t('scanError'))}</span>` : ''}</div>${active ? `<div class="progress" aria-label="${esc(t('scanning'))}"></div>` : ''}</div><div class="hero-action"><button class="button button-primary" data-action="start" ${active || targetUsageLoading || !selected || errorMessage === t('acl') ? 'disabled' : ''}>${active ? esc(t('scanning')) : esc(t('start'))}</button></div></section>
 <nav class="nav" aria-label="${esc(t('title'))}">${[
     ['dashboard', 'dashboard'],
     ['findings', 'findings'],
     ['targetUsage', 'targetUsage'],
     ['history', 'history'],
     ['profiles', 'profiles'],
 ]
     .map(
         ([id, label]) =>
             `<button data-view="${id}" ${activeView === id ? 'aria-current="page"' : ''}>${esc(t(label))}</button>`,
     )
     .join('')}</nav>
 ${activeView === 'dashboard' ? renderDashboard() : activeView === 'findings' ? renderFindings() : activeView === 'targetUsage' ? renderTargetUsage() : activeView === 'history' ? renderHistory() : renderProfiles()}
 ${modalFinding ? renderModal(modalFinding) : targetUsageDetailTarget ? renderTargetUsageDialog() : ''}`;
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
        source.diagnostics.map(diagnostic =>
            formatCoverageDiagnostic(source.instanceId || source.sourceId, diagnostic),
        ),
    );
    return `${r.coverage !== 'complete' ? `<div class="alert">${esc(t('partial'))}</div>` : ''}<div class="grid"><section class="card"><div class="card-heading"><h3>${esc(t('sources'))}</h3>${coverageBadge(r.coverage)}</div><div class="stats"><div class="stat"><strong>${esc(String(r.count))}</strong><span>${esc(t('issues'))}</span></div><div class="stat"><strong>${esc(String(r.sources.filter(s => s.coverage === 'complete').length))}/${r.sources.length}</strong><span>${esc(t('checked'))}</span></div><div class="stat"><strong>${esc(String(limited))}</strong><span>${esc(t('partialSources'))}</span></div></div><div class="source-list">${r.sources.map(s => `<div class="source" title="${esc(s.instanceId)}"><span class="dot ${s.coverage === 'complete' ? 'good' : s.coverage === 'error' ? 'bad' : 'warn'}" aria-hidden="true"></span><span class="source-name">${esc(s.sourceId)}</span>${coverageBadge(s.coverage)}</div>`).join('')}</div>${diagnostics.length ? `<details class="coverage-details"><summary>${esc(t('coverage'))}</summary><ul>${diagnostics.map(detail => `<li>${esc(detail)}</li>`).join('')}</ul></details>` : ''}</section><section class="card"><div class="card-heading"><h3>${esc(t('recent'))}</h3><button class="button button-quiet" data-view="findings">${esc(t('all'))}</button></div><div class="finding-list">${renderFindingList(items.slice(0, 5))}</div></section></div>`;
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
        return `<section class="card"><div class="card-heading"><h3>${esc(t('targetUsage'))}</h3><button class="button button-primary" data-action="targetUsage" ${!selected || currentStatus.running || targetUsageLoading ? 'disabled' : ''}>${esc(targetUsageLoading ? t('targetUsageLoading') : t('targetUsageCheck'))}</button></div><p class="muted">${esc(t('targetUsageIntro'))}</p>${currentStatus.running ? `<div class="alert">${esc(t('targetUsageScanRunning'))}</div>` : ''}${targetUsageError ? `<div class="alert error" role="alert">${esc(targetUsageError)}</div>` : ''}${targetUsageLoading ? `<div class="progress" aria-label="${esc(t('targetUsageLoading'))}"></div>` : `<div class="empty">${esc(t('targetUsageAwaiting'))}</div>`}</section>`;
    }

    const query = targetUsageQuery.trim().toLowerCase();
    const filtered = result.items.filter(item => {
        const details = item.references
            .map(
                reference => `${reference.sourceId} ${reference.instanceId} ${targetUsageLocation(reference.location)}`,
            )
            .join(' ');
        return (
            targetUsageFilterMatches(item.status, targetUsageStatus) &&
            (!query || `${item.targetId} ${item.family} ${details}`.toLowerCase().includes(query))
        );
    });
    const pages = Math.max(1, Math.ceil(filtered.length / TARGET_USAGE_PAGE_SIZE));
    targetUsagePage = Math.min(targetUsagePage, pages - 1);
    const visible = filtered.slice(
        targetUsagePage * TARGET_USAGE_PAGE_SIZE,
        (targetUsagePage + 1) * TARGET_USAGE_PAGE_SIZE,
    );
    const counts = result.items.reduce(
        (total, item) => {
            if (item.status === 'used') {
                total.used++;
            } else if (item.status === 'not-referenced') {
                total.notReferenced++;
            } else if (item.status === 'unknown') {
                total.unknown++;
            }
            return total;
        },
        { used: 0, notReferenced: 0, unknown: 0 },
    );
    const rows = visible.length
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
                  return `<button type="button" class="finding-row target-usage-row" data-action="targetUsageDetails" data-target-id="${esc(item.targetId)}" aria-haspopup="dialog"><span class="finding-content"><span class="finding-id">${esc(item.targetId)}</span><span class="finding-location">${esc(item.family === 'alias' ? 'alias.0.*' : '0_userdata.0.*')}</span></span><span class="finding-source">${references || `<span class="finding-instance">—</span>`}${additional ? `<span class="finding-instance">${additional} ${esc(t('targetUsageMoreLocations'))}</span>` : ''}</span><span class="badge finding-outcome ${statusClass}">${esc(statusLabel)}</span></button>`;
              })
              .join('')
        : `<div class="empty">${esc(t('targetUsageNoMatches'))}</div>`;
    const familyDetails = (['alias', 'user-data'] as const)
        .map(family => {
            const detail = result.families[family];
            const name = family === 'alias' ? 'alias.0.*' : '0_userdata.0.*';
            const diagnostics = detail.diagnostics
                .map(code => targetUsageFamilyDiagnostic(code, t('targetUsageStateListLimit')))
                .join(', ');
            return `<div class="source"><span class="source-name">${esc(name)}</span>${coverageBadge(detail.coverage)}${diagnostics ? `<span class="finding-instance">${esc(diagnostics)}</span>` : ''}</div>`;
        })
        .join('');
    const sourceDetails = result.sources
        .map(
            source =>
                `<div class="source target-usage-source" title="${esc(source.instanceId)}"><span class="source-name">${esc(sourceLabel(source.sourceId))}${source.instanceId ? ` · ${esc(source.instanceId)}` : ''}</span>${coverageBadge(source.coverage)}${source.diagnostics.length ? `<span class="finding-instance">${esc(source.diagnostics.map(code => targetUsageSourceDiagnostic(code, t('targetUsageDynamicTargetUsage'), t('targetUsageObjectScanIncomplete'))).join(', '))}</span>` : ''}</div>`,
        )
        .join('');
    return `<section class="card"><div class="card-heading"><div><h3>${esc(t('targetUsage'))}</h3><p class="muted">${esc(t('targetUsageIntro'))}</p></div><button class="button button-primary" data-action="targetUsage" ${!selected || currentStatus.running || targetUsageLoading ? 'disabled' : ''}>${esc(targetUsageLoading ? t('targetUsageLoading') : t('targetUsageCheck'))}</button></div>${result.coverage !== 'complete' ? `<div class="alert" role="status">${esc(t('targetUsageIncomplete'))}</div>` : ''}${targetUsageError ? `<div class="alert error" role="alert">${esc(targetUsageError)}</div>` : ''}<div class="grid"><section class="card"><div class="card-heading"><h3>${esc(t('targetUsageStates'))}</h3>${coverageBadge(result.coverage)}</div><div class="stats target-usage-stats"><div class="stat"><strong>${counts.used}</strong><span>${esc(t('targetUsageUsed'))}</span></div><div class="stat"><strong>${counts.notReferenced}</strong><span>${esc(t('targetUsageNotReferenced'))}</span></div><div class="stat"><strong>${counts.unknown}</strong><span>${esc(t('targetUsageUnknown'))}</span></div></div><div class="source-list">${familyDetails}</div></section><section class="card"><div class="card-heading"><h3>${esc(t('targetUsageSources'))}</h3><span class="muted">${result.sources.length}</span></div><details class="coverage-details"><summary>${esc(t('targetUsageSources'))}</summary><div class="source-list target-usage-source-list">${sourceDetails || `<div class="empty">${esc(t('targetUsageNoStates'))}</div>`}</div>${
        result.diagnostics.filter(code => code !== 'source-coverage-incomplete' && code !== 'uncertain-reference')
            .length
            ? `<ul>${result.diagnostics
                  .filter(code => code !== 'source-coverage-incomplete' && code !== 'uncertain-reference')
                  .map(
                      code =>
                          `<li>${esc(targetUsageSourceDiagnostic(code, t('targetUsageDynamicTargetUsage'), t('targetUsageObjectScanIncomplete')))}</li>`,
                  )
                  .join('')}</ul>`
            : ''
    }</details></section></div><div class="toolbar"><input class="search" id="targetUsageQuery" type="search" placeholder="${esc(t('targetUsageSearch'))}" value="${esc(targetUsageQuery)}" aria-label="${esc(t('targetUsageSearch'))}"><label class="sr-only" for="targetUsageStatus">${esc(t('targetUsageStatus'))}</label><select class="control" id="targetUsageStatus"><option value="review" ${targetUsageStatus === 'review' ? 'selected' : ''}>${esc(t('targetUsageReview'))}</option><option value="used" ${targetUsageStatus === 'used' ? 'selected' : ''}>${esc(t('targetUsageUsed'))}</option><option value="not-referenced" ${targetUsageStatus === 'not-referenced' ? 'selected' : ''}>${esc(t('targetUsageNotReferenced'))}</option><option value="unknown" ${targetUsageStatus === 'unknown' ? 'selected' : ''}>${esc(t('targetUsageUnknown'))}</option></select></div><div class="table-list">${rows}</div><div class="card-heading" style="margin-top:14px"><span class="muted">${filtered.length} · ${esc(t('targetUsagePage'))} ${targetUsagePage + 1}/${pages}</span><div><button class="button button-secondary" data-action="targetUsagePage" data-page="-1" ${targetUsagePage === 0 ? 'disabled' : ''}>${esc(t('targetUsagePrevious'))}</button> <button class="button button-secondary" data-action="targetUsagePage" data-page="1" ${targetUsagePage >= pages - 1 ? 'disabled' : ''}>${esc(t('targetUsageNext'))}</button></div></div></section>`;
}
function renderTargetUsageDialog(): string {
    const result = targetUsageDetailResponse;
    const count = result?.referenceCount ?? 0;
    const pages = Math.max(1, Math.ceil(count / TARGET_USAGE_REFERENCE_PAGE_SIZE));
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
                `<div class="source" title="${esc(source.instanceId)}"><span class="source-name">${esc(sourceLabel(source.sourceId))}${source.instanceId ? ` · ${esc(source.instanceId)}` : ''}</span>${coverageBadge(source.coverage)}${source.diagnostics.length ? `<span class="finding-instance">${esc(source.diagnostics.map(code => targetUsageSourceDiagnostic(code, t('targetUsageDynamicTargetUsage'), t('targetUsageObjectScanIncomplete'))).join(', '))}</span>` : ''}</div>`,
        )
        .join('');
    return `<div class="modal-backdrop" data-action="targetUsageBackdrop"><section class="dialog" role="dialog" aria-modal="true" aria-labelledby="targetUsageDetailTitle"><div class="dialog-header"><div><h2 id="targetUsageDetailTitle">${esc(t('targetUsageReferenceDetails'))}</h2><div class="finding-id">${esc(targetUsageDetailTarget)}</div></div><button class="close" data-action="close" aria-label="${esc(t('close'))}">×</button></div>${result?.coverage !== 'complete' && result ? `<div class="alert" role="status">${esc(t('targetUsageIncomplete'))}</div>` : ''}${targetUsageDetailLoading ? `<div class="progress" role="status" aria-label="${esc(t('targetUsageLoading'))}"></div>` : ''}${targetUsageDetailError ? `<div class="alert error" role="alert">${esc(targetUsageDetailError)} <button class="button button-quiet" data-action="targetUsageRetry" ${targetUsageDetailLoading ? 'disabled' : ''}>${esc(t('retry'))}</button></div>` : ''}${
        result
            ? `<div class="card-heading"><strong>${esc(t('targetUsageReferenceCount'))}: ${count}</strong>${coverageBadge(result.coverage)}</div>${!targetUsageDetailLoading && !references.length && !targetUsageDetailError ? `<div class="empty">${esc(t('targetUsageNoReferences'))}</div>` : `<div class="table-list">${rows}</div>`}<div class="card-heading" style="margin-top:14px"><span class="muted">${esc(t('targetUsagePage'))} ${targetUsageDetailPage + 1}/${pages}</span><div><button class="button button-secondary" data-action="targetUsageReferencePage" data-page="-1" ${targetUsageDetailPage === 0 || targetUsageDetailLoading ? 'disabled' : ''}>${esc(t('targetUsagePrevious'))}</button> <button class="button button-secondary" data-action="targetUsageReferencePage" data-page="1" ${targetUsageDetailPage >= pages - 1 || targetUsageDetailLoading ? 'disabled' : ''}>${esc(t('targetUsageNext'))}</button></div></div><details class="coverage-details"><summary>${esc(t('targetUsageSources'))}</summary><div class="source-list">${sources || `<div class="empty">${esc(t('targetUsageNoStates'))}</div>`}</div>${
                  result.diagnostics.filter(
                      code => code !== 'source-coverage-incomplete' && code !== 'uncertain-reference',
                  ).length
                      ? `<ul>${result.diagnostics
                            .filter(code => code !== 'source-coverage-incomplete' && code !== 'uncertain-reference')
                            .map(
                                code =>
                                    `<li>${esc(targetUsageSourceDiagnostic(code, t('targetUsageDynamicTargetUsage'), t('targetUsageObjectScanIncomplete')))}</li>`,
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
    return `<section class="card"><div class="card-heading"><h3>${esc(t('findings'))} <span class="muted">(${total})</span></h3><button class="button button-secondary" data-action="export">${esc(t('export'))}</button></div><div class="toolbar"><input class="search" id="query" type="search" placeholder="${esc(t('search'))}" value="${esc(filters.query)}" aria-label="${esc(t('search'))}"><div class="filters"><label class="sr-only" for="filterSource">${esc(t('source'))}</label><select class="control" id="filterSource"><option value="">${esc(t('source'))}</option>${sources.map(s => `<option value="${esc(s)}" ${filters.sourceId === s ? 'selected' : ''}>${esc(sourceLabel(s))}</option>`).join('')}</select><label class="sr-only" for="filterInstance">${esc(t('instance'))}</label><select class="control" id="filterInstance"><option value="">${esc(t('instance'))}</option>${sourceInstances.map(id => `<option value="${esc(id)}" ${filters.instanceId === id ? 'selected' : ''}>${esc(id)}</option>`).join('')}</select>${renderOutcomeFilter()}<label class="sr-only" for="filterStatus">${esc(t('status'))}</label><select class="control" id="filterStatus"><option value="">${esc(t('status'))}</option>${['active', 'inactive', 'stale', 'ignored'].map(s => `<option value="${s}" ${filters.status === s ? 'selected' : ''}>${esc(t(s))}</option>`).join('')}</select></div></div><div class="table-list">${renderFindingList(items)}</div><div class="card-heading" style="margin-top:14px"><span class="muted">${offset >= total ? esc(t('allLoaded')) : `${items.length} / ${total}`}</span>${offset < total ? `<button class="button button-secondary" data-action="more">${esc(t('loadingMore'))}</button>` : ''}</div></section>`;
}
function renderFindingList(list: Finding[]): string {
    if (!list.length) {
        return `<div class="empty">${esc(activeView === 'dashboard' && currentStatus.report ? t('noFindings') : t('empty'))}</div>`;
    }
    return list
        .map(f => {
            const name = findingId(f) || findingLabel(f);
            const source = findingSource(f);
            const instance = f.kind === 'enum-member' ? '' : f.instanceId.replace(/^system\.adapter\./u, '');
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
function sourceLineAvailable(f: Finding): boolean {
    return (
        f.sourceId === 'javascript' &&
        (f.outcome === 'missing' ||
            f.outcome === 'dynamic' ||
            (f.outcome === 'invalid' && f.kind === 'javascript-target-unconfigured')) &&
        !f.stale &&
        typeof f.location.objectId === 'string' &&
        Number.isSafeInteger(f.location.line) &&
        f.location.line! > 0
    );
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
function renderModal(f: Finding): string {
    const loc = f.location;
    const guidance = findingGuidance(f);
    const aliasRepairError =
        !!aliasRepairStatus && !['aliasRepairLoading', 'aliasRepairSaving'].includes(aliasRepairStatus);
    const enumMemberError = !!enumMemberStatus && enumMemberStatus !== 'enumMemberRemoving';
    const canRemoveEnumMember =
        findingActionKey(f) === 'removeEnumMember' && enumMemberRemovable(f) && !!enumMemberDetails(f);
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
    const secondary = findingSecondaryField(f);
    const secondaryValue =
        secondary.label === 'aliasTarget'
            ? [secondary.value, loc.path && JSON.stringify(loc.path)].filter(Boolean).join(' · ')
            : secondary.label === 'enumMember'
              ? (secondary.value ?? location)
              : location;
    const destination = findingAdminDestination(f);
    const adminDestinationAction = destination
        ? opensAdminDestinationInNewTab(destination)
            ? `<a class="button button-secondary" href="${esc(new URL(destination.hash, window.parent.location.href).href)}" target="_blank" rel="noopener">${esc(t(destination.label))}</a>`
            : `<button class="button button-secondary" data-action="adminDestination">${esc(t(destination.label))}</button>`
        : '';
    const canRemoveAliasObject = !!aliasDeletionId(f);
    const primaryActions = `${adminDestinationAction}${aliasRepairable(f) ? `<button class="button button-secondary" id="repairAliasTarget" data-action="repairAlias" ${currentStatus.running || aliasRepairStatus === 'aliasRepairLoading' || aliasRepairStatus === 'aliasRepairSaving' ? 'disabled' : ''}>${esc(t('repairAlias'))}</button>` : ''}`;
    const otherActions = findingId(f)
        ? `<button class="button button-secondary" id="copyFindingId" data-action="copy">${esc(t('copy'))}</button>`
        : '';
    const ignoreActions = `<button class="button button-quiet" data-action="ignore" data-key="${esc(f.key)}">${esc(f.ignored ? t('unignore') : t('ignore'))}</button>`;
    const destructiveActions = `${canRemoveEnumMember ? `<button class="button button-danger" id="removeEnumMember" data-action="removeEnumMember" ${currentStatus.running || enumMemberStatus === 'enumMemberRemoving' ? 'disabled' : ''}>${esc(t(enumMemberStatus === 'enumMemberRemoving' ? 'enumMemberRemoving' : 'removeEnumMember'))}</button>` : ''}${canRemoveAliasObject ? `<button class="button button-danger" id="removeAliasObject" data-action="removeAlias" ${currentStatus.running || aliasObjectStatus === 'aliasObjectRemoving' ? 'disabled' : ''}>${esc(t(aliasObjectStatus === 'aliasObjectRemoving' ? 'aliasObjectRemoving' : 'removeAliasObject'))}</button>` : ''}`;
    const actionGroup = (key: string, actions: string, className = ''): string =>
        actions
            ? `<div class="finding-action-group ${className}" role="group" aria-label="${esc(t(key))}">${actions}</div>`
            : '';
    const actionGroups = `<div class="finding-action-groups">${actionGroup('findingPrimaryActions', primaryActions)}${actionGroup('findingOtherActions', otherActions)}${actionGroup('findingIgnoreActions', ignoreActions)}${actionGroup('findingDestructiveActions', destructiveActions, 'finding-action-group-destructive')}</div>`;
    return `<div class="modal-backdrop" data-action="backdrop">
        <section class="dialog finding-dialog" role="dialog" aria-modal="true" aria-labelledby="detailTitle">
            <div class="dialog-header">
                <div><div class="badge ${f.outcome === 'missing' ? 'bad' : 'warn'}">${esc(findingLabel(f))}</div><h2 id="detailTitle" style="margin-top:10px">${esc(t('details'))}</h2></div>
                <button class="close" data-action="close" aria-label="${esc(t('close'))}">×</button>
            </div>
            <details class="finding-guidance-disclosure">
                <summary class="button button-secondary">${esc(t('guidanceToggle'))}</summary>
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
            ${aliasRepairStatus ? `<p class="copy-status ${aliasRepairError ? 'failure' : ''}" role="${aliasRepairError ? 'alert' : 'status'}">${esc(t(aliasRepairStatus))}</p>` : ''}
            ${enumMemberStatus ? `<p class="copy-status ${enumMemberError ? 'failure' : ''}" role="${enumMemberError ? 'alert' : 'status'}">${esc(t(enumMemberStatus))}</p>` : ''}
            ${aliasObjectStatus ? `<p class="copy-status ${aliasObjectStatus === 'aliasObjectRemoving' ? '' : 'failure'}" role="${aliasObjectStatus === 'aliasObjectRemoving' ? 'status' : 'alert'}">${esc(t(aliasObjectStatus))}</p>` : ''}
            ${copyStatus ? `<p class="copy-status ${copyStatus}" role="${copyStatus === 'failure' ? 'alert' : 'status'}">${esc(t(copyStatus === 'success' ? 'copied' : 'copyFailed'))}</p>` : ''}
        </section>
    </div>`;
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
            sourceLineRevision++;
            sourceLineLoadingKey = '';
            sourceLineResult = undefined;
            copyStatus = '';
            aliasRepairStatus = '';
            enumMemberStatus = '';
            enumMemberNotice = '';
            aliasObjectStatus = '';
            render();
            app.querySelector<HTMLButtonElement>('.close')?.focus();
        }),
    );
    app.querySelector<HTMLSelectElement>('#instanceSelect')?.addEventListener('change', e => {
        selected = (e.target as HTMLSelectElement).value;
        targetUsageRevision++;
        targetUsageReport = undefined;
        targetUsageLoading = false;
        targetUsageError = '';
        targetUsagePage = 0;
        targetUsageQuery = '';
        targetUsageStatus = 'review';
        targetUsageDetailRevision++;
        targetUsageDetailTarget = '';
        targetUsageDetailPage = 0;
        targetUsageDetailResponse = undefined;
        targetUsageDetailLoading = false;
        targetUsageDetailError = '';
        targetUsageDetailOpener = null;
        modalFinding = undefined;
        modalOpener = null;
        aliasRepairStatus = '';
        aliasRepairNotice = '';
        enumMemberStatus = '';
        enumMemberNotice = '';
        aliasObjectStatus = '';
        aliasObjectNotice = '';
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
        ['filterStatus', 'status'],
    ] as const) {
        app.querySelector<HTMLSelectElement>(`#${id}`)?.addEventListener('change', e => {
            filters[key] = (e.target as HTMLSelectElement).value;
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
            void loadFindings(true);
        }),
    );
    app.querySelector<HTMLInputElement>('#targetUsageQuery')?.addEventListener('input', e => {
        targetUsageQuery = (e.target as HTMLInputElement).value;
        targetUsagePage = 0;
        render();
    });
    app.querySelector<HTMLSelectElement>('#targetUsageStatus')?.addEventListener('change', e => {
        const value = (e.target as HTMLSelectElement).value;
        if (value !== 'review' && value !== 'used' && value !== 'not-referenced' && value !== 'unknown') {
            return;
        }
        targetUsageStatus = value;
        targetUsagePage = 0;
        render();
    });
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
        modalOpener?.focus();
        modalOpener = null;
        render();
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
        modalOpener?.focus();
        modalOpener = null;
        render();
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
    const aliasId = aliasDeletionId(finding);
    if (!reportId || !aliasId || currentStatus.running) {
        aliasObjectStatus = 'aliasObjectStale';
        render();
        return;
    }
    const confirmation = `${t('confirmRemoveAliasObject')}\n\n${aliasId}\n${finding.targetId || t('unknown')}`;
    if (!window.confirm(confirmation)) {
        return;
    }
    if (!isCurrentAliasObjectFinding(finding, instance, reportId)) {
        aliasObjectStatus = 'aliasObjectStale';
        render();
        return;
    }
    aliasObjectStatus = 'aliasObjectRemoving';
    render();
    try {
        await send('removeAlias', { key: finding.key, reportId });
        if (!isCurrentAliasObjectFinding(finding, instance, reportId)) {
            return;
        }
        aliasObjectNotice = t('aliasObjectSuccess');
        aliasObjectStatus = '';
        modalFinding = undefined;
        sourceLineRevision++;
        sourceLineLoadingKey = '';
        sourceLineResult = undefined;
        copyStatus = '';
        modalOpener?.focus();
        modalOpener = null;
        render();
        await refresh();
    } catch (error) {
        if (!isCurrentAliasObjectFinding(finding, instance, reportId)) {
            return;
        }
        const message = error instanceof Error ? error.message : '';
        aliasObjectStatus =
            message.includes('changed') || message.includes('report')
                ? 'aliasObjectStale'
                : message === 'forbidden'
                  ? 'aliasObjectForbidden'
                  : message === 'offline'
                    ? 'aliasObjectOffline'
                    : 'aliasObjectFailure';
        render();
    }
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
async function loadTargetUsageReferences(page: number): Promise<void> {
    const targetId = targetUsageDetailTarget;
    const instance = selected;
    if (!targetId) {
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
            targetId,
            offset: page * TARGET_USAGE_REFERENCE_PAGE_SIZE,
            limit: TARGET_USAGE_REFERENCE_PAGE_SIZE,
        });
        if (revision !== targetUsageDetailRevision || instance !== selected || targetId !== targetUsageDetailTarget) {
            return;
        }
        const lastPage = Math.max(0, Math.ceil(result.referenceCount / TARGET_USAGE_REFERENCE_PAGE_SIZE) - 1);
        if (page > lastPage) {
            await loadTargetUsageReferences(lastPage);
            return;
        }
        targetUsageDetailResponse = result;
    } catch (error) {
        if (revision !== targetUsageDetailRevision || instance !== selected || targetId !== targetUsageDetailTarget) {
            return;
        }
        const message = error instanceof Error ? error.message : '';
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
    searchTimer = window.setTimeout(() => void loadFindings(true), 280);
}
async function action(name: string, el: HTMLElement, event: MouseEvent): Promise<void> {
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
            Math.ceil(targetUsageDetailResponse.referenceCount / TARGET_USAGE_REFERENCE_PAGE_SIZE),
        );
        const page = Math.max(0, Math.min(pageCount - 1, targetUsageDetailPage + Number(el.dataset.page || 0)));
        if (page !== targetUsageDetailPage) {
            await loadTargetUsageReferences(page);
        }
        return;
    }
    if (name === 'targetUsagePage') {
        const resultCount = targetUsageReport?.items.length ?? 0;
        const pageCount = Math.max(1, Math.ceil(resultCount / TARGET_USAGE_PAGE_SIZE));
        targetUsagePage = Math.max(0, Math.min(pageCount - 1, targetUsagePage + Number(el.dataset.page || 0)));
        render();
        return;
    }
    if (name === 'targetUsage') {
        const instance = selected;
        const revision = ++targetUsageRevision;
        targetUsageLoading = true;
        targetUsageError = '';
        targetUsageReport = undefined;
        targetUsagePage = 0;
        render();
        try {
            const result = await send<TargetUsageReport>('targetUsage');
            if (revision !== targetUsageRevision || instance !== selected) {
                return;
            }
            targetUsageReport = result;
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
        return;
    }
    if (name === 'toggleOutcomeFilter') {
        outcomeMenuOpen = !outcomeMenuOpen;
        render();
        return;
    }
    if (name === 'clearOutcomes') {
        filters.outcomes = [];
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
        modalOpener?.focus();
        modalOpener = null;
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
        aliasObjectNotice = '';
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
        const destination = findingAdminDestination(modalFinding);
        if (destination) {
            try {
                window.parent.location.hash = destination.hash;
            } catch {
                return;
            }
        }
        return;
    }
    if (name === 'sourceLine' && modalFinding) {
        const finding = modalFinding;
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
        if (event.key === 'Escape' && isAliasTargetPickerOpen()) {
            closeAliasTargetPicker();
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
    window.addEventListener(
        'pagehide',
        () => {
            closeAliasTargetPicker();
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
