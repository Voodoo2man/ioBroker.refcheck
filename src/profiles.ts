import type { Candidate, Coverage, Diagnostic, ScanContext, Source, TargetType, Usage } from './model';
import { markInstanceInactive } from './sources/shared';

export interface ProfileRule {
    id: string;
    path: readonly (string | number)[];
    format: 'id' | 'list' | 'csv';
    expected: readonly TargetType[];
    usage?: Usage;
    when?: {
        path: readonly (string | number)[];
        op: 'exists' | 'equals';
        value?: string | number | boolean | null;
    };
}

export interface Profile {
    id: string;
    version: 1;
    adapter: string;
    collection:
        | {
              type: 'instance-config';
          }
        | {
              type: 'objects';
              objectType: 'state' | 'channel' | 'device' | 'chart' | 'folder' | 'enum' | 'config' | 'object';
              prefix?: string;
          }
        | {
              type: 'states';
              ids: readonly string[];
          }
        | {
              type: 'files';
              files: readonly string[];
          };
    rules: readonly ProfileRule[];
}

const TARGETS: readonly TargetType[] = [
    'state',
    'channel',
    'device',
    'instance',
    'chart',
    'folder',
    'enum',
    'config',
    'object',
];
const USAGES: readonly Usage[] = ['read', 'write', 'trigger', 'link'];
const MAX_RULES = 128;
const MAX_PATH_DEPTH = 16;
const MAX_LIST_ITEMS = 1000;
const MAX_PROFILE_CANDIDATES = 5000;
const MAX_FILES = 16;
const MAX_FILE_BYTES = 256 * 1024;
const SAFE_SEGMENT = /^[^./\\]{1,128}$/;
const SECRET_FIELD =
    /^(?:_|\\$)|(?:pass(?:word)?|secret|token|credential|authorization|private.?key|api.?key|encrypted?|cipher|salt)/i;
const PROTOTYPE_SEGMENTS = new Set(['__proto__', 'prototype', 'constructor']);

function fail(field: string, reason: string): never {
    throw new Error(`Invalid profile ${field}: ${reason}`);
}

function record(value: unknown, field: string): Record<string, unknown> {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        fail(field, 'must be an object');
    }
    return value as Record<string, unknown>;
}

function ownKeys(value: Record<string, unknown>, allowed: readonly string[], field: string): void {
    for (const key of Object.keys(value)) {
        if (!allowed.includes(key)) {
            fail(`${field}.${key}`, 'is not allowed');
        }
    }
}

function stringField(value: unknown, field: string, pattern: RegExp): string {
    if (typeof value !== 'string' || !pattern.test(value)) {
        fail(field, 'has an invalid value');
    }
    return value;
}

function pathField(value: unknown, field: string): readonly (string | number)[] {
    if (!Array.isArray(value) || value.length < 1 || value.length > MAX_PATH_DEPTH) {
        fail(field, `must contain 1-${MAX_PATH_DEPTH} segments`);
    }
    let numericSegments = 0;
    return value.map((part, index) => {
        if (typeof part === 'number') {
            numericSegments++;
            if (!Number.isInteger(part) || part < 0 || part >= MAX_LIST_ITEMS || numericSegments > 4) {
                fail(`${field}[${index}]`, 'has an invalid list index');
            }
            return part;
        }
        const segment = stringField(part, `${field}[${index}]`, SAFE_SEGMENT);
        if ([...segment].some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)) {
            fail(`${field}[${index}]`, 'contains a control character');
        }
        if (PROTOTYPE_SEGMENTS.has(segment)) {
            fail(`${field}[${index}]`, 'cannot select prototype fields');
        }
        if (SECRET_FIELD.test(segment)) {
            fail(`${field}[${index}]`, 'cannot select protected or secret fields');
        }
        return segment;
    });
}

function idArray(
    value: unknown,
    field: string,
    max: number,
    pattern = /^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,255}$/,
): readonly string[] {
    if (!Array.isArray(value) || value.length > max) {
        fail(field, `must be an array of at most ${max} entries`);
    }
    const result = value.map((item, index) => stringField(item, `${field}[${index}]`, pattern));
    if (result.some(item => item.split('.').some(segment => segment === '' || segment === '..'))) {
        fail(field, 'must not contain empty or parent segments');
    }
    if (new Set(result).size !== result.length) {
        fail(field, 'must not contain duplicates');
    }
    return result;
}

