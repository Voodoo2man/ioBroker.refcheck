import type { Finding } from '../src/model';

type FindingActionInput = Pick<
    Finding,
    'sourceId' | 'instanceId' | 'targetId' | 'kind' | 'outcome' | 'stale' | 'inactive' | 'location'
>;

type DestinationLabel =
    'openScriptsTab' | 'openScriptObject' | 'openYahkaSettings' | 'openSourceSettings' | 'openFindingObject';

export interface AdminDestination {
    hash: string;
    label: DestinationLabel;
    openInNewTab?: boolean;
}

export function opensAdminDestinationInNewTab(destination: AdminDestination): boolean {
    return (
        destination.openInNewTab === true ||
        destination.label === 'openScriptObject' ||
        destination.label === 'openScriptsTab' ||
        destination.label === 'openYahkaSettings'
    );
}

export function renderPreservingPageScroll(
    render: () => void,
    page: {
        scrollX: number;
        scrollY: number;
        scrollTo(options: { left: number; top: number; behavior: 'instant' }): void;
    },
): void {
    const { scrollX, scrollY } = page;
    try {
        render();
    } finally {
        page.scrollTo({ left: scrollX, top: scrollY, behavior: 'instant' });
    }
}

const SAFE_OBJECT_ID = /^[\p{L}\p{N}_$-][\p{L}\p{M}\p{N}_$-]*(?:\.[\p{L}\p{N}_$-][\p{L}\p{M}\p{N}_$-]*)*$/u;
const SAFE_ALIAS_OBJECT_ID =
    /^[\p{L}\p{N}_$-](?:[\p{L}\p{M}\p{N}_$ -]*[\p{L}\p{M}\p{N}_$-])?(?:\.[\p{L}\p{N}_$-](?:[\p{L}\p{M}\p{N}_$ -]*[\p{L}\p{M}\p{N}_$-])?)*$/u;
const SAFE_ENUM_OBJECT_ID =
    /^enum\.(?:rooms|functions)\.[\p{L}\p{N}_$-][\p{L}\p{M}\p{N}_$-]*(?:\.[\p{L}\p{N}_$-][\p{L}\p{M}\p{N}_$-]*)*$/u;
const SAFE_INSTANCE_ID = /^[A-Za-z0-9_$-]+\.\d+$/u;

function objectDestination(objectId: string, label: DestinationLabel): AdminDestination {
    return { hash: `#tab-objects/edit/${encodeURIComponent(objectId)}`, label };
}

function instanceSettingsDestination(
    instanceId: string,
    label: DestinationLabel,
    openInNewTab = false,
): AdminDestination {
    const objectId = `system.adapter.${instanceId}`;
    return {
        hash: `#tab-instances/config/${encodeURIComponent(objectId)}`,
        label,
        ...(openInNewTab ? { openInNewTab: true } : {}),
    };
}

export function enumMemberDetails(finding: FindingActionInput): { enumId: string; index: number } | undefined {
    const path = finding.location.path;
    const enumId = finding.location.objectId;
    if (
        finding.sourceId !== 'iot' ||
        finding.kind !== 'enum-member' ||
        !/^iot\.\d+$/u.test(finding.instanceId) ||
        typeof enumId !== 'string' ||
        !SAFE_ENUM_OBJECT_ID.test(enumId) ||
        path?.length !== 3 ||
        path[0] !== 'common' ||
        path[1] !== 'members' ||
        typeof path[2] !== 'number' ||
        !Number.isSafeInteger(path[2]) ||
        path[2] < 0
    ) {
        return undefined;
    }
    return { enumId, index: path[2] };
}

export function enumMemberRemovable(finding: FindingActionInput): boolean {
    return (
        finding.outcome === 'missing' &&
        !finding.stale &&
        !finding.inactive &&
        !!finding.targetId &&
        !!enumMemberDetails(finding)
    );
}

export function aliasDeletionId(finding: FindingActionInput): string | undefined {
    const aliasId = finding.location.objectId;
    const path = finding.location.path;
    const validPath =
        (path?.length === 3 && path[0] === 'common' && path[1] === 'alias' && path[2] === 'id') ||
        (path?.length === 4 &&
            path[0] === 'common' &&
            path[1] === 'alias' &&
            path[2] === 'id' &&
            (path[3] === 'read' || path[3] === 'write'));
    return finding.sourceId === 'alias' &&
        finding.instanceId === 'alias.0' &&
        (finding.kind === 'alias-target' || finding.kind === 'alias-target-unconfigured') &&
        (finding.kind === 'alias-target-unconfigured' ? finding.targetId === '' : finding.targetId !== '') &&
        (finding.outcome === 'missing' || finding.outcome === 'type-conflict' || finding.outcome === 'invalid') &&
        !finding.stale &&
        !finding.inactive &&
        typeof aliasId === 'string' &&
        aliasId.length <= 2048 &&
        aliasId.startsWith('alias.0.') &&
        SAFE_ALIAS_OBJECT_ID.test(aliasId) &&
        validPath
        ? aliasId
        : undefined;
}

export function aliasBatchSelectable(finding: FindingActionInput & { ignored?: boolean }): boolean {
    return !finding.ignored && !!aliasDeletionId(finding);
}

