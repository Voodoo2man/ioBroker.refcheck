import ts from 'typescript';
import type { Candidate, Diagnostic, Extraction, Source, TargetType, Usage } from '../model';
import { diagnostic, enabled, isRecord, makeCandidate, type Obj } from './shared';

const sourceId = 'javascript';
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
const subscribe = new Set(['on', 'subscribe']);

function literal(node: ts.Expression): string | undefined {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
        return node.text;
    }
    return undefined;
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
function hasDynamicSyntax(expr: ts.Expression): boolean {
    return /\*|\$\(|new\s+RegExp|\bRegExp\b/.test(expr.getText());
}
function getIds(expr: ts.Expression, field = 0): Array<{ id: string; node: ts.Node; index?: number }> {
    const out: Array<{ id: string; node: ts.Node; index?: number }> = [];
    const add = (n: ts.Expression, index?: number): void => {
        const id = literal(n);
        if (id && !/[*?$()]/.test(id)) {
            out.push({ id, node: n, index });
        }
    };
    const walk = (n: ts.Expression): void => {
        if (ts.isArrayLiteralExpression(n)) {
            n.elements.forEach((el, i) => {
                if (ts.isExpression(el)) {
                    add(el, i);
                }
            });
        } else if (ts.isObjectLiteralExpression(n)) {
            const p = n.properties.find(
                x => ts.isPropertyAssignment(x) && x.name.getText().replace(/["']/g, '') === 'id',
            );
            if (p && ts.isPropertyAssignment(p)) {
                walk(p.initializer);
            }
        } else {
            add(n);
        }
    };
    void field;
    walk(expr);
    return out;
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
function isShadowed(name: string, node: ts.Node): boolean {
    for (let current: ts.Node | undefined = node.parent; current; current = current.parent) {
        if (hasDirectBinding(current, name)) {
            return true;
        }
    }
    return false;
}
function resolvedId(id: string, api: string, instance: string): string {
    if (!id || id.startsWith('javascript.') || id.startsWith('0_userdata.0.')) {
        return id;
    }
    if (
        !id.includes('.') &&
        api !== 'getStateAsync' &&
        api !== 'getObjectAsync' &&
        api !== 'existsObject' &&
        api !== 'existsObjectAsync'
    ) {
        return `javascript.${instance}.${id}`;
    }
    return id;
}

function extractJavascript(instanceId: string, objects: Obj[]): Extraction {
    const candidates: Candidate[] = [];
    const diagnostics: Diagnostic[] = [];
    let coverage: Extraction['coverage'] = 'complete';
    for (const obj of objects) {
        if (obj.type !== 'script' || !obj._id.startsWith('script.js.') || typeof obj.common?.source !== 'string') {
            continue;
        }
        const native = isRecord(obj.native) ? obj.native : {};
        if (native.protected) {
            coverage = 'partial';
            diagnostics.push(diagnostic('protected-script', { objectId: obj._id }));
            continue;
        }
        const text = obj.common.source;
        const isBlockly = obj.common.engineType === 'Blockly';
        const code = isBlockly ? text.replace(/\n\/\/[^\n]*$/, '') : text;
        const sf = ts.createSourceFile(obj._id, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
        const parseDiagnostics =
            (sf as ts.SourceFile & { parseDiagnostics?: readonly ts.Diagnostic[] }).parseDiagnostics ?? [];
        if (parseDiagnostics.length) {
            coverage = 'partial';
            diagnostics.push(diagnostic('script-parse-error', { objectId: obj._id }));
            continue;
        }
        const createdIds = new Set<string>();
        const findCreated = (node: ts.Node): void => {
            if (
                ts.isCallExpression(node) &&
                (methodName(node) === 'createState' || methodName(node) === 'createStateAsync') &&
                isSandboxCall(node, methodName(node)!) &&
                !isShadowed(methodName(node)!, node)
            ) {
                const id = node.arguments[0] && literal(node.arguments[0]);
                if (id) {
                    createdIds.add(resolvedId(id, methodName(node)!, instanceId));
                }
            }
            ts.forEachChild(node, findCreated);
        };
        findCreated(sf);
        const add = (
            id: string,
            node: ts.Node,
            expected: readonly TargetType[],
            usage: Usage,
            kind: string,
            uncertain = false,
        ): void => {
            const targetId = resolvedId(id, kind, instanceId);
            if (createdIds.has(targetId)) {
                return;
            }
            const { line, character } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
            candidates.push(
                makeCandidate(
                    sourceId,
                    instanceId,
                    resolvedId(id, kind, instanceId),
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
                ),
            );
        };
        const addDynamic = (node: ts.Node, expected: readonly TargetType[], usage: Usage): void => {
            const { line, character } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
            candidates.push(
                makeCandidate(
                    sourceId,
                    instanceId,
                    '',
                    expected,
                    usage,
                    'dynamic',
                    {
                        objectId: obj._id,
                        line: line + 1,
                        column: character + 1,
                        label: isBlockly ? 'generated Blockly code' : undefined,
                    },
                    { inactive: !enabled(obj), uncertain: true },
                ),
            );
        };
        const visit = (n: ts.Node): void => {
            if (ts.isCallExpression(n)) {
                const name = methodName(n);
                if (name && isSandboxCall(n, name) && !isShadowed(name, n)) {
                    const args = [...n.arguments];
                    const locationExpr = args[0];
                    if (name === 'getHistory' || name === 'getHistoryAsync') {
                        const options = args.find(ts.isObjectLiteralExpression);
                        const p = options?.properties.find(
                            x => ts.isPropertyAssignment(x) && x.name.getText().replace(/["']/g, '') === 'id',
                        );
                        if (p && ts.isPropertyAssignment(p) && ts.isStringLiteral(p.initializer)) {
                            add(p.initializer.text, p.initializer, ['state'], 'read', name);
                        }
                    } else if (
                        locationExpr &&
                        (stateRead.has(name) ||
                            stateWrite.has(name) ||
                            objectRead.has(name) ||
                            objectWrite.has(name) ||
                            name === 'onObject' ||
                            name === 'subscribeObject' ||
                            subscribe.has(name))
                    ) {
                        const isObject =
                            objectRead.has(name) ||
                            objectWrite.has(name) ||
                            name === 'onObject' ||
                            name === 'subscribeObject';
                        const usage: Usage =
                            stateWrite.has(name) ||
                            objectWrite.has(name) ||
                            name === 'setState' ||
                            name === 'setStateAsync'
                                ? 'write'
                                : name.startsWith('on') || name === 'subscribe'
                                  ? 'trigger'
                                  : 'read';
                        if (ts.isStringLiteral(locationExpr) || ts.isNoSubstitutionTemplateLiteral(locationExpr)) {
                            const str = literal(locationExpr);
                            if (str && !/[*?$()]/.test(str)) {
                                add(str, locationExpr, isObject ? ['object'] : ['state'], usage, name);
                            } else if (str) {
                                addDynamic(locationExpr, isObject ? ['object'] : ['state'], usage);
                            }
                        } else if (
                            ts.isArrayLiteralExpression(locationExpr) ||
                            ts.isObjectLiteralExpression(locationExpr)
                        ) {
                            for (const item of getIds(locationExpr)) {
                                add(item.id, item.node, isObject ? ['object'] : ['state'], usage, name);
                            }
                            if (hasDynamicSyntax(locationExpr)) {
                                addDynamic(locationExpr, isObject ? ['object'] : ['state'], usage);
                            }
                        } else {
                            addDynamic(locationExpr, isObject ? ['object'] : ['state'], usage);
                        }
                    }
                }
            }
            ts.forEachChild(n, visit);
        };
        visit(sf);
    }
    return { instanceId, coverage, candidates, diagnostics };
}

export const javascriptSource: Source = {
    id: sourceId,
    async *collect(ctx) {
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
        try {
            scripts = await ctx.objects('script', 'script.js.');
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
        for (const instance of activeInstances) {
            if (ctx.signal.aborted) {
                return;
            }
            const instanceId = instance._id.slice('system.adapter.'.length);
            const eligible = scripts.filter(o => {
                if (o.type !== 'script' || !o._id.startsWith('script.js.')) {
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
                yield extractJavascript(instanceId, eligible);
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