export function validateProfile(input: unknown): Profile {
    const root = record(input, '');
    ownKeys(root, ['id', 'version', 'adapter', 'collection', 'rules'], '');
    const id = stringField(root.id, 'id', /^[a-z][a-z0-9._-]{1,63}$/);
    if (root.version !== 1) {
        fail('version', 'only version 1 is supported');
    }
    const adapter = stringField(root.adapter, 'adapter', /^[a-z][a-z0-9_-]{0,62}$/);
    const rawCollection = record(root.collection, 'collection');
    let collection: Profile['collection'];
    switch (rawCollection.type) {
        case 'instance-config':
            ownKeys(rawCollection, ['type'], 'collection');
            collection = { type: 'instance-config' };
            break;
        case 'objects': {
            ownKeys(rawCollection, ['type', 'objectType', 'prefix'], 'collection');
            const objectType = rawCollection.objectType;
            if (
                typeof objectType !== 'string' ||
                !['state', 'channel', 'device', 'chart', 'folder', 'enum', 'config', 'object'].includes(objectType)
            ) {
                fail('collection.objectType', 'is unsupported');
            }
            const prefix =
                rawCollection.prefix === undefined
                    ? ''
                    : stringField(rawCollection.prefix, 'collection.prefix', /^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,127}$/);
            if (prefix.split('.').some(part => !part || part === '..')) {
                fail('collection.prefix', 'must be a safe namespace-relative prefix');
            }
            collection = {
                type: 'objects',
                objectType: objectType as Exclude<TargetType, 'instance'>,
                ...(prefix ? { prefix } : {}),
            };
            break;
        }
        case 'states': {
            ownKeys(rawCollection, ['type', 'ids'], 'collection');
            const ids = idArray(rawCollection.ids, 'collection.ids', MAX_LIST_ITEMS);
            if (ids.some(id => id.split('.').some(segment => SECRET_FIELD.test(segment)))) {
                fail('collection.ids', 'must not select secret-like state IDs');
            }
            collection = { type: 'states', ids };
            break;
        }
        case 'files': {
            ownKeys(rawCollection, ['type', 'files'], 'collection');
            const files = idArray(
                rawCollection.files,
                'collection.files',
                MAX_FILES,
                /^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,127}$/,
            );
            if (files.some(file => file.split('.').some(part => part === '..'))) {
                fail('collection.files', 'must contain only plain filenames');
            }
            collection = { type: 'files', files };
            break;
        }
        default:
            fail('collection.type', 'is unsupported');
    }
    if (!Array.isArray(root.rules) || root.rules.length < 1 || root.rules.length > MAX_RULES) {
        fail('rules', `must contain 1-${MAX_RULES} rules`);
    }
    const rules = root.rules.map((item, index): ProfileRule => {
        const field = `rules[${index}]`;
        const rule = record(item, field);
        ownKeys(rule, ['id', 'path', 'format', 'expected', 'usage', 'when'], field);
        const ruleId = stringField(rule.id, `${field}.id`, /^[a-z][a-z0-9_-]{0,63}$/);
        const path = pathField(rule.path, `${field}.path`);
        if (!['id', 'list', 'csv'].includes(String(rule.format))) {
            fail(`${field}.format`, 'must be id, list, or csv');
        }
        if (
            !Array.isArray(rule.expected) ||
            rule.expected.length < 1 ||
            rule.expected.length > TARGETS.length ||
            rule.expected.some(type => !TARGETS.includes(type as TargetType))
        ) {
            fail(`${field}.expected`, 'must contain supported target types');
        }
        const expected = [...new Set(rule.expected as TargetType[])];
        const usage = rule.usage === undefined ? 'read' : rule.usage;
        if (!USAGES.includes(usage as Usage)) {
            fail(`${field}.usage`, 'is unsupported');
        }
        let when: ProfileRule['when'];
        if (rule.when !== undefined) {
            const condition = record(rule.when, `${field}.when`);
            ownKeys(condition, ['path', 'op', 'value'], `${field}.when`);
            const conditionPath = pathField(condition.path, `${field}.when.path`);
            if (condition.op === 'exists') {
                if (Object.hasOwn(condition, 'value')) {
                    fail(`${field}.when.value`, 'is not used by exists');
                }
                when = { path: conditionPath, op: 'exists' };
            } else if (condition.op === 'equals') {
                const value = condition.value;
                if (!(value === null || ['string', 'number', 'boolean'].includes(typeof value))) {
                    fail(`${field}.when.value`, 'must be a JSON primitive');
                }
                when = { path: conditionPath, op: 'equals', value: value as string | number | boolean | null };
            } else {
                fail(`${field}.when.op`, 'must be exists or equals');
            }
        }
        return {
            id: ruleId,
            path,
            format: rule.format as ProfileRule['format'],
            expected,
            usage: usage as Usage,
            ...(when ? { when } : {}),
        };
    });
    if (new Set(rules.map(rule => rule.id)).size !== rules.length) {
        fail('rules', 'rule IDs must be unique');
    }
    return { id, version: 1, adapter, collection, rules };
}

