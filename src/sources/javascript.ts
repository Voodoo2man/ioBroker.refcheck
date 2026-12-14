import { createHash } from 'node:crypto';
import ts from 'typescript';
import type { Candidate, Diagnostic, Extraction, Source, SourceCollectionOptions, TargetType, Usage } from '../model';
import { diagnostic, enabled, isRecord, makeCandidate, markInstanceInactive, type Obj } from './shared';

const sourceId = 'javascript';
const MAX_SCRIPT_OBJECTS = 100_000;
const MAX_SCRIPT_SOURCE_BYTES = 2 * 1024 * 1024;
const MAX_TOTAL_SCRIPT_SOURCE_BYTES = 8 * 1024 * 1024;
const MAX_JAVASCRIPT_CANDIDATES = 80_000;
const MAX_FALLBACK_LOOKUPS = 50_000;
const FALLBACK_CONCURRENCY = 32;
interface JavascriptBudget {
    parsedSourceBytes: number;
    candidateCount: number;
    candidateLimitReached: boolean;
    fallbackLookups: number;
}
const stateRead = new Set([
    'getState',
    'getStateAsync',
    'existsState',
    'existsStateAsync',
    'getStateDelayed',
    'getStateDelayedAsync',
    'getHistory',
    'getHistoryAsync',
]);
const stateWrite = new Set([
    'setState',
    'setStateAsync',
    'setStateChanged',
    'setStateChangedAsync',
    'setStateDelayed',
    'setStateDelayedAsync',
    'clearStateDelayed',
    'clearStateDelayedAsync',
]);
const objectRead = new Set(['getObject', 'getObjectAsync', 'existsObject', 'existsObjectAsync']);
const objectWrite = new Set([
    'extendObject',
    'extendObjectAsync',
    'deleteObject',
    'deleteObjectAsync',
    'chmodObject',
    'chmodObjectAsync',
    'chownObject',
    'chownObjectAsync',
]);
const foreignStateRead = new Set([
    'getForeignState',
    'getForeignStateAsync',
    'getForeignStates',
    'getForeignStatesAsync',
]);
const foreignStateWrite = new Set([
    'setForeignState',
    'setForeignStateAsync',
    'setForeignStateChanged',
    'setForeignStateChangedAsync',
    'delForeignState',
    'delForeignStateAsync',
]);
const foreignStateSubscribe = new Set([
    'subscribeForeignStates',
    'subscribeForeignStatesAsync',
    'unsubscribeForeignStates',
    'unsubscribeForeignStatesAsync',
]);
const foreignObjectRead = new Set([
    'getForeignObject',
    'getForeignObjectAsync',
    'getForeignObjects',
    'getForeignObjectsAsync',
    'foreignObjectExists',
]);
const foreignObjectWrite = new Set([
    'setForeignObject',
    'setForeignObjectAsync',
    'delForeignObject',
    'delForeignObjectAsync',
]);
const foreignObjectSubscribe = new Set([
    'subscribeForeignObjects',
    'subscribeForeignObjectsAsync',
    'unsubscribeForeignObjects',
    'unsubscribeForeignObjectsAsync',
]);
const foreignReferenceApis = new Set([
    ...foreignStateRead,
    ...foreignStateWrite,
    ...foreignStateSubscribe,
    ...foreignObjectRead,
    ...foreignObjectWrite,
    ...foreignObjectSubscribe,
]);
const subscribe = new Set(['on', 'subscribe']);

