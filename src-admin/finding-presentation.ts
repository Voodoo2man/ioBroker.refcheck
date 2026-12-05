import type { Finding } from '../src/model';

type FindingPresentation = Pick<Finding, 'kind' | 'outcome'>;
type GuidanceKeys = readonly [meaning: string, action: string];

type SourceLineFinding = Pick<Finding, 'sourceId' | 'kind' | 'outcome' | 'stale' | 'location'>;

export function formatJavaScriptScriptPath(objectId?: string): string | undefined {
    if (!objectId?.startsWith('script.js.')) {
        return undefined;
    }
    const path = objectId.slice('script.js.'.length).split('.');
    return path.length && path.every(Boolean) ? path.join(' / ') : undefined;
}

export function javascriptSourceLineLocation(
    finding: SourceLineFinding,
): { objectId: string; line: number } | undefined {
    const { objectId, line } = finding.location;
    if (
        finding.sourceId !== 'javascript' ||
        (finding.outcome !== 'missing' &&
            finding.outcome !== 'dynamic' &&
            !(finding.outcome === 'invalid' && finding.kind === 'javascript-target-unconfigured')) ||
        finding.stale ||
        typeof objectId !== 'string' ||
        typeof line !== 'number' ||
        !Number.isSafeInteger(line) ||
        line <= 0
    ) {
        return undefined;
    }
    return { objectId, line };
}

const outcomeLabels: Record<Finding['outcome'], string> = {
    missing: 'missing',
    'type-conflict': 'typeConflict',
    dynamic: 'dynamic',
    unresolved: 'unresolved',
    invalid: 'invalid',
};

const outcomeGuidance: Record<Finding['outcome'], GuidanceKeys> = {
    missing: ['meaningMissing', 'actionMissing'],
    'type-conflict': ['meaningTypeConflict', 'actionTypeConflict'],
    dynamic: ['meaningDynamic', 'actionDynamic'],
    unresolved: ['meaningUnresolved', 'actionUnresolved'],
    invalid: ['meaningInvalid', 'actionInvalid'],
};

export function findingLabelKey(finding: FindingPresentation): string {
    if (finding.kind === 'enum-member' && finding.outcome === 'missing') {
        return 'enumMemberError';
    }
    if (finding.kind === 'alias-target-unconfigured') {
        return 'aliasWithoutTarget';
    }
    if (finding.kind === 'alias-target' && finding.outcome === 'invalid') {
        return 'aliasToAlias';
    }
    if (finding.kind === 'yahka-device-unbound') {
        return 'yahkaWithoutBinding';
    }
    if (finding.kind === 'yahka-target-unconfigured') {
        return 'yahkaWithoutTarget';
    }
    if (finding.kind === 'javascript-target-unconfigured') {
        return 'javascriptTargetUnconfigured';
    }
    return outcomeLabels[finding.outcome];
}

export function findingActionKey(finding: FindingPresentation): string | undefined {
    return finding.kind === 'enum-member' && finding.outcome === 'missing' ? 'removeEnumMember' : undefined;
}

export function findingGuidanceKeys(finding: FindingPresentation): GuidanceKeys {
    if (finding.kind === 'enum-member' && finding.outcome === 'missing') {
        return ['meaningEnumMemberMissing', 'actionEnumMemberMissing'];
    }
    if (finding.kind === 'alias-target-unconfigured') {
        return ['meaningAliasWithoutTarget', 'actionAliasWithoutTarget'];
    }
    if (finding.kind === 'alias-target') {
        if (finding.outcome === 'invalid') {
            return ['meaningAliasToAlias', 'actionAliasToAlias'];
        }
        if (finding.outcome === 'missing') {
            return ['meaningAliasTargetMissing', 'actionAliasTargetMissing'];
        }
    }
    if (finding.kind === 'yahka-device-unbound') {
        return ['meaningYahkaUnbound', 'actionYahkaUnbound'];
    }
    if (finding.kind === 'yahka-target-unconfigured') {
        return ['meaningYahkaTargetUnconfigured', 'actionYahkaTargetUnconfigured'];
    }
    if (finding.kind === 'javascript-target-unconfigured') {
        return ['meaningJavascriptTargetUnconfigured', 'actionJavascriptTargetUnconfigured'];
    }
    return outcomeGuidance[finding.outcome];
}
