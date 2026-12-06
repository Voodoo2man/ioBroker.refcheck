import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
    branchExcluded,
    hasMixedBranchState,
    setBranchExcluded,
    setBranchState,
} from '../src-admin/scan-scope-selection';
import { scriptExcluded, validScanScope } from '../src/scan-scope';

void test('minus actions exclude branches and checkboxes can include them again', () => {
    const dashboard = readFileSync('src-admin/dashboard.ts', 'utf8');
    assert.ok(dashboard.includes('data-scope-branch="exclude"'));
    assert.ok(!dashboard.includes('data-scope-branch="include"'));
    assert.ok(dashboard.includes('title="${esc(label)}" aria-label="${esc(label)}"'));
    assert.match(dashboard, /t\(path \? 'excludeBranch' : 'excludeInstance'\)/);
    assert.ok(dashboard.includes('aria-hidden="true">−</span></button>'));
    assert.ok(!dashboard.includes('scope-legend'));
    assert.match(dashboard, /excludeBranch: 'Exclude branch'/);
    assert.ok(!dashboard.includes('includeBranch'));
    assert.match(dashboard, /setBranchState\([\s\S]*?path,\s*!input\.checked/);
});

void test('only expandable script branches have a branch action', () => {
    const dashboard = readFileSync('src-admin/dashboard.ts', 'utf8');
    assert.match(dashboard, /child\.children\.size \? scopeBranchButtons\(instance, child\.id\) : ''/);
    assert.match(dashboard, /class="scope-row\$\{child\.children\.size \? '' : ' scope-script-leaf'\}"/);
    assert.match(dashboard, /\$\{instanceCheck\}\$\{scopeBranchButtons\(instance\)\}/);
    assert.match(dashboard, /data-scope-script="\$\{esc\(child\.id\)\}"/);
});

void test('script checkboxes remain independently selectable under an excluded instance', () => {
    const dashboard = readFileSync('src-admin/dashboard.ts', 'utf8');
    assert.match(dashboard, /!branchExcluded\(excluded, included, child\.id, instanceExcluded\)/);
    assert.match(dashboard, /input\.checked = !branchExcluded\(paths, included, path, instanceExcluded\);/);
    assert.match(dashboard, /scanSettings\.scope\.includedScripts\[instance\] = \[\];/);
});

void test('mixed states represent exclusions and explicit inclusions below a branch', () => {
    assert.equal(hasMixedBranchState(['script.js.folder.child'], [], 'script.js.folder'), true);
    assert.equal(hasMixedBranchState(['script.js.folder.child'], [], 'script.js.foldered'), false);
    assert.equal(hasMixedBranchState(['script.js.folder'], ['script.js.folder.child'], 'script.js.folder'), true);
    assert.equal(
        hasMixedBranchState(['script.js.folder'], ['script.js.folder.child'], 'script.js.folder.child'),
        false,
    );
    assert.equal(hasMixedBranchState([], ['script.js.folder.child'], 'script.js', true), true);
    assert.equal(hasMixedBranchState([], ['script.js.folder.child'], 'script.js.folder', true), true);

    const dashboard = readFileSync('src-admin/dashboard.ts', 'utf8');
    assert.match(
        dashboard,
        /input\.indeterminate = hasMixedBranchState\(paths, included, 'script\.js', instanceExcluded\);/,
    );
    assert.match(dashboard, /input\.indeterminate = hasMixedBranchState\(paths, included, path, instanceExcluded\);/);
    assert.match(dashboard, /if \(activeView === 'scanSettings' && scanSettings\) \{\s*updateScopeControls\(\);/);
    assert.match(dashboard, /updateScopeControls\(instance\);/);
});

void test('activating an instance enables all descendants and can be narrowed independently', () => {
    const dashboard = readFileSync('src-admin/dashboard.ts', 'utf8');
    assert.match(dashboard, /\$\{scope\.excludedInstances\.includes\(instance\) \? '' : 'checked'\}/);
    assert.match(dashboard, /scanSettings\.scope\.excludedScripts\[instance\] = \[\];/);
    assert.match(dashboard, /input\.checked = !branchExcluded\(paths, included, path, instanceExcluded\);/);
    assert.match(dashboard, /scanSettings\.scope\.includedScripts\[instance\] = \[\];/);
});

void test('minus actions remain enabled and exclude their branch or instance', () => {
    const dashboard = readFileSync('src-admin/dashboard.ts', 'utf8');
    const branchHandlerStart = dashboard.indexOf("app.querySelectorAll<HTMLButtonElement>('[data-scope-branch]')");
    const branchHandler = dashboard.slice(
        branchHandlerStart,
        dashboard.indexOf(
            "app.querySelectorAll<HTMLInputElement>('[data-scope-instance], [data-scope-script]')",
            branchHandlerStart,
        ),
    );
    assert.doesNotMatch(dashboard, /scopeBranchButtons\(instance, child\.id, inherited\)/);
    assert.doesNotMatch(dashboard, /button\.disabled = hasExcludedAncestor/);
    assert.match(branchHandler, /setBranchExcluded\([\s\S]*?,\s*path,\s*true,\s*\)/);
    assert.match(
        branchHandler,
        /scanSettings\.scope\.excludedInstances = \[\s*\.\.\.new Set\(\[\.\.\.scanSettings\.scope\.excludedInstances, instance\]\),\s*\];/,
    );
    assert.doesNotMatch(branchHandler, /delete scanSettings\.scope\.excludedScripts\[instance\]/);
});

void test('scope tree aligns instance and nested controls in their intended order', () => {
    const css = readFileSync('admin/dashboard.css', 'utf8');
    assert.match(css, /\.scope-row\s*\{[^}]*grid-template-columns: auto 1em 26px minmax\(0, 1fr\)/);
    assert.match(
        css,
        /\.scope-row:not\(\.scope-instance\)\s*\{[^}]*grid-template-columns: 1em 1px 1em 26px minmax\(0, 1fr\)/,
    );
    assert.match(
        css,
        /\.scope-row:not\(\.scope-instance\)\.scope-script-leaf\s*\{[^}]*grid-template-columns: 1em 1px 1em minmax\(0, 1fr\)/,
    );
    assert.match(css, /\.scope-row:not\(\.scope-instance\)\.scope-script-leaf > \.scope-leaf\s*\{[^}]*grid-column: 4/);
    assert.match(css, /\.scope-row:not\(\.scope-instance\)::before\s*\{[^}]*grid-column: 2/);
    assert.match(css, /\.scope-row:not\(\.scope-instance\) > input\s*\{[^}]*grid-column: 3/);
    assert.match(css, /\.scope-row:not\(\.scope-instance\) > \.scope-actions\s*\{[^}]*grid-column: 4/);
    assert.match(
        css,
        /\.scope-row:not\(\.scope-instance\) > details\s*\{[^}]*grid-column: 1 \/ 6;[^}]*grid-template-columns: minmax\(0, 1fr\)/,
    );
    assert.match(
        css,
        /\.scope-row:not\(\.scope-instance\) summary\s*\{[^}]*grid-template-columns: 1em 1px 1em 26px minmax\(0, 1fr\)/,
    );
    assert.match(css, /\.scope-row:not\(\.scope-instance\) \.scope-children\s*\{[^}]*grid-column: 1 \/ -1/);
    assert.match(
        css,
        /\.scope-instance > details > summary,\s*\.scope-instance > details > \.scope-children\s*\{[^}]*grid-column: 1 \/ -1/,
    );
    assert.match(
        css,
        /\.scope-row summary::before\s*\{[^}]*font-size: 1\.8em;[^}]*line-height: 1;[^}]*justify-self: center/,
    );
});

