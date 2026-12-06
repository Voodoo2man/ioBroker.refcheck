import type { Finding } from '../src/model';

type FindingActionInput = Pick<
    Finding,
    'sourceId' | 'instanceId' | 'targetId' | 'kind' | 'outcome' | 'stale' | 'inactive' | 'location'
>;

type DestinationLabel =
    | 'openScriptsTab'
    | 'openScriptObject'
    | 'openYahkaSettings'
    | 'openSourceSettings'
    | 'openFindingObject'
    | 'openVis2Editor'
    | 'openAuraFrontend';

export interface AdminDestination {
    hash?: string;
    label: DestinationLabel;
    openInNewTab?: boolean;
}

interface Vis2WebInstance {
    common?: { enabled?: boolean; host?: string };
    native?: {
        bind?: unknown;
        ip?: unknown;
        port?: unknown;
        protocol?: unknown;
        secure?: unknown;
    };
}

interface AuraInstance {
    _id?: string;
    common?: {
        enabled?: boolean;
        host?: string;
        localLinks?: { frontend?: { link?: unknown } };
    };
    native?: {
        bind?: unknown;
        ip?: unknown;
        port?: unknown;
        secure?: unknown;
        ownPort?: unknown;
        webInstance?: unknown;
    };
}

interface AuraWebInstance {
    _id?: string;
    common?: { enabled?: boolean; host?: string };
    native?: { bind?: unknown; ip?: unknown; port?: unknown; secure?: unknown };
}

export function resolveVis2EditorUrl(
    linkTemplate: unknown,
    webInstances: readonly Vis2WebInstance[],
    vis2Host: string | undefined,
    adminHost: string | undefined,
    browserHostname: string,
    hostAddresses: readonly string[] = [],
): string | undefined {
    if (typeof linkTemplate !== 'string' || !vis2Host || !browserHostname) {
        return undefined;
    }

    const matchingWebInstances = webInstances.filter(
        instance => instance.common?.enabled === true && instance.common.host === vis2Host,
    );
    if (matchingWebInstances.length !== 1) {
        return undefined;
    }

    const web = matchingWebInstances[0];
    const native = web.native;
    if (!native) {
        return undefined;
    }

    const protocolValue = native.secure === undefined ? native.protocol : native.secure;
    const protocol =
        protocolValue === true || protocolValue === 'true'
            ? 'https'
            : protocolValue === false || protocolValue === 'false'
              ? 'http'
              : typeof protocolValue === 'string'
                ? protocolValue.replace(/:$/u, '')
                : '';
    if (protocol !== 'http' && protocol !== 'https') {
        return undefined;
    }

    const rawPort = native.port;
    let port =
        typeof rawPort === 'number'
            ? rawPort
            : typeof rawPort === 'string' && /^\d+$/u.test(rawPort)
              ? Number(rawPort)
              : Number.NaN;
    if (rawPort === undefined || rawPort === null || rawPort === '' || rawPort === 0 || rawPort === '0') {
        port = protocol === 'https' ? 443 : 80;
    }
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        return undefined;
    }

    const configuredAddress = typeof native.bind === 'string' && native.bind ? native.bind : native.ip;
    const isWildcard =
        typeof configuredAddress !== 'string' ||
        !configuredAddress ||
        configuredAddress === '0.0.0.0' ||
        configuredAddress === '::' ||
        configuredAddress === '*';
    let hostname: string;
    if (typeof configuredAddress === 'string' && !isWildcard) {
        hostname = configuredAddress;
    } else if (web.common?.host === adminHost) {
        hostname = browserHostname;
    } else {
        const browserIsIpv4 = /^\d{1,3}(?:\.\d{1,3}){3}$/u.test(browserHostname);
        const browserIsIpv6 = browserHostname.includes(':');
        const candidates = hostAddresses.filter(address => {
            if (
                !address ||
                address === '0.0.0.0' ||
                address === '::' ||
                address === '::1' ||
                address.startsWith('127.')
            ) {
                return false;
            }
            if (browserIsIpv4 && !address.includes('.')) {
                return false;
            }
            return !browserIsIpv6 || address.includes(':');
        });
        if (candidates.length !== 1) {
            return undefined;
        }
        hostname = candidates[0];
    }

    if (!hostname || /[\s/@?#]/u.test(hostname)) {
        return undefined;
    }
    const urlTemplate = linkTemplate
        .replaceAll('%web_protocol%', protocol)
        .replaceAll('%ip%', hostname.includes(':') && !hostname.startsWith('[') ? `[${hostname}]` : hostname)
        .replaceAll('%web_port%', String(port));
    if (/%[a-z][a-z0-9_]*%/iu.test(urlTemplate)) {
        return undefined;
    }
    try {
        const url = new URL(urlTemplate);
        return url.protocol === `${protocol}:` ? url.href : undefined;
    } catch {
        return undefined;
    }
}

