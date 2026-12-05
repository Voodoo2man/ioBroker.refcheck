import { createHash } from 'node:crypto';
import type { Candidate, Coverage, Location } from './model';

const maxTrackedReferences = 20_000;

export type ReferenceConfidence = 'confirmed' | 'uncertain';
export type ReferenceSearchSort = 'source' | 'location' | 'usage' | 'target';
export type ReferenceNodeKind = 'target' | 'script' | 'visualization' | 'alias' | 'enum' | 'object' | 'adapter';

export interface ReferenceHit {
    id: string;
    targetId: string;
    sourceId: string;
    instanceId: string;
    usage: Candidate['usage'];
    kind: string;
    confidence: ReferenceConfidence;
    inactive: boolean;
    location: Location;
}

export interface ReferenceGraphNode {
    id: string;
    kind: ReferenceNodeKind;
    label: string;
    target: boolean;
}

export interface ReferenceGraphEdge {
    id: string;
    source: string;
    target: string;
    usage: Candidate['usage'];
    confidence: ReferenceConfidence;
    inactive: boolean;
    referenceCount: number;
    references: { id: string; location: Location }[];
}

export interface ReferenceGraph {
    nodes: ReferenceGraphNode[];
    edges: ReferenceGraphEdge[];
    coverage: Coverage;
    truncated: boolean;
    nextPage?: number;
    scanId: string;
    createdAt: number;
}

export interface ReferenceSearchPage {
    scanId: string;
    createdAt: number;
    targetId: string;
    targetExists: boolean;
    targetType?: string;
    offset: number;
    limit: number;
    total: number;
    coverage: Coverage;
    sources: { sourceId: string; instanceId: string; coverage: Coverage; diagnostics: string[] }[];
    diagnostics: string[];
    references: ReferenceHit[];
    graph: ReferenceGraph;
    truncated: boolean;
    nextPage?: number;
}

function digest(value: string): string {
    return createHash('sha256').update(value).digest('hex').slice(0, 24);
}

function boundedText(value: unknown, length: number): string | undefined {
    return typeof value === 'string' && value ? value.slice(0, length) : undefined;
}

function boundedLocation(location: Location): Location {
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
        ...(boundedText(location.objectId, 400) ? { objectId: boundedText(location.objectId, 400) } : {}),
        ...(boundedText(location.file, 200) ? { file: boundedText(location.file, 200) } : {}),
        ...(boundedText(location.project, 160) ? { project: boundedText(location.project, 160) } : {}),
        ...(boundedText(location.view, 160) ? { view: boundedText(location.view, 160) } : {}),
        ...(boundedText(location.widget, 160) ? { widget: boundedText(location.widget, 160) } : {}),
        ...(path?.length ? { path } : {}),
        ...(line ? { line } : {}),
        ...(column ? { column } : {}),
        ...(location.label === 'generated Blockly code' ? { label: location.label } : {}),
    };
}

function locationKey(location: Location): string {
    return JSON.stringify([
        location.objectId ?? null,
        location.file ?? null,
        location.project ?? null,
        location.view ?? null,
        location.widget ?? null,
        location.path ?? null,
        location.line ?? null,
        location.column ?? null,
    ]);
}

function isGenericObjectReference(hit: ReferenceHit): boolean {
    return hit.sourceId === 'object-configuration' || hit.sourceId === 'enum-reference';
}

function referenceKey(candidate: Candidate): string {
    return JSON.stringify([
        candidate.sourceId,
        candidate.instanceId,
        candidate.targetId,
        candidate.usage,
        candidate.kind,
        locationKey(candidate.location),
    ]);
}

function searchableText(hit: ReferenceHit): string {
    const location = hit.location;
    return [
        hit.targetId,
        hit.sourceId,
        hit.instanceId,
        hit.usage,
        hit.kind,
        location.objectId,
        location.file,
        location.project,
        location.view,
        location.widget,
        location.path?.join('.'),
        location.line,
        location.column,
    ]
        .filter(value => value !== undefined)
        .join(' ')
        .toLowerCase();
}