function ownPath(root: unknown, path: readonly (string | number)[]): unknown {
    let value = root;
    for (const segment of path) {
        if (value === null || typeof value !== 'object') {
            return undefined;
        }
        if (typeof segment === 'string' && (PROTOTYPE_SEGMENTS.has(segment) || SECRET_FIELD.test(segment))) {
            return undefined;
        }
        if (!Object.prototype.hasOwnProperty.call(value, segment)) {
            return undefined;
        }
        value = (value as Record<string | number, unknown>)[segment];
    }
    return value;
}

function matches(root: unknown, when: ProfileRule['when']): boolean {
    if (!when) {
        return true;
    }
    const value = ownPath(root, when.path);
    return when.op === 'exists' ? value !== undefined : value === when.value;
}

interface ExtractedReference {
    id: string;
    index?: number;
}

interface ExtractedValues {
    references: ExtractedReference[];
    malformed: boolean;
    truncated: boolean;
}

function values(value: unknown, format: ProfileRule['format']): ExtractedValues {
    if (format === 'id') {
        return typeof value === 'string'
            ? { references: value.length > 0 ? [{ id: value }] : [], malformed: false, truncated: false }
            : { references: [], malformed: value != null, truncated: false };
    }
    if (format === 'csv') {
        if (typeof value !== 'string') {
            return { references: [], malformed: value != null, truncated: false };
        }
        const tokens = value.split(',');
        return {
            references: tokens.slice(0, MAX_LIST_ITEMS).flatMap((id, index) => (id.length > 0 ? [{ id, index }] : [])),
            malformed: false,
            truncated: tokens.length > MAX_LIST_ITEMS,
        };
    }
    if (!Array.isArray(value)) {
        return { references: [], malformed: value != null, truncated: false };
    }
    const references: ExtractedReference[] = [];
    const limited = value.slice(0, MAX_LIST_ITEMS);
    let malformed = false;
    for (let index = 0; index < limited.length; index++) {
        const item = limited[index];
        if (typeof item === 'string') {
            if (item.length > 0) {
                references.push({ id: item, index });
            }
        } else {
            malformed = true;
        }
    }
    return { references, malformed, truncated: value.length > MAX_LIST_ITEMS };
}

interface ExtractionLimits {
    candidateLimit: boolean;
    malformed: boolean;
    truncated: boolean;
}

function addFromRoot(
    profile: Profile,
    instanceId: string,
    root: unknown,
    location: Pick<Candidate['location'], 'objectId' | 'file'>,
    candidates: Candidate[],
    accessible = (_path: readonly (string | number)[]): boolean => true,
): ExtractionLimits {
    const limits: ExtractionLimits = { candidateLimit: false, malformed: false, truncated: false };
    for (const rule of profile.rules) {
        if (!accessible(rule.path) || (rule.when && !accessible(rule.when.path))) {
            limits.malformed = true;
            continue;
        }
        if (!matches(root, rule.when)) {
            continue;
        }
        const selected = ownPath(root, rule.path);
        const list = values(selected, rule.format);
        limits.malformed ||= list.malformed;
        limits.truncated ||= list.truncated;
        for (const reference of list.references) {
            if (candidates.length >= MAX_PROFILE_CANDIDATES) {
                limits.candidateLimit = true;
                return limits;
            }
            candidates.push({
                sourceId: `profile:${profile.id}`,
                instanceId,
                targetId: reference.id,
                expected: rule.expected,
                usage: rule.usage ?? 'read',
                kind: `profile:${rule.id}`,
                location: {
                    ...location,
                    path: [...rule.path, ...(reference.index === undefined ? [] : [reference.index])],
                },
            });
        }
    }
    return limits;
}

const SYSTEM_ADAPTER_PREFIX = 'system.adapter.';

function shortInstanceId(adapter: string, objectId: string): string | undefined {
    const fullPrefix = `${SYSTEM_ADAPTER_PREFIX}${adapter}.`;
    if (!objectId.startsWith(fullPrefix)) {
        return undefined;
    }
    const number = objectId.slice(fullPrefix.length);
    return /^\d+$/.test(number) ? `${adapter}.${number}` : undefined;
}

