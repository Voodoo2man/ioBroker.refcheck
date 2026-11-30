import type { Finding } from '../src/model';

type FindingActionInput = Pick<Finding, 'sourceId' | 'instanceId' | 'targetId' | 'kind' | 'location'>;

type DestinationLabel =
    'openScriptsTab' | 'openScriptObject' | 'openYahkaSettings' | 'openSourceSettings' | 'openFindingObject';

export interface AdminDestination {
    hash: string;
    label: DestinationLabel;
}

export function opensAdminDestinationInNewTab(destination: AdminDestination): boolean {
    return destination.label === 'openScriptObject' || destination.label === 'openScriptsTab';
}

const SAFE_OBJECT_ID = /^[A-Za-z0-9_$-]+(?:\.[A-Za-z0-9_$-]+)*$/u;
const SAFE_INSTANCE_ID = /^[A-Za-z0-9_$-]+\.\d+$/u;

function objectDestination(objectId: string, label: DestinationLabel): AdminDestination {
    return { hash: `#tab-objects/edit/${encodeURIComponent(objectId)}`, label };
}

function instanceSettingsDestination(instanceId: string, label: DestinationLabel): AdminDestination {
    const objectId = `system.adapter.${instanceId}`;
    return { hash: `#tab-instances/config/${encodeURIComponent(objectId)}`, label };
}

export function findingId(finding: FindingActionInput): string {
    if (finding.sourceId === 'alias' && finding.instanceId === 'alias.0' && finding.kind === 'alias-target') {
        return finding.location.objectId ?? '';
    }
    return finding.targetId || (finding.kind === 'alias-target-unconfigured' ? (finding.location.objectId ?? '') : '');
}

export function findingSecondaryField(finding: FindingActionInput): {
    label: 'aliasTarget' | 'location';
    value?: string;
} {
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
        SAFE_OBJECT_ID.test(objectId)
    ) {
        return objectDestination(objectId, 'openFindingObject');
    }
    if (sourceId === 'alias') {
        return undefined;
    }

    if (validInstance) {
        const instanceObjectId = `system.adapter.${instanceId}`;
        if (objectId === instanceObjectId) {
            return instanceSettingsDestination(instanceId, 'openSourceSettings');
        }
        if (typeof objectId === 'string' && SAFE_OBJECT_ID.test(objectId)) {
            return objectDestination(objectId, 'openFindingObject');
        }
        if (!objectId) {
            return instanceSettingsDestination(instanceId, 'openSourceSettings');
        }
    }

    if (typeof objectId === 'string' && SAFE_OBJECT_ID.test(objectId)) {
        return objectDestination(objectId, 'openFindingObject');
    }

    return undefined;
}