function safeFrontendUrl(value: string): string | undefined {
    if (/[\p{Cc}\s]/u.test(value)) {
        return undefined;
    }
    try {
        const url = new URL(value);
        return (url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password
            ? url.href
            : undefined;
    } catch {
        return undefined;
    }
}

export async function resolveAuraFrontendUrl(
    findingInstanceId: string,
    auraInstances: readonly AuraInstance[],
    webInstances: readonly AuraWebInstance[],
    adminHost: string | undefined,
    browserHostname: string,
    getHostAddresses: (host: string) => Promise<readonly string[]>,
): Promise<string | undefined> {
    if (!/^aura\.\d+$/u.test(findingInstanceId) || !browserHostname) {
        return undefined;
    }

    const matchingAuraInstances = auraInstances.filter(
        instance => instance._id === `system.adapter.${findingInstanceId}`,
    );
    if (matchingAuraInstances.length !== 1) {
        return undefined;
    }
    const aura = matchingAuraInstances[0];
    if (aura.common?.enabled !== true || !aura.native) {
        return undefined;
    }
    const linkTemplate = aura.common.localLinks?.frontend?.link;
    if (typeof linkTemplate !== 'string') {
        return undefined;
    }

    const placeholders = [...linkTemplate.matchAll(/%([a-z][a-z0-9_]*)%/giu)];
    if (!placeholders.length) {
        return safeFrontendUrl(linkTemplate);
    }
    if (placeholders.some(([, name]) => !['protocol', 'ip', 'port'].includes(name.toLowerCase()))) {
        return undefined;
    }

    let templatePath: string;
    try {
        templatePath = new URL(
            linkTemplate
                .replaceAll('%protocol%', 'http')
                .replaceAll('%ip%', 'aura-link.invalid')
                .replaceAll('%port%', '1'),
        ).pathname;
    } catch {
        return undefined;
    }
    const usesWebExtension = templatePath === '/aura' || templatePath.startsWith('/aura/');
    let endpoint: AuraInstance | AuraWebInstance = aura;
    if (usesWebExtension) {
        const webInstanceId = aura.native.webInstance;
        if (typeof webInstanceId !== 'string' || !/^web\.\d+$/u.test(webInstanceId)) {
            return undefined;
        }
        const matchingWebInstances = webInstances.filter(
            instance => instance._id === `system.adapter.${webInstanceId}`,
        );
        if (matchingWebInstances.length !== 1 || matchingWebInstances[0].common?.enabled !== true) {
            return undefined;
        }
        endpoint = matchingWebInstances[0];
    } else if (aura.native.ownPort === false) {
        return undefined;
    }

    const native = endpoint.native;
    if (!native) {
        return undefined;
    }
    let resolved = linkTemplate;
    if (placeholders.some(([, name]) => name.toLowerCase() === 'protocol')) {
        const secure = native.secure;
        const protocol =
            secure === true || secure === 'true'
                ? 'https'
                : secure === false || secure === 'false'
                  ? 'http'
                  : undefined;
        if (!protocol) {
            return undefined;
        }
        resolved = resolved.replaceAll('%protocol%', protocol);
    }
    if (placeholders.some(([, name]) => name.toLowerCase() === 'port')) {
        const rawPort = native.port;
        const port =
            typeof rawPort === 'number'
                ? rawPort
                : typeof rawPort === 'string' && /^\d+$/u.test(rawPort)
                  ? Number(rawPort)
                  : Number.NaN;
        if (!Number.isInteger(port) || port < 1 || port > 65535) {
            return undefined;
        }
        resolved = resolved.replaceAll('%port%', String(port));
    }
    if (placeholders.some(([, name]) => name.toLowerCase() === 'ip')) {
        const configuredAddress = typeof native.bind === 'string' && native.bind ? native.bind : native.ip;
        const isWildcard =
            typeof configuredAddress !== 'string' ||
            !configuredAddress ||
            configuredAddress === '0.0.0.0' ||
            configuredAddress === '::' ||
            configuredAddress === '*';
        let hostname: string;
        if (!isWildcard) {
            hostname = configuredAddress.trim();
            if (
                !hostname ||
                /[\s/@?#%]/u.test(hostname) ||
                hostname.toLowerCase() === 'localhost' ||
                hostname === '::1' ||
                hostname.startsWith('127.')
            ) {
                return undefined;
            }
        } else {
            const endpointHost = endpoint.common?.host;
            if (!endpointHost) {
                return undefined;
            }
            if (endpointHost === adminHost) {
                hostname = browserHostname;
            } else {
                let addresses: readonly string[];
                try {
                    addresses = await getHostAddresses(endpointHost);
                } catch {
                    return undefined;
                }
                const browserIsIpv4 = /^\d{1,3}(?:\.\d{1,3}){3}$/u.test(browserHostname);
                const browserIsIpv6 = browserHostname.includes(':');
                const candidates = addresses.filter(address => {
                    if (
                        !address ||
                        address === '0.0.0.0' ||
                        address === '::' ||
                        address === '::1' ||
                        address.startsWith('127.')
                    ) {
                        return false;
                    }
                    if (browserIsIpv4 && !address.includes('.')) {
                        return false;
                    }
                    return !browserIsIpv6 || address.includes(':');
                });
                if (candidates.length !== 1) {
                    return undefined;
                }
                hostname = candidates[0];
            }
        }
        const formattedHost = hostname.includes(':') && !hostname.startsWith('[') ? `[${hostname}]` : hostname;
        resolved = resolved.replaceAll('%ip%', formattedHost);
    }

    if (/%[a-z][a-z0-9_]*%/iu.test(resolved)) {
        return undefined;
    }
    return safeFrontendUrl(resolved);
}

export function opensAdminDestinationInNewTab(destination: AdminDestination): boolean {
    return (
        destination.openInNewTab === true ||
        destination.label === 'openScriptObject' ||
        destination.label === 'openScriptsTab' ||
        destination.label === 'openYahkaSettings' ||
        destination.label === 'openVis2Editor' ||
        destination.label === 'openAuraFrontend'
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

    if (sourceId === 'text2command') {
        if (!validInstance) {
            return undefined;
        }
        const instanceObjectId = `system.adapter.${instanceId}`;
        if (!objectId || objectId === instanceObjectId) {
            const instanceNumber = instanceId.slice('text2command.'.length);
            return { hash: `#tab-text2command-${instanceNumber}`, label: 'openSourceSettings' };
        }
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

export function findingDetailAdminDestination(finding: FindingActionInput): AdminDestination | undefined {
    if (finding.sourceId === 'aura') {
        return SAFE_INSTANCE_ID.test(finding.instanceId) && finding.instanceId.startsWith('aura.')
            ? { label: 'openAuraFrontend', openInNewTab: true }
            : undefined;
    }
    if (finding.sourceId === 'vis-2') {
        return SAFE_INSTANCE_ID.test(finding.instanceId) && finding.instanceId.startsWith('vis-2.')
            ? { label: 'openVis2Editor', openInNewTab: true }
            : undefined;
    }
    return findingAdminDestination(finding);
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