export function findingId(finding: FindingActionInput): string {
    const enumMember = enumMemberDetails(finding);
    if (enumMember) {
        return enumMember.enumId;
    }
    if (finding.sourceId === 'alias' && finding.instanceId === 'alias.0' && finding.kind === 'alias-target') {
        return finding.location.objectId ?? '';
    }
    return finding.targetId || (finding.kind === 'alias-target-unconfigured' ? (finding.location.objectId ?? '') : '');
}

export function findingSecondaryField(finding: FindingActionInput): {
    label: 'aliasTarget' | 'enumMember' | 'location';
    value?: string;
} {
    const enumMember = enumMemberDetails(finding);
    if (enumMember && finding.targetId) {
        return { label: 'enumMember', value: `common.members[${enumMember.index}] = ${finding.targetId}` };
    }
    if (
        finding.sourceId === 'alias' &&
        finding.instanceId === 'alias.0' &&
        finding.kind === 'alias-target' &&
        finding.targetId
    ) {
        return { label: 'aliasTarget', value: finding.targetId };
    }
    return { label: 'location' };
}

export function findingAdminDestination(finding: FindingActionInput): AdminDestination | undefined {
    const { sourceId, instanceId, location } = finding;
    const objectId = location.objectId;
    const validInstance = SAFE_INSTANCE_ID.test(instanceId) && instanceId.startsWith(`${sourceId}.`);
    const enumMember = enumMemberDetails(finding);
    if (enumMember) {
        return objectDestination(enumMember.enumId, 'openFindingObject');
    }
    if (typeof objectId === 'string' && objectId.startsWith('enum.')) {
        return undefined;
    }

    if (sourceId === 'iot') {
        if (!validInstance) {
            return undefined;
        }
        const instanceObjectId = `system.adapter.${instanceId}`;
        return !objectId || objectId === instanceObjectId
            ? instanceSettingsDestination(instanceId, 'openSourceSettings', true)
            : undefined;
    }

    if (sourceId === 'javascript') {
        if (!validInstance) {
            return undefined;
        }
        if (location.label === 'generated Blockly code') {
            const instanceNumber = instanceId.slice('javascript.'.length);
            return { hash: `#tab-javascript-${instanceNumber}`, label: 'openScriptsTab' };
        }
        return typeof objectId === 'string' && /^script\.js\.[A-Za-z0-9_$-]+(?:\.[A-Za-z0-9_$-]+)*$/u.test(objectId)
            ? objectDestination(objectId, 'openScriptObject')
            : undefined;
    }

    if (sourceId === 'yahka') {
        return validInstance ? instanceSettingsDestination(instanceId, 'openYahkaSettings') : undefined;
    }

    if (
        sourceId === 'alias' &&
        instanceId === 'alias.0' &&
        typeof objectId === 'string' &&
        objectId.startsWith('alias.0.') &&
        SAFE_ALIAS_OBJECT_ID.test(objectId)
    ) {
        return objectDestination(objectId, 'openFindingObject');
    }
    if (sourceId === 'alias') {
        return undefined;
    }

    if (validInstance) {
        const instanceObjectId = `system.adapter.${instanceId}`;
        if (objectId === instanceObjectId) {
            return instanceSettingsDestination(instanceId, 'openSourceSettings', sourceId === 'iot');
        }
        if (typeof objectId === 'string' && SAFE_OBJECT_ID.test(objectId)) {
            return objectDestination(objectId, 'openFindingObject');
        }
        if (!objectId) {
            return instanceSettingsDestination(instanceId, 'openSourceSettings', sourceId === 'iot');
        }
    }

    if (typeof objectId === 'string' && SAFE_OBJECT_ID.test(objectId)) {
        return objectDestination(objectId, 'openFindingObject');
    }

    return undefined;
}

export function validAliasDeletionPreparation(value: unknown, reportId: string, keys: string[]): boolean {
    if (!value || typeof value !== 'object') {
        return false;
    }
    const data = value as Record<string, any>;
    const coverage = ['complete', 'partial', 'not-installed', 'skipped', 'error'];
    return (
        typeof data.preparationId === 'string' &&
        data.preparationId.length > 0 &&
        data.reportId === reportId &&
        coverage.includes(data.reportCoverage) &&
        coverage.includes(data.inboundCoverage) &&
        Array.isArray(data.inboundDiagnostics) &&
        data.inboundDiagnostics.every((item: unknown) => typeof item === 'string') &&
        Number.isInteger(data.count) &&
        data.count > 0 &&
        data.count <= keys.length &&
        Array.isArray(data.items) &&
        data.items.length === data.count &&
        data.items.every(
            (item: any) =>
                item &&
                keys.includes(item.key) &&
                typeof item.aliasId === 'string' &&
                typeof item.targetId === 'string' &&
                item.inbound &&
                Number.isInteger(item.inbound.count) &&
                Array.isArray(item.inbound.references) &&
                item.inbound.references.every(
                    (ref: any) =>
                        ref &&
                        typeof ref.sourceId === 'string' &&
                        typeof ref.usage === 'string' &&
                        typeof ref.kind === 'string' &&
                        ref.location &&
                        typeof ref.location === 'object',
                ),
        ) &&
        data.backup?.ready === true &&
        typeof data.backup.backupId === 'string' &&
        typeof data.backup.fileName === 'string' &&
        typeof data.backup.byteLength === 'number'
    );
}