function literal(node: ts.Expression): string | undefined {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
        return node.text;
    }
    return undefined;
}
function escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
function isUnconfiguredId(node: ts.Expression): boolean {
    const id = literal(node);
    return (
        (id !== undefined && id.trim() === '') ||
        node.kind === ts.SyntaxKind.NullKeyword ||
        (ts.isIdentifier(node) && node.text === 'undefined')
    );
}
function methodName(node: ts.CallExpression): string | undefined {
    const e = node.expression;
    if (ts.isIdentifier(e)) {
        return e.text;
    }
    if (ts.isPropertyAccessExpression(e)) {
        return e.name.text;
    }
    return undefined;
}
function isSandboxCall(node: ts.CallExpression, name: string): boolean {
    const e = node.expression;
    if (ts.isIdentifier(e)) {
        return e.text === name;
    }
    if (!ts.isPropertyAccessExpression(e) || e.name.text !== name) {
        return false;
    }
    const receiver = e.expression;
    return (
        receiver.kind === ts.SyntaxKind.ThisKeyword ||
        (ts.isIdentifier(receiver) && ['adapter', 'obj', 'state', 'sendToHost'].includes(receiver.text))
    );
}
function getIds(
    expr: ts.Expression,
    allowSpecialLiterals = false,
): {
    ids: Array<{ id: string; node: ts.Node }>;
    unconfigured: ts.Node[];
    hasDynamic: boolean;
    hasId: boolean;
} {
    const ids: Array<{ id: string; node: ts.Node }> = [];
    const unconfigured: ts.Node[] = [];
    let hasDynamic = false;
    let hasId = false;
    const add = (n: ts.Expression): void => {
        const id = literal(n);
        if (isUnconfiguredId(n)) {
            unconfigured.push(n);
        } else if (id === undefined) {
            hasDynamic = true;
        } else if (!/[*?]/.test(id) && (allowSpecialLiterals || !/[$()]/.test(id))) {
            ids.push({ id, node: n });
        } else {
            hasDynamic = true;
        }
    };
    function readArray(n: ts.ArrayLiteralExpression): void {
        hasId = true;
        for (const element of n.elements) {
            if (ts.isOmittedExpression(element)) {
                continue;
            }
            if (ts.isExpression(element)) {
                add(element);
            } else {
                hasDynamic = true;
            }
        }
    }
    type ConcatCall = {
        receiver: ts.ArrayLiteralExpression | ConcatCall;
        args: readonly ts.Expression[];
    };
    function concatCall(n: ts.CallExpression): ConcatCall | undefined {
        const callee = n.expression;
        if (!ts.isPropertyAccessExpression(callee) || callee.name.text !== 'concat') {
            return undefined;
        }
        const receiver = callee.expression;
        if (ts.isArrayLiteralExpression(receiver)) {
            return { receiver, args: n.arguments };
        }
        if (ts.isCallExpression(receiver)) {
            const nested = concatCall(receiver);
            if (nested) {
                return { receiver: nested, args: n.arguments };
            }
        }
        return undefined;
    }
    function readConcat(call: ConcatCall): void {
        if ('args' in call.receiver) {
            readConcat(call.receiver);
        } else {
            readArray(call.receiver);
        }
        for (const arg of call.args) {
            if (ts.isArrayLiteralExpression(arg)) {
                readArray(arg);
            } else {
                add(arg);
            }
        }
    }
    const walk = (n: ts.Expression): void => {
        if (ts.isArrayLiteralExpression(n)) {
            readArray(n);
        } else if (ts.isObjectLiteralExpression(n)) {
            const property = n.properties.find(x => x.name?.getText().replace(/["']/g, '') === 'id');
            if (property) {
                hasId = true;
                if (ts.isPropertyAssignment(property)) {
                    walk(property.initializer);
                } else {
                    hasDynamic = true;
                }
            }
        } else if (ts.isCallExpression(n)) {
            const call = concatCall(n);
            if (call) {
                readConcat(call);
            } else {
                hasDynamic = true;
            }
        } else {
            add(n);
        }
    };
    walk(expr);
    return { ids, unconfigured, hasDynamic, hasId };
}
function functionLike(node: ts.Node): node is ts.FunctionLikeDeclaration {
    return (
        ts.isFunctionDeclaration(node) ||
        ts.isFunctionExpression(node) ||
        ts.isArrowFunction(node) ||
        ts.isMethodDeclaration(node) ||
        ts.isConstructorDeclaration(node) ||
        ts.isGetAccessorDeclaration(node) ||
        ts.isSetAccessorDeclaration(node)
    );
}
function hasName(name: string, binding: ts.BindingName): boolean {
    if (ts.isIdentifier(binding)) {
        return binding.text === name;
    }
    return binding.elements.some(element => ts.isBindingElement(element) && hasName(name, element.name));
}
function hasDirectBinding(scope: ts.Node, name: string): boolean {
    if (functionLike(scope) && scope.parameters.some(parameter => hasName(name, parameter.name))) {
        return true;
    }
    if (
        (ts.isFunctionDeclaration(scope) || ts.isFunctionExpression(scope) || ts.isClassDeclaration(scope)) &&
        scope.name?.text === name
    ) {
        return true;
    }
    const statements = ts.isSourceFile(scope) || ts.isBlock(scope) || ts.isModuleBlock(scope) ? scope.statements : [];
    return statements.some(statement => {
        if (
            (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) &&
            statement.name?.text === name
        ) {
            return true;
        }
        if (
            ts.isVariableStatement(statement) &&
            statement.declarationList.declarations.some(item => hasName(name, item.name))
        ) {
            return true;
        }
        if (ts.isImportDeclaration(statement) && statement.importClause) {
            const clause = statement.importClause;
            if (clause.name?.text === name) {
                return true;
            }
            if (
                clause.namedBindings &&
                ts.isNamespaceImport(clause.namedBindings) &&
                clause.namedBindings.name.text === name
            ) {
                return true;
            }
            if (
                clause.namedBindings &&
                ts.isNamedImports(clause.namedBindings) &&
                clause.namedBindings.elements.some(item => item.name.text === name)
            ) {
                return true;
            }
        }
        return false;
    });
}
const sourceBindings = new WeakMap<ts.SourceFile, Map<string, boolean>>();
function isShadowed(name: string, node: ts.Node): boolean {
    for (let current: ts.Node | undefined = node.parent; current; current = current.parent) {
        if (ts.isSourceFile(current)) {
            let cache = sourceBindings.get(current);
            if (!cache) {
                cache = new Map();
                sourceBindings.set(current, cache);
            }
            if (!cache.has(name)) {
                cache.set(name, hasDirectBinding(current, name));
            }
            if (cache.get(name)) {
                return true;
            }
        } else if (hasDirectBinding(current, name)) {
            return true;
        }
    }
    return false;
}
function isAbsentCallback(callback: ts.Expression | undefined): boolean {
    while (callback && ts.isParenthesizedExpression(callback)) {
        callback = callback.expression;
    }
    return (
        !callback ||
        callback.kind === ts.SyntaxKind.NullKeyword ||
        ts.isVoidExpression(callback) ||
        (ts.isIdentifier(callback) && callback.text === 'undefined' && !isShadowed('undefined', callback))
    );
}

function resolvedId(id: string, api: string, instance: string): string {
    if (
        foreignReferenceApis.has(api) ||
        api === 'existsState' ||
        api === 'existsStateAsync' ||
        api === 'getHistory' ||
        api === 'getHistoryAsync'
    ) {
        return id;
    }
    if (id && !id.includes('.') && !objectRead.has(api) && !objectWrite.has(api)) {
        return `${instance}.${id}`;
    }
    return id;
}

function scriptTypeName(engineType: unknown): string {
    switch (engineType) {
        case 'Javascript/js':
            return 'JavaScript';
        case 'TypeScript/ts':
            return 'TypeScript';
        case 'Blockly':
            return 'Blockly';
        case 'Rules':
            return 'Rules';
        default:
            return 'Unknown';
    }
}

function extractJavascript(
    instanceId: string,
    objects: Obj[],
    budget: JavascriptBudget,
    targetUsage: boolean,
    referenceSearch: boolean,
    referenceSearchTargetId?: string,
    targetUsageIds: readonly string[] = [],
    fallbackCandidates: Array<{
        candidate: Candidate;
        id: string;
        state: boolean;
        fallback: boolean;
        creation?: string;
    }> = [],
): Extraction {
    const candidates: Candidate[] = [];
    const diagnostics: Diagnostic[] = [];
    let coverage: Extraction['coverage'] = 'complete';
    let usageUncertain = false;
    const dynamicHistoryScripts = new Set<string>();
    const markDynamicHistory = (scriptId: string): void => {
        if (!dynamicHistoryScripts.size) {
            diagnostics.push({ ...diagnostic('javascript-history-dynamic'), affectedScriptIds: dynamicHistoryScripts });
        }
        dynamicHistoryScripts.add(scriptId);
        coverage = 'partial';
        usageUncertain = true;
    };
    const listedTargets = new Set(targetUsageIds);
    if (targetUsageIds.some(id => !/^[\p{L}\p{N}_$-]+(?:\.[\p{L}\p{N}_$-]+)+$/u.test(id))) {
        coverage = 'partial';
        diagnostics.push(diagnostic('unsupported-target-id'));
    }
    const addDiagnosticOnce = (code: string): void => {
        if (!diagnostics.some(item => item.code === code)) {
            diagnostics.push(diagnostic(code));
        }
    };
    for (const obj of objects) {
        if (obj.type !== 'script' || !obj._id.startsWith('script.js.') || typeof obj.common?.source !== 'string') {
            continue;
        }
        if (budget.candidateLimitReached) {
            coverage = 'partial';
            addDiagnosticOnce('candidate-limit');
            break;
        }
        const native = isRecord(obj.native) ? obj.native : {};
        if (native.protected) {
            coverage = 'partial';
            diagnostics.push(diagnostic('protected-script', { objectId: obj._id }));
            continue;
        }
        const text = obj.common.source;
        const remainingSourceBytes = MAX_TOTAL_SCRIPT_SOURCE_BYTES - budget.parsedSourceBytes;
        const sourceBytes = Buffer.byteLength(text, 'utf8');
        if (sourceBytes > MAX_SCRIPT_SOURCE_BYTES || sourceBytes > remainingSourceBytes) {
            coverage = 'partial';
            const formatBytes = (value: number): string => `${value} byte${value === 1 ? '' : 's'}`;
            const label =
                sourceBytes > MAX_SCRIPT_SOURCE_BYTES
                    ? `Script size ${formatBytes(sourceBytes)} exceeds per-script maximum ${formatBytes(MAX_SCRIPT_SOURCE_BYTES)}`
                    : `Script size ${formatBytes(sourceBytes)} exceeds remaining aggregate budget of ${formatBytes(remainingSourceBytes)} (${formatBytes(MAX_TOTAL_SCRIPT_SOURCE_BYTES)} total)`;
            diagnostics.push(diagnostic('script-byte-limit', { objectId: obj._id, label }));
            continue;
        }
        budget.parsedSourceBytes += sourceBytes;
        const isBlockly = obj.common.engineType === 'Blockly';
        const code = isBlockly ? text.replace(/\n\/\/[^\n]*$/, '') : text;
        const reserveCandidate = (): boolean => {
            if (budget.candidateCount >= MAX_JAVASCRIPT_CANDIDATES) {
                budget.candidateLimitReached = true;
                coverage = 'partial';
                addDiagnosticOnce('candidate-limit');
                return false;
            }
            budget.candidateCount++;
            return true;
        };
        const apiLiteralPositions = new Set<string>();
        const addListedTargets = (): void => {
            if ((!targetUsage && !referenceSearch) || budget.candidateLimitReached) {
                return;
            }
            const pattern =
                referenceSearch && referenceSearchTargetId
                    ? new RegExp(
                          `(?<![\\p{L}\\p{N}_$.-])${escapeRegExp(referenceSearchTargetId)}(?![\\p{L}\\p{N}_$.-])`,
                          'gu',
                      )
                    : referenceSearch
                      ? /(?<![\p{L}\p{N}_$.-])(?:[\p{L}_$][\p{L}\p{N}_$-]*|0_userdata)(?:\.(?:[\p{L}_$][\p{L}\p{N}_$-]*|[0-9]+))+(?![\p{L}\p{N}_$-])/gu
                      : /(?<![\p{L}\p{N}_$.-])[\p{L}\p{N}_$-]+(?:\.[\p{L}\p{N}_$-]+)+(?![\p{L}\p{N}_$-])/gu;
            let line = 1;
            let lineStart = 0;
            let nextNewline = text.indexOf('\n');
            for (const match of text.matchAll(pattern)) {
                const index = match.index;
                if (
                    !referenceSearch &&
                    !match[0].startsWith('alias.0.') &&
                    !match[0].startsWith('0_userdata.0.') &&
                    !listedTargets.has(match[0])
                ) {
                    continue;
                }
                while (nextNewline >= 0 && nextNewline < index) {
                    line++;
                    lineStart = nextNewline + 1;
                    nextNewline = text.indexOf('\n', lineStart);
                }
                const column = index - lineStart + 1;
                const isQuoted = ['"', "'", '`'].includes(text[index - 1] ?? '');
                if (isQuoted && apiLiteralPositions.has(`${match[0]}\u0000${line}\u0000${column}`)) {
                    continue;
                }
                if (!reserveCandidate()) {
                    break;
                }
                candidates.push(
                    makeCandidate(
                        sourceId,
                        instanceId,
                        match[0],
                        ['state'],
                        'read',
                        referenceSearch ? 'javascript-text-literal' : 'javascript-listed-id',
                        {
                            objectId: obj._id,
                            line,
                            column,
                            label: isBlockly ? 'generated Blockly code' : undefined,
                        },
                        { inactive: !enabled(obj), ...(referenceSearch ? { uncertain: true } : {}) },
                    ),
                );
            }
        };
        const sf = ts.createSourceFile(obj._id, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
        const parseDiagnostics =
            (sf as ts.SourceFile & { parseDiagnostics?: readonly ts.Diagnostic[] }).parseDiagnostics ?? [];
        if (parseDiagnostics.length) {
            coverage = 'partial';
            const parseError = parseDiagnostics[0];
            const rawMessage = ts.flattenDiagnosticMessageText(parseError.messageText, ' ');
            const message = [...rawMessage]
                .map(character => {
                    const code = character.charCodeAt(0);
                    return code <= 0x1f || (code >= 0x7f && code <= 0x9f) ? ' ' : character;
                })
                .join('')
                .replace(/\s+/gu, ' ')
                .trim()
                .slice(0, 160);
            let line: number | undefined;
            let column: number | undefined;
            if (
                typeof parseError.start === 'number' &&
                Number.isSafeInteger(parseError.start) &&
                parseError.start >= 0 &&
                parseError.start <= code.length
            ) {
                const position = sf.getLineAndCharacterOfPosition(parseError.start);
                line = position.line + 1;
                column = position.character + 1;
            }
            const type = scriptTypeName(obj.common.engineType);
            const label = `${type} syntax parse error${message ? `: ${message}` : ''}`;
            diagnostics.push(diagnostic('script-parse-error', { objectId: obj._id, line, column, label }));
            addListedTargets();
            continue;
        }
        const identityContext =
            !targetUsage && !referenceSearch
                ? (() => {
                      const hash = createHash('sha256');
                      const contextTokens = new Map<number, ts.SyntaxKind>();
                      const collectContextTokens = (node: ts.Node): void => {
                          if (
                              ts.isRegularExpressionLiteral(node) ||
                              node.kind === ts.SyntaxKind.TemplateMiddle ||
                              node.kind === ts.SyntaxKind.TemplateTail
                          ) {
                              contextTokens.set(node.getStart(sf), node.kind);
                          }
                          ts.forEachChild(node, collectContextTokens);
                      };
                      collectContextTokens(sf);
                      const scanner = ts.createScanner(ts.ScriptTarget.Latest, true, ts.LanguageVariant.Standard, code);
                      let token: ts.SyntaxKind;
                      while ((token = scanner.scan()) !== ts.SyntaxKind.EndOfFileToken) {
                          const contextToken = contextTokens.get(scanner.getTokenPos());
                          if (contextToken === ts.SyntaxKind.RegularExpressionLiteral) {
                              token = scanner.reScanSlashToken();
                          } else if (
                              contextToken === ts.SyntaxKind.TemplateMiddle ||
                              contextToken === ts.SyntaxKind.TemplateTail
                          ) {
                              token = scanner.reScanTemplateToken(false);
                          }
                          const text = scanner.getTokenText();
                          hash.update(`${token}:${text.length}:`).update(text);
                      }
                      return hash.digest('hex');
                  })()
                : undefined;
        const guaranteedCreated = new Map<number, string>();
        const createdBefore = new Map<ts.Statement, string>();
        const createId = (id: string): string =>
            /^(?:javascript\.\d+\.|0_userdata\.0\.|alias\.0\.)/u.test(id) ? id : `${instanceId}.${id}`;
        for (const [index, statement] of sf.statements.entries()) {
            if (!ts.isExpressionStatement(statement) || !ts.isAwaitExpression(statement.expression)) {
                continue;
            }
            const call = statement.expression.expression;
            if (
                !ts.isCallExpression(call) ||
                !isSandboxCall(call, 'createStateAsync') ||
                isShadowed('createStateAsync', call)
            ) {
                continue;
            }
            const id = call.arguments[0] && literal(call.arguments[0]);
            if (id && call.arguments.length === 1) {
                guaranteedCreated.set(statement.end, createId(id));
                const next = sf.statements[index + 1];
                if (next) {
                    createdBefore.set(next, createId(id));
                }
            }
        }
        const add = (
            id: string,
            node: ts.Node,
            expected: readonly TargetType[],
            usage: Usage,
            kind: string,
            uncertain = false,
            fallback?: 'state' | 'object',
        ): void => {
            if (budget.candidateLimitReached) {
                return;
            }
            const targetId = resolvedId(id, kind, instanceId);
            let creation: string | undefined;
            const statement = createdBefore.size && node.parent ? ts.findAncestor(node, ts.isStatement) : undefined;
            if (
                !targetUsage &&
                !referenceSearch &&
                statement &&
                ts.isExpressionStatement(statement) &&
                statement.parent === sf
            ) {
                const expression = ts.isAwaitExpression(statement.expression)
                    ? statement.expression.expression
                    : statement.expression;
                if (ts.isCallExpression(expression) && expression.arguments[0] === node) {
                    const created = createdBefore.get(statement);
                    if (created && (created === targetId || (fallback && created === `${instanceId}.${id}`))) {
                        creation = created;
                    }
                }
            }
            if (!reserveCandidate()) {
                return;
            }
            const { line, character } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
            if (targetUsage || (referenceSearch && fallback)) {
                apiLiteralPositions.add(`${id}\u0000${line + 1}\u0000${character + 2}`);
            }
            const candidate = makeCandidate(
                sourceId,
                instanceId,
                targetId,
                expected,
                usage,
                kind,
                {
                    objectId: obj._id,
                    line: line + 1,
                    column: character + 1,
                    label: isBlockly ? 'generated Blockly code' : undefined,
                },
                { inactive: !enabled(obj), uncertain },
            );
            if (identityContext) {
                candidate.identityContext = identityContext;
            }
            candidates.push(candidate);
            if (fallback || creation) {
                fallbackCandidates.push({
                    candidate,
                    id,
                    state: fallback === 'state',
                    fallback: !!fallback,
                    creation,
                });
            }
        };
        const addUnconfigured = (node: ts.Node, expected: readonly TargetType[], usage: Usage): void => {
            if (budget.candidateLimitReached || !reserveCandidate()) {
                return;
            }
            const { line, character } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
            candidates.push(
                makeCandidate(
                    sourceId,
                    instanceId,
                    '',
                    expected,
                    usage,
                    'javascript-target-unconfigured',
                    {
                        objectId: obj._id,
                        line: line + 1,
                        column: character + 1,
                        label: isBlockly ? 'generated Blockly code' : undefined,
                    },
                    { inactive: !enabled(obj), invalid: true },
                ),
            );
        };
        const visit = (n: ts.Node): void => {
            if (budget.candidateLimitReached) {
                return;
            }
            if (ts.isCallExpression(n)) {
                const name = methodName(n);
                if (name && isSandboxCall(n, name) && !isShadowed(name, n)) {
                    if (name === 'createState' || name === 'createStateAsync') {
                        const statement = ts.findAncestor(n, ts.isStatement);
                        if (!statement || !guaranteedCreated.has(statement.end)) {
                            addDiagnosticOnce('javascript-create-state-uncertain');
                        }
                    }
                    const args = [...n.arguments];
                    const locationExpr = args[0];
                    const fallback =
                        name === 'getState' && isAbsentCallback(args[1])
                            ? 'state'
                            : [
                                    'setState',
                                    'setStateAsync',
                                    'setStateChanged',
                                    'setStateChangedAsync',
                                    'setStateDelayed',
                                    'clearStateDelayed',
                                    'getStateDelayed',
                                ].includes(name)
                              ? 'object'
                              : undefined;
                    const isHistory = name === 'getHistory' || name === 'getHistoryAsync';
                    const isForeignSubscription = foreignStateSubscribe.has(name) || foreignObjectSubscribe.has(name);
                    const isSubscription =
                        name === 'onObject' ||
                        name === 'subscribeObject' ||
                        subscribe.has(name) ||
                        isForeignSubscription;
                    const isReferenceCall =
                        stateRead.has(name) ||
                        stateWrite.has(name) ||
                        objectRead.has(name) ||
                        objectWrite.has(name) ||
                        foreignStateRead.has(name) ||
                        foreignStateWrite.has(name) ||
                        foreignObjectRead.has(name) ||
                        foreignObjectWrite.has(name) ||
                        isSubscription;
                    const isObject =
                        objectRead.has(name) ||
                        objectWrite.has(name) ||
                        foreignObjectRead.has(name) ||
                        foreignObjectWrite.has(name) ||
                        foreignObjectSubscribe.has(name) ||
                        name === 'onObject' ||
                        name === 'subscribeObject';
                    const usage: Usage =
                        stateWrite.has(name) ||
                        objectWrite.has(name) ||
                        foreignStateWrite.has(name) ||
                        foreignObjectWrite.has(name) ||
                        name === 'setState' ||
                        name === 'setStateAsync'
                            ? 'write'
                            : name.startsWith('on') || name === 'subscribe' || isForeignSubscription
                              ? 'trigger'
                              : 'read';
                    const expected: readonly TargetType[] = isObject ? ['object'] : ['state'];

                    if (isHistory) {
                        const historyOptions =
                            locationExpr && ts.isObjectLiteralExpression(locationExpr) ? locationExpr : args[1];
                        if (!historyOptions) {
                            addUnconfigured(n, ['state'], 'read');
                        } else if (ts.isObjectLiteralExpression(historyOptions)) {
                            const result = getIds(historyOptions, referenceSearch);
                            usageUncertain ||= result.hasDynamic;
                            if (result.hasDynamic) {
                                markDynamicHistory(obj._id);
                            }
                            for (const item of result.ids) {
                                add(item.id, item.node, ['state'], 'read', name);
                                if (budget.candidateLimitReached) {
                                    break;
                                }
                            }
                            for (const node of result.unconfigured) {
                                addUnconfigured(node, ['state'], 'read');
                                if (budget.candidateLimitReached) {
                                    break;
                                }
                            }
                            if (!result.ids.length && !result.unconfigured.length && !result.hasDynamic) {
                                addUnconfigured(historyOptions, ['state'], 'read');
                            }
                        } else {
                            markDynamicHistory(obj._id);
                        }
                    } else if (isReferenceCall) {
                        if (!locationExpr) {
                            addUnconfigured(n, expected, usage);
                        } else if (isUnconfiguredId(locationExpr)) {
                            addUnconfigured(locationExpr, expected, usage);
                        } else if (
                            ts.isStringLiteral(locationExpr) ||
                            ts.isNoSubstitutionTemplateLiteral(locationExpr)
                        ) {
                            const id = literal(locationExpr);
                            if (id !== undefined && !/[*?]/.test(id) && (referenceSearch || !/[$()]/.test(id))) {
                                add(id, locationExpr, expected, usage, name, false, fallback);
                            } else {
                                usageUncertain = true;
                            }
                        } else if (
                            ts.isArrayLiteralExpression(locationExpr) ||
                            ts.isObjectLiteralExpression(locationExpr)
                        ) {
                            const result = getIds(locationExpr, referenceSearch);
                            usageUncertain ||= result.hasDynamic;
                            for (const item of result.ids) {
                                add(item.id, item.node, expected, usage, name, false, fallback);
                                if (budget.candidateLimitReached) {
                                    break;
                                }
                            }
                            for (const node of result.unconfigured) {
                                addUnconfigured(node, expected, usage);
                                if (budget.candidateLimitReached) {
                                    break;
                                }
                            }
                            if (
                                !result.ids.length &&
                                !result.unconfigured.length &&
                                !result.hasDynamic &&
                                (result.hasId || !isSubscription)
                            ) {
                                addUnconfigured(locationExpr, expected, usage);
                            }
                        } else {
                            usageUncertain = true;
                        }
                    }
                }
            }
            if (!budget.candidateLimitReached) {
                ts.forEachChild(n, visit);
            }
        };
        visit(sf);
        addListedTargets();
    }
    return { instanceId, coverage, candidates, diagnostics, ...(usageUncertain ? { usageUncertain: true } : {}) };
}

export const javascriptSource: Source = {
    id: sourceId,
    async *collect(ctx, options?: SourceCollectionOptions) {
        let instances: Obj[];
        try {
            instances = await ctx.objects('instance', 'system.adapter.javascript.');
        } catch {
            yield {
                instanceId: '',
                coverage: 'error',
                candidates: [],
                diagnostics: [diagnostic('instance-list-failed')],
            };
            return;
        }
        const activeInstances = instances.filter(o => o._id.startsWith('system.adapter.javascript.'));
        if (!activeInstances.length) {
            yield { instanceId: 'javascript.*', coverage: 'not-installed', candidates: [], diagnostics: [] };
            return;
        }
        let scripts: Obj[];
        let scriptsComplete = true;
        try {
            if (ctx.objectsBounded) {
                const collection = await ctx.objectsBounded('script', 'script.js.', MAX_SCRIPT_OBJECTS);
                scripts = collection.objects;
                scriptsComplete = collection.complete;
            } else {
                scripts = await ctx.objects('script', 'script.js.');
            }
        } catch {
            for (const obj of activeInstances) {
                yield {
                    instanceId: obj._id.slice('system.adapter.'.length),
                    coverage: 'error',
                    candidates: [],
                    diagnostics: [diagnostic('script-list-failed')],
                };
            }
            return;
        }
        const budget: JavascriptBudget = {
            parsedSourceBytes: 0,
            candidateCount: 0,
            candidateLimitReached: false,
            fallbackLookups: 0,
        };
        for (const instance of activeInstances) {
            if (ctx.signal.aborted) {
                return;
            }
            const instanceId = instance._id.slice('system.adapter.'.length);
            const eligible = scripts.filter(o => {
                if (
                    o.type !== 'script' ||
                    !o._id.startsWith('script.js.') ||
                    options?.scriptExcluded?.(instanceId, o._id)
                ) {
                    return false;
                }
                const engine = o.common?.engine;
                return (
                    o._id === 'script.js.global' ||
                    o._id.startsWith('script.js.global.') ||
                    engine === instanceId ||
                    engine === `system.adapter.${instanceId}`
                );
            });
            try {
                const fallbackCandidates: Array<{
                    candidate: Candidate;
                    id: string;
                    state: boolean;
                    fallback: boolean;
                    creation?: string;
                }> = [];
                const extraction = extractJavascript(
                    instanceId,
                    eligible,
                    budget,
                    options?.targetUsage === true,
                    options?.referenceSearch === true,
                    options?.referenceSearchTargetId,
                    options?.targetUsageIds,
                    fallbackCandidates,
                );
                const lookupCache = new Map<string, Promise<boolean>>();
                const exists = (id: string, state: boolean): Promise<boolean> => {
                    const key = `${state ? 'state' : 'object'}:${id}`;
                    let result = lookupCache.get(key);
                    if (!result) {
                        if (budget.fallbackLookups >= MAX_FALLBACK_LOOKUPS) {
                            return Promise.reject(new Error('lookup-limit'));
                        }
                        budget.fallbackLookups++;
                        result = (state ? ctx.state(id) : ctx.object(id)).then(value => value !== null);
                        lookupCache.set(key, result);
                    }
                    return result;
                };
                const suppressed = new Set<Candidate>();
                let nextFallback = 0;
                const resolveFallbacks = async (): Promise<void> => {
                    while (!ctx.signal.aborted && nextFallback < fallbackCandidates.length) {
                        const { candidate, id, state, fallback, creation } = fallbackCandidates[nextFallback++];
                        try {
                            let found = false;
                            if (fallback) {
                                if (await exists(id, state)) {
                                    candidate.targetId = id;
                                    found = true;
                                } else if (await exists(`${instanceId}.${id}`, state)) {
                                    candidate.targetId = `${instanceId}.${id}`;
                                    found = true;
                                }
                            }
                            if (
                                creation &&
                                (!found || candidate.targetId === creation) &&
                                !(await exists(creation, false))
                            ) {
                                suppressed.add(candidate);
                            }
                        } catch (error) {
                            candidate.uncertain = true;
                            extraction.coverage = 'partial';
                            extraction.usageUncertain = true;
                            const code =
                                error instanceof Error && error.message === 'lookup-limit'
                                    ? 'javascript-lookup-limit'
                                    : 'javascript-lookup-failed';
                            if (!extraction.diagnostics.some(item => item.code === code)) {
                                extraction.diagnostics.push(diagnostic(code));
                            }
                        }
                    }
                };
                await Promise.all(
                    Array.from({ length: Math.min(FALLBACK_CONCURRENCY, fallbackCandidates.length) }, resolveFallbacks),
                );
                if (ctx.signal.aborted) {
                    return;
                }
                if (suppressed.size) {
                    extraction.candidates = extraction.candidates.filter(candidate => !suppressed.has(candidate));
                }
                yield markInstanceInactive(
                    scriptsComplete
                        ? extraction
                        : {
                              ...extraction,
                              coverage: extraction.coverage === 'error' ? 'error' : 'partial',
                              diagnostics: [...extraction.diagnostics, diagnostic('script-list-limit')],
                          },
                    instance,
                );
            } catch {
                yield {
                    instanceId,
                    coverage: 'error',
                    candidates: [],
                    diagnostics: [diagnostic('script-source-failed')],
                };
            }
        }
    },
};
