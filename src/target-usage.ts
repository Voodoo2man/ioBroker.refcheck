import type { Candidate, Location } from './model';

const maxTrackedTargets = 5000;
const maxTargetIdLength = 2048;
const maxLocationsPerTarget = 2;

export type TargetFamily = 'alias' | 'user-data';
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
        const index = this.count;
        this.count = Math.min(this.count + 1, 1_000_000);
        if (index < this.offset || this.items.length >= this.limit) {
            return;
        }
        this.items.push({
            sourceId: candidate.sourceId.slice(0, 128),
            instanceId: candidate.instanceId.slice(0, 160),
            location: boundedLocation(candidate.location),
        });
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
        !Array.from(value).some(character => character.charCodeAt(0) < 32 || character === '*' || character === '?') &&
        targetFamily(value) !== undefined
    );
}

function isTargetFamilyPrefix(id: string): boolean {
    const trimmed = id.trim();
    return trimmed.startsWith('alias.0.') || trimmed.startsWith('0_userdata.0.');
}

export class TargetReferenceIndex {
    private readonly references = new Map<string, { items: TargetUsageReference[]; count: number }>();
    private readonly uncertain = new Set<string>();
    private uncertainSource = false;
    private limited = false;

    get limitHit(): boolean {
        return this.limited;
    }

    get hasUncertainReferences(): boolean {
        return this.uncertainSource || this.uncertain.size > 0;
    }

    add(candidate: Candidate): void {
        const targetId = candidate.targetId;
        const dynamic = candidate.uncertain === true || candidate.kind.toLowerCase().includes('dynamic');
        if (typeof targetId !== 'string' || !targetId) {
            this.uncertainSource ||= dynamic;
            return;
        }
        if (targetId.trim() !== targetId || !targetFamily(targetId)) {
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
            entry = { items: [], count: 0 };
            this.references.set(targetId, entry);
        }
        entry.count = Math.min(entry.count + 1, 1_000_000);
        if (entry.items.length < maxLocationsPerTarget) {
            const reference: TargetUsageReference = {
                sourceId: candidate.sourceId.slice(0, 128),
                instanceId: candidate.instanceId.slice(0, 160),
                location: boundedLocation(candidate.location),
            };
            const duplicate = entry.items.some(
                item =>
                    item.sourceId === reference.sourceId &&
                    item.instanceId === reference.instanceId &&
                    JSON.stringify(item.location) === JSON.stringify(reference.location),
            );
            if (!duplicate) {
                entry.items.push(reference);
            }
        }
    }

    rows(objects: readonly ioBroker.Object[], collectionComplete: boolean): TargetUsageItem[] {
        return objects
            .flatMap(object => {
                if (object.type !== 'state' || typeof object._id !== 'string') {
                    return [];
                }
                const family = targetFamily(object._id);
                if (!family) {
                    return [];
                }
                const entry = this.references.get(object._id);
                const references = entry?.items ?? [];
                const complete =
                    collectionComplete && !this.limited && !this.uncertainSource && !this.uncertain.has(object._id);
                const status: TargetUsageStatus = references.length ? 'used' : complete ? 'not-referenced' : 'unknown';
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
