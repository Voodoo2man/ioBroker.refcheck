import '@iobroker/types';

export type TargetType =
    'state' | 'channel' | 'device' | 'instance' | 'chart' | 'folder' | 'enum' | 'config' | 'object';

export type Usage = 'read' | 'write' | 'read/write' | 'trigger' | 'link';

export interface Location {
    objectId?: string;
    file?: string;
    project?: string;
    view?: string;
    widget?: string;
    path?: readonly (string | number)[];
    line?: number;
    column?: number;
    label?: string;
}

export interface Candidate {
    sourceId: string;
    instanceId: string;
    targetId: string;
    expected: readonly TargetType[];
    usage: Usage;
    kind: string;
    location: Location;
    identityContext?: string;
    inactive?: boolean;
    uncertain?: boolean;
    alternativeIds?: readonly string[];
    invalid?: boolean;
}

export interface Diagnostic {
    code: string;
    location?: Location;
    /** Internal extraction metadata for a diagnostic shared by multiple scripts. */
    affectedScriptIds?: ReadonlySet<string>;
}

export type Coverage = 'complete' | 'partial' | 'not-installed' | 'skipped' | 'error';

export interface Extraction {
    instanceId: string;
    coverage: Coverage;
    candidates: Candidate[];
    diagnostics: Diagnostic[];
    usageUncertain?: boolean;
}

export interface SourceCollectionOptions {
    scriptExcluded?: (instanceId: string, scriptId: string) => boolean;
    targetUsage?: boolean;
    targetUsageIds?: readonly string[];
    referenceSearch?: boolean;
    referenceSearchTargetId?: string;
}

export interface Source {
    id: string;
    collect(ctx: ScanContext, options?: SourceCollectionOptions): AsyncIterable<Extraction>;
}

export interface ObjectCollection {
    objects: ioBroker.Object[];
    complete: boolean;
}

export interface ScanContext {
    signal: AbortSignal;
    timeout(callback: () => void, milliseconds: number): () => void;
    objects(type: string, prefix: string): Promise<ioBroker.Object[]>;
    /** Limits returned rows; the controller API may still materialize the full query result. */
    objectsBounded?(type: string, prefix: string, limit: number): Promise<ObjectCollection>;
    allObjects(): Promise<ObjectCollection>;
    object(id: string): Promise<ioBroker.Object | null>;
    objectIds?(type: string, prefix: string, limit: number): Promise<string[]>;
    state(id: string): Promise<ioBroker.State | null>;
    directory(
        namespace: string,
        path: string,
    ): Promise<
        {
            name: string;
            directory: boolean;
            size?: number;
        }[]
    >;
    file(namespace: string, path: string, maxBytes: number): Promise<string>;
}

export type FindingKind = 'missing' | 'type-conflict' | 'dynamic' | 'unresolved' | 'invalid';

export interface Finding extends Candidate {
    key: string;
    outcome: FindingKind;
    actualType?: string;
    stale?: boolean;
}

export interface SourceReport {
    sourceId: string;
    instanceId: string;
    coverage: Coverage;
    checked: number;
    diagnostics: Diagnostic[];
}

export interface Report {
    id: string;
    startedAt: number;
    finishedAt: number;
    coverage: Coverage;
    sources: SourceReport[];
    findings: Finding[];
    javascriptReferences?: (Candidate & { key: string })[];
}