void test('branch exclusion covers future descendants without affecting similarly named siblings', () => {
    const paths = setBranchExcluded(['script.js.a.child', 'script.js.ab', 'script.js.other'], 'script.js.a', true);
    assert.deepEqual(paths, ['script.js.ab', 'script.js.other', 'script.js.a']);
    const scope = { excludedInstances: [], excludedScripts: { 'javascript.0': paths } };
    assert.equal(scriptExcluded(scope, 'javascript.0', 'script.js.a'), true);
    assert.equal(scriptExcluded(scope, 'javascript.0', 'script.js.a.new.child'), true);
    assert.equal(scriptExcluded(scope, 'javascript.0', 'script.js.abc'), false);
    assert.equal(scriptExcluded(scope, 'javascript.1', 'script.js.a.new'), false);
    assert.deepEqual(setBranchExcluded(paths, 'script.js.a', false), ['script.js.ab', 'script.js.other']);
});

void test('an explicitly included child overrides its excluded ancestor only', () => {
    const state = setBranchState(['script.js.global'], [], 'script.js.global.shared', false);
    assert.deepEqual(state, {
        excluded: ['script.js.global'],
        included: ['script.js.global.shared'],
    });
    const scope = {
        excludedInstances: [],
        excludedScripts: { 'javascript.0': state.excluded },
        includedScripts: { 'javascript.0': state.included },
    };
    assert.equal(scriptExcluded(scope, 'javascript.0', 'script.js.global'), true);
    assert.equal(scriptExcluded(scope, 'javascript.0', 'script.js.global.sibling'), true);
    assert.equal(scriptExcluded(scope, 'javascript.0', 'script.js.global.shared'), false);
    assert.equal(scriptExcluded(scope, 'javascript.0', 'script.js.global.shared.child'), false);
    assert.equal(
        scriptExcluded({ ...scope, excludedInstances: ['javascript.0'] }, 'javascript.0', 'script.js.global.shared'),
        false,
    );
    assert.equal(
        scriptExcluded({ ...scope, excludedInstances: ['javascript.0'] }, 'javascript.0', 'script.js.global.sibling'),
        true,
    );
    assert.equal(
        scriptExcluded(
            {
                excludedInstances: ['javascript.0'],
                excludedScripts: { 'javascript.0': ['script.js.global', 'script.js.global.shared.deep'] },
                includedScripts: { 'javascript.0': ['script.js.global.shared'] },
            },
            'javascript.0',
            'script.js.global.shared.deep',
        ),
        true,
    );
    const excludedInstance = setBranchState([], [], 'script.js.global.shared', false, true);
    assert.deepEqual(excludedInstance, {
        excluded: [],
        included: ['script.js.global.shared'],
    });
    assert.equal(branchExcluded([], excludedInstance.included, 'script.js.global.shared', true), false);
    assert.equal(branchExcluded([], excludedInstance.included, 'script.js.global.sibling', true), true);
    assert.equal(validScanScope(scope), true);
    assert.equal(validScanScope({ ...scope, includedScripts: { 'javascript.0': ['bad-path'] } }), false);
});

void test('including a branch removes its own and descendant exclusions only', () => {
    assert.deepEqual(
        setBranchExcluded(['script.js.a', 'script.js.a.child', 'script.js.ab', 'script.js.b'], 'script.js.a', false),
        ['script.js.ab', 'script.js.b'],
    );
    assert.equal(branchExcluded(['script.js.a'], [], 'script.js.a.child'), true);
    assert.equal(branchExcluded(['script.js.a'], [], 'script.js.ab.child'), false);
    assert.equal(branchExcluded(['script.js.a'], [], 'script.js.a'), true);
});