export function profileSource(profile: Profile): Source {
    profile = validateProfile(profile);
    return {
        id: `profile:${profile.id}`,
        async *collect(ctx: ScanContext) {
            const diagnostics: Diagnostic[] = [];
            let instances: ioBroker.Object[];
            try {
                instances = await ctx.objects('instance', `${SYSTEM_ADAPTER_PREFIX}${profile.adapter}.`);
            } catch {
                yield {
                    instanceId: '',
                    coverage: 'error',
                    candidates: [],
                    diagnostics: [{ code: 'profile-instance-list-error' }],
                };
                return;
            }
            if (!instances.length) {
                yield { instanceId: '', coverage: 'not-installed', candidates: [], diagnostics };
                return;
            }
            for (const instance of instances) {
                const objectId = String(instance._id ?? '');
                const instanceId = shortInstanceId(profile.adapter, objectId);
                if (!instanceId) {
                    continue;
                }
                if (ctx.signal.aborted) {
                    yield {
                        instanceId,
                        coverage: 'skipped',
                        candidates: [],
                        diagnostics: [{ code: 'scan-aborted' }],
                    };
                    continue;
                }
                const candidates: Candidate[] = [];
                let coverage: Coverage = 'complete';
                const addDiagnostic = (code: string): void => {
                    if (!diagnostics.some(diagnostic => diagnostic.code === code)) {
                        diagnostics.push({ code });
                    }
                };
                const addCandidates = (
                    root: unknown,
                    location: Pick<Candidate['location'], 'objectId' | 'file'>,
                    accessible?: (path: readonly (string | number)[]) => boolean,
                ): void => {
                    const limits = addFromRoot(profile, instanceId, root, location, candidates, accessible);
                    if (limits.candidateLimit || limits.malformed || limits.truncated) {
                        coverage = 'partial';
                    }
                    if (limits.candidateLimit) {
                        addDiagnostic('profile-candidate-limit');
                    }
                    if (limits.malformed) {
                        addDiagnostic('profile-malformed-reference');
                    }
                    if (limits.truncated) {
                        addDiagnostic('profile-list-limit');
                    }
                };
                try {
                    switch (profile.collection.type) {
                        case 'instance-config': {
                            const object = await ctx.object(objectId);
                            if (!object) {
                                coverage = 'partial';
                                addDiagnostic('profile-config-unavailable');
                            } else {
                                const adapter = await ctx.object(`${SYSTEM_ADAPTER_PREFIX}${profile.adapter}`);
                                const protectedFields = new Set<string>();
                                for (const metadata of [object, adapter]) {
                                    if (metadata?.type === 'instance' || metadata?.type === 'adapter') {
                                        for (const fields of [metadata.protectedNative, metadata.encryptedNative]) {
                                            if (Array.isArray(fields)) {
                                                for (const field of fields) {
                                                    protectedFields.add(field);
                                                }
                                            }
                                        }
                                    }
                                }
                                addCandidates(
                                    object.native,
                                    { objectId },
                                    path => !protectedFields.has(String(path[0])),
                                );
                            }
                            break;
                        }
                        case 'objects': {
                            const prefix = `${instanceId}.${profile.collection.prefix ?? ''}`;
                            const objects = await ctx.objects(profile.collection.objectType, prefix);
                            for (const object of objects.slice(0, MAX_LIST_ITEMS)) {
                                const objectId = String(object._id ?? '');
                                if (!objectId.startsWith(prefix)) {
                                    continue;
                                }
                                addCandidates(object, { objectId });
                            }
                            if (objects.length > MAX_LIST_ITEMS) {
                                coverage = 'partial';
                                diagnostics.push({ code: 'profile-object-limit' });
                            }
                            break;
                        }
                        case 'states':
                            for (const shortId of profile.collection.ids) {
                                const stateId = `${instanceId}.${shortId}`;
                                try {
                                    const state = await ctx.state(stateId);
                                    if (state) {
                                        addCandidates({ value: state.val }, { objectId: stateId });
                                    }
                                } catch {
                                    coverage = 'partial';
                                    addDiagnostic('profile-state-read-error');
                                }
                            }
                            break;
                        case 'files': {
                            const namespace = instanceId;
                            for (const filename of profile.collection.files) {
                                try {
                                    const listing = await ctx.directory(namespace, '');
                                    if (!listing.some(entry => entry.name === filename && !entry.directory)) {
                                        addDiagnostic('profile-file-not-found');
                                        coverage = 'partial';
                                        continue;
                                    }
                                    const text = await ctx.file(namespace, filename, MAX_FILE_BYTES);
                                    if (new TextEncoder().encode(text).byteLength > MAX_FILE_BYTES) {
                                        throw new Error('oversize');
                                    }
                                    const parsed: unknown = JSON.parse(text);
                                    addCandidates(parsed, { file: filename });
                                } catch {
                                    coverage = 'partial';
                                    addDiagnostic('profile-file-read-error');
                                }
                            }
                            break;
                        }
                    }
                } catch {
                    coverage = 'partial';
                    diagnostics.push({ code: 'profile-collection-error' });
                }
                yield markInstanceInactive(
                    { instanceId, coverage, candidates, diagnostics: [...diagnostics] },
                    instance,
                );
                diagnostics.length = 0;
            }
        },
    };
}