function compareReferences(a: ReferenceHit, b: ReferenceHit, sort: ReferenceSearchSort): number {
    if (sort === 'location') {
        return (
            (a.location.objectId ?? a.location.file ?? '').localeCompare(
                b.location.objectId ?? b.location.file ?? '',
            ) ||
            (a.location.line ?? 0) - (b.location.line ?? 0) ||
            a.id.localeCompare(b.id)
        );
    }
    if (sort === 'usage') {
        return a.usage.localeCompare(b.usage) || a.sourceId.localeCompare(b.sourceId) || a.id.localeCompare(b.id);
    }
    if (sort === 'target') {
        return a.targetId.localeCompare(b.targetId) || a.sourceId.localeCompare(b.sourceId) || a.id.localeCompare(b.id);
    }
    return (
        a.sourceId.localeCompare(b.sourceId) ||
        a.instanceId.localeCompare(b.instanceId) ||
        (a.location.objectId ?? a.location.file ?? '').localeCompare(b.location.objectId ?? b.location.file ?? '') ||
        (a.location.line ?? 0) - (b.location.line ?? 0) ||
        (a.location.column ?? 0) - (b.location.column ?? 0) ||
        a.id.localeCompare(b.id)
    );
}

function sourceNode(hit: ReferenceHit): ReferenceGraphNode {
    const owner = hit.location.objectId;
    const identity = JSON.stringify([hit.sourceId, hit.instanceId, owner ?? null]);
    const kind: ReferenceNodeKind =
        hit.sourceId === 'javascript' || owner?.startsWith('script.js.')
            ? 'script'
            : hit.sourceId === 'vis-2'
              ? 'visualization'
              : hit.sourceId === 'alias'
                ? 'alias'
                : hit.sourceId === 'enum-reference' || owner?.startsWith('enum.')
                  ? 'enum'
                  : hit.sourceId === 'object-configuration'
                    ? 'object'
                    : 'adapter';
    const label = owner || `${hit.sourceId}${hit.instanceId ? ` · ${hit.instanceId}` : ''}`;
    return { id: `source:${digest(identity)}`, kind, label: label.slice(0, 240), target: false };
}

export function isReferenceId(value: unknown): value is string {
    return (
        typeof value === 'string' &&
        value.length > 0 &&
        value.length <= 2048 &&
        value.trim() === value &&
        value.includes('.') &&
        !value.includes('..') &&
        !Array.from(value).some(character => character.charCodeAt(0) < 32 || character === '*' || character === '?')
    );
}

export class ReferenceSearchIndex {
    private readonly references = new Map<string, ReferenceHit>();
    private readonly ownerLocations = new Map<string, string>();
    private readonly javascriptApiLocations = new Set<string>();
    private limited = false;

    constructor(
        readonly targetId: string,
        readonly offset: number,
        readonly limit: number,
        private readonly sourceId?: string,
        private readonly usage?: Candidate['usage'],
    ) {}

    get truncated(): boolean {
        return this.limited;
    }

