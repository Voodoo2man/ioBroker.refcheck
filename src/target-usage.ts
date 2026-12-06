import type { Candidate, Location } from './model';

export const maxTargetStatesPerFamily = 100_000;
const maxTrackedTargets = maxTargetStatesPerFamily * 3;
const maxTargetIdLength = 2048;
const maxLocationsPerTarget = 2;
function isConcreteStateId(value: string): boolean {
    if (['*', '?', '[', ']'].some(character => value.includes(character))) {
        return false;
    }
    for (const character of value) {
        const code = character.codePointAt(0);
        if (code === undefined || code < 32 || (code >= 127 && code <= 159)) {
            return false;
        }
    }
    return true;
}

export type TargetFamily = 'alias' | 'user-data' | 'custom-data';
export type TargetUsageStatus = 'used' | 'not-referenced' | 'unknown';

export interface TargetUsageLocation {
    objectId?: string;
    file?: string;
    project?: string;
    view?: string;
    widget?: string;
    path?: (string | number)[];
    line?: number;
    column?: number;
    label?: string;
}

export interface TargetUsageReference {
    sourceId: string;
    instanceId: string;
    location: TargetUsageLocation;
}

export class TargetUsageReferencePage {
    readonly targetId: string;
    readonly offset: number;
    readonly limit: number;
    private readonly items: TargetUsageReference[] = [];
    private readonly referenceKeys = new Set<string>();
    private readonly objectLocations = new Map<string, { generic: boolean }>();
    private count = 0;
    private uncertain = false;

    constructor(targetId: string, offset: number, limit: number) {
        this.targetId = targetId;
        this.offset = offset;
        this.limit = limit;
    }

    get referenceCount(): number {
        return this.count;
    }

    get hasUncertainReference(): boolean {
        return this.uncertain;
    }

    get references(): TargetUsageReference[] {
        return [...this.items];
    }

    add(candidate: Candidate): void {
        if (candidate.targetId !== this.targetId) {
            return;
        }
        if (candidate.invalid || candidate.uncertain || candidate.kind.toLowerCase().includes('dynamic')) {
            this.uncertain = true;
            return;
        }
        const location = boundedLocation(candidate.location);
        const referenceKey = targetReferenceKey(candidate);
        if (this.referenceKeys.has(referenceKey)) {
            return;
        }
        this.referenceKeys.add(referenceKey);
        const sourceId = candidate.sourceId.slice(0, 128);
        const instanceId = candidate.instanceId.slice(0, 160);
        const objectLocation = objectLocationKey(candidate.location);
        const genericObjectReference = isObjectReferenceCandidate(candidate);
        if (objectLocation) {
            const previous = this.objectLocations.get(objectLocation);
            if (previous && (previous.generic || genericObjectReference)) {
                previous.generic ||= genericObjectReference;
                return;
            }
            if (!previous) {
                this.objectLocations.set(objectLocation, { generic: genericObjectReference });
            }
        }
        const index = this.count;
        this.count = Math.min(this.count + 1, 1_000_000);
        if (index < this.offset || this.items.length >= this.limit) {
            return;
        }
        this.items.push({ sourceId, instanceId, location });
    }
}

export interface TargetUsageItem {
    targetId: string;
    family: TargetFamily;
    status: TargetUsageStatus;
    references: TargetUsageReference[];
    referenceCount: number;
}

function boundedText(value: unknown, length: number): string | undefined {
    return typeof value === 'string' && value ? value.slice(0, length) : undefined;
}

function boundedLocation(location: Location): TargetUsageLocation {
    const path = Array.isArray(location.path)
        ? location.path
              .slice(0, 16)
              .flatMap(part =>
                  typeof part === 'string' ? [part.slice(0, 80)] : Number.isSafeInteger(part) ? [part] : [],
              )
        : undefined;
    const line = Number.isSafeInteger(location.line) && location.line! > 0 ? location.line : undefined;
    const column = Number.isSafeInteger(location.column) && location.column! > 0 ? location.column : undefined;
    return {
        ...(boundedText(location.objectId, 200) ? { objectId: boundedText(location.objectId, 200) } : {}),
        ...(boundedText(location.file, 200) ? { file: boundedText(location.file, 200) } : {}),
        ...(boundedText(location.project, 160) ? { project: boundedText(location.project, 160) } : {}),
        ...(boundedText(location.view, 160) ? { view: boundedText(location.view, 160) } : {}),
        ...(boundedText(location.widget, 160) ? { widget: boundedText(location.widget, 160) } : {}),
        ...(path?.length ? { path } : {}),
        ...(line ? { line } : {}),
        ...(column ? { column } : {}),
        ...(boundedText(location.label, 160) ? { label: boundedText(location.label, 160) } : {}),
    };
}

function targetReferenceKey(candidate: Pick<Candidate, 'sourceId' | 'instanceId' | 'location'>): string {
    const { location } = candidate;
    return JSON.stringify([
        candidate.sourceId,
        candidate.instanceId,
        location.objectId ?? null,
        location.file ?? null,
        location.project ?? null,
        location.view ?? null,
        location.widget ?? null,
        location.path ?? null,
        location.line ?? null,
        location.column ?? null,
        location.label ?? null,
    ]);
}

function objectLocationKey(location: Pick<Location, 'objectId' | 'path'>): string | undefined {
    return location.objectId && location.path?.length ? JSON.stringify([location.objectId, location.path]) : undefined;
}