    add(candidate: Candidate): void {
        if (
            candidate.targetId !== this.targetId ||
            (this.sourceId !== undefined && candidate.sourceId !== this.sourceId) ||
            (this.usage !== undefined && candidate.usage !== this.usage)
        ) {
            return;
        }
        const location = boundedLocation(candidate.location);
        if (
            candidate.sourceId === 'javascript' &&
            candidate.kind === 'javascript-text-literal' &&
            location.objectId &&
            location.line &&
            location.column &&
            this.javascriptApiLocations.has(
                JSON.stringify([location.objectId, candidate.targetId, location.line, location.column]),
            )
        ) {
            return;
        }
        const confidence: ReferenceConfidence =
            candidate.invalid || candidate.uncertain || candidate.kind.toLowerCase().includes('dynamic')
                ? 'uncertain'
                : 'confirmed';
        const hit: ReferenceHit = {
            id: digest(referenceKey(candidate)),
            targetId: this.targetId,
            sourceId: candidate.sourceId.slice(0, 128),
            instanceId: candidate.instanceId.slice(0, 160),
            usage: candidate.usage,
            kind: candidate.kind.slice(0, 80),
            confidence,
            inactive: candidate.inactive === true,
            location,
        };
        const key = referenceKey(candidate);
        if (this.references.has(key)) {
            return;
        }

        const ownerKey =
            location.objectId && location.path?.length
                ? JSON.stringify([this.targetId, location.objectId, location.path])
                : undefined;
        if (ownerKey) {
            const previousKey = this.ownerLocations.get(ownerKey);
            if (previousKey) {
                const previous = this.references.get(previousKey);
                const previousIsGeneric = previous ? isGenericObjectReference(previous) : false;
                const currentIsGeneric = isGenericObjectReference(hit);
                if (previousIsGeneric && !currentIsGeneric) {
                    this.references.delete(previousKey);
                } else if (previousIsGeneric || currentIsGeneric) {
                    return;
                }
            }
            if (isGenericObjectReference(hit) || !this.ownerLocations.has(ownerKey)) {
                this.ownerLocations.set(ownerKey, key);
            }
        }

        if (
            candidate.sourceId === 'javascript' &&
            candidate.kind !== 'javascript-text-literal' &&
            location.objectId &&
            location.line &&
            location.column
        ) {
            this.javascriptApiLocations.add(
                JSON.stringify([location.objectId, candidate.targetId, location.line, location.column + 1]),
            );
            this.javascriptApiLocations.add(
                JSON.stringify([location.objectId, candidate.targetId, location.line, location.column - 1]),
            );
        }

        if (this.references.size >= maxTrackedReferences) {
            this.limited = true;
            return;
        }
        this.references.set(key, hit);
    }

    page(
        offset = this.offset,
        limit = this.limit,
        query = '',
        sort: ReferenceSearchSort = 'source',
    ): { total: number; references: ReferenceHit[]; truncated: boolean; nextPage?: number } {
        const normalizedQuery = query.trim().toLowerCase();
        const rows = [...this.references.values()]
            .filter(hit => !normalizedQuery || searchableText(hit).includes(normalizedQuery))
            .sort((a, b) => compareReferences(a, b, sort));
        const references = rows.slice(offset, offset + limit);
        const nextOffset = offset + references.length;
        return {
            total: rows.length,
            references,
            truncated: this.limited,
            ...(nextOffset < rows.length ? { nextPage: nextOffset } : {}),
        };
    }
}

export function buildReferenceGraph(
    targetId: string,
    references: readonly ReferenceHit[],
    coverage: Coverage,
    truncated: boolean,
    nextPage: number | undefined,
    scanId: string,
    createdAt: number,
): ReferenceGraph {
    const targetNode: ReferenceGraphNode = {
        id: `target:${digest(targetId)}`,
        kind: 'target',
        label: targetId.slice(0, 240),
        target: true,
    };
    const nodes = new Map<string, ReferenceGraphNode>([[targetNode.id, targetNode]]);
    const edges = new Map<string, ReferenceGraphEdge>();
    let graphTruncated = truncated;
    for (const reference of references) {
        const owner = sourceNode(reference);
        if (!nodes.has(owner.id) && nodes.size >= 33) {
            graphTruncated = true;
            continue;
        }
        nodes.set(owner.id, owner);
        const edgeKey = JSON.stringify([
            owner.id,
            targetNode.id,
            reference.usage,
            reference.confidence,
            reference.inactive,
        ]);
        let edge = edges.get(edgeKey);
        if (!edge) {
            if (edges.size >= 64) {
                graphTruncated = true;
                continue;
            }
            edge = {
                id: `edge:${digest(edgeKey)}`,
                source: owner.id,
                target: targetNode.id,
                usage: reference.usage,
                confidence: reference.confidence,
                inactive: reference.inactive,
                referenceCount: 0,
                references: [],
            };
            edges.set(edgeKey, edge);
        }
        edge.referenceCount++;
        if (edge.references.length < 50) {
            edge.references.push({ id: reference.id, location: reference.location });
        }
    }
    return {
        nodes: [...nodes.values()].slice(0, 33),
        edges: [...edges.values()].slice(0, 64),
        coverage,
        truncated: graphTruncated,
        ...(nextPage === undefined ? {} : { nextPage }),
        scanId,
        createdAt,
    };
}