function isObjectReferenceCandidate(candidate: Candidate): boolean {
    return (
        candidate.sourceId === 'object-configuration' ||
        candidate.sourceId === 'enum-reference' ||
        candidate.kind === 'object-reference' ||
        candidate.kind === 'enum-member'
    );
}

export function targetFamily(id: string): TargetFamily | undefined {
    if (id.startsWith('alias.0.') && id.length > 'alias.0.'.length) {
        return 'alias';
    }
    if (id.startsWith('0_userdata.0.') && id.length > '0_userdata.0.'.length) {
        return 'user-data';
    }
    return undefined;
}

export function isTargetUsageId(value: unknown): value is string {
    return (
        typeof value === 'string' &&
        value.length <= maxTargetIdLength &&
        value.trim() === value &&
        value.includes('.') &&
        !value.startsWith('.') &&
        !value.endsWith('.') &&
        !value.includes('..') &&
        isConcreteStateId(value)
    );
}

function isTargetFamilyPrefix(id: string): boolean {
    const trimmed = id.trim();
    return trimmed.startsWith('alias.0.') || trimmed.startsWith('0_userdata.0.');
}

export class TargetReferenceIndex {
    private readonly customTargets = new Set<string>();
    private readonly references = new Map<
        string,
        {
            items: TargetUsageReference[];
            count: number;
            referenceKeys: Set<string>;
            objectLocations: Map<string, { generic: boolean }>;
        }
    >();
    private readonly uncertain = new Set<string>();
    private uncertainSource = false;
    private limited = false;
    private incomplete = false;

    get limitHit(): boolean {
        return this.limited;
    }

    get hasUncertainReferences(): boolean {
        return this.uncertainSource || this.uncertain.size > 0;
    }

    addCustomTargets(targetIds: readonly string[]): void {
        for (const targetId of targetIds) {
            if (!isConcreteStateId(targetId) || targetFamily(targetId)) {
                continue;
            }
            if (this.customTargets.size >= maxTrackedTargets) {
                this.limited = true;
                return;
            }
            this.customTargets.add(targetId);
        }
    }

    markUncertainSource(): void {
        this.uncertainSource = true;
    }

    markIncomplete(): void {
        this.incomplete = true;
    }

    add(candidate: Candidate): void {
        const targetId = candidate.targetId;
        const dynamic = candidate.uncertain === true || candidate.kind.toLowerCase().includes('dynamic');
        if (typeof targetId !== 'string' || !targetId) {
            this.uncertainSource ||= dynamic;
            return;
        }
        if (targetId.trim() !== targetId || (!targetFamily(targetId) && !this.customTargets.has(targetId))) {
            this.uncertainSource ||= isTargetFamilyPrefix(targetId);
            return;
        }
        if (targetId.length > maxTargetIdLength) {
            this.limited = true;
            this.uncertainSource ||= dynamic;
            return;
        }

        const confident =
            !candidate.invalid && !candidate.uncertain && !candidate.kind.toLowerCase().includes('dynamic');
        if (!confident) {
            if (!this.uncertain.has(targetId) && this.uncertain.size >= maxTrackedTargets) {
                this.limited = true;
                return;
            }
            this.uncertain.add(targetId);
            return;
        }

        let entry = this.references.get(targetId);
        if (!entry) {
            if (this.references.size >= maxTrackedTargets) {
                this.limited = true;
                return;
            }
            entry = { items: [], count: 0, referenceKeys: new Set(), objectLocations: new Map() };
            this.references.set(targetId, entry);
        }
        const location = boundedLocation(candidate.location);
        const referenceKey = targetReferenceKey(candidate);
        if (entry.referenceKeys.has(referenceKey)) {
            return;
        }
        entry.referenceKeys.add(referenceKey);
        const sourceId = candidate.sourceId.slice(0, 128);
        const instanceId = candidate.instanceId.slice(0, 160);
        const objectLocation = objectLocationKey(candidate.location);
        const genericObjectReference = isObjectReferenceCandidate(candidate);
        if (objectLocation) {
            const previous = entry.objectLocations.get(objectLocation);
            if (previous && (previous.generic || genericObjectReference)) {
                previous.generic ||= genericObjectReference;
                return;
            }
            if (!previous) {
                entry.objectLocations.set(objectLocation, { generic: genericObjectReference });
            }
        }
        entry.count = Math.min(entry.count + 1, 1_000_000);
        if (entry.items.length < maxLocationsPerTarget) {
            entry.items.push({ sourceId, instanceId, location });
        }
    }

    rows(objects: readonly ioBroker.Object[]): TargetUsageItem[] {
        return objects
            .flatMap(object => {
                if (object.type !== 'state' || typeof object._id !== 'string') {
                    return [];
                }
                const family =
                    targetFamily(object._id) ?? (this.customTargets.has(object._id) ? 'custom-data' : undefined);
                if (!family) {
                    return [];
                }
                const entry = this.references.get(object._id);
                const references = entry?.items ?? [];
                const status: TargetUsageStatus = references.length
                    ? 'used'
                    : this.uncertain.has(object._id) || this.limited || this.incomplete
                      ? 'unknown'
                      : 'not-referenced';
                return [
                    {
                        targetId: object._id,
                        family,
                        status,
                        references,
                        referenceCount: entry?.count ?? 0,
                    },
                ];
            })
            .sort((a, b) => a.targetId.localeCompare(b.targetId));
    }
}
