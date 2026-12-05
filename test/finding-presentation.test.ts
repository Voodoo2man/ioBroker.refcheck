import assert from 'node:assert/strict';
import test from 'node:test';
import {
    findingActionKey,
    findingGuidanceKeys,
    findingLabelKey,
    formatJavaScriptScriptPath,
    javascriptSourceLineLocation,
} from '../src-admin/finding-presentation';

void test('missing alias targets are not presented as alias-to-alias links', () => {
    const finding = { kind: 'alias-target', outcome: 'missing' } as const;

    assert.equal(findingLabelKey(finding), 'missing');
    assert.deepEqual(findingGuidanceKeys(finding), ['meaningAliasTargetMissing', 'actionAliasTargetMissing']);
});

void test('missing IoT enum members are presented as enum errors with a safe removal action', () => {
    const missing = { kind: 'enum-member', outcome: 'missing' } as const;
    assert.equal(findingLabelKey(missing), 'enumMemberError');
    assert.equal(findingActionKey(missing), 'removeEnumMember');
    assert.deepEqual(findingGuidanceKeys(missing), ['meaningEnumMemberMissing', 'actionEnumMemberMissing']);

    const conflict = { kind: 'enum-member', outcome: 'type-conflict' } as const;
    assert.equal(findingLabelKey(conflict), 'typeConflict');
    assert.equal(findingActionKey(conflict), undefined);
});

void test('unconfigured JavaScript targets explain that an ID was omitted', () => {
    const finding = { kind: 'javascript-target-unconfigured', outcome: 'invalid' } as const;

    assert.equal(findingLabelKey(finding), 'javascriptTargetUnconfigured');
    assert.deepEqual(findingGuidanceKeys(finding), [
        'meaningJavascriptTargetUnconfigured',
        'actionJavascriptTargetUnconfigured',
    ]);
});

void test('invalid alias chains retain their specific explanation', () => {
    const finding = { kind: 'alias-target', outcome: 'invalid' } as const;

    assert.equal(findingLabelKey(finding), 'aliasToAlias');
    assert.deepEqual(findingGuidanceKeys(finding), ['meaningAliasToAlias', 'actionAliasToAlias']);
});

void test('JavaScript script locations omit the technical prefix and separate folders from scripts', () => {
    assert.equal(formatJavaScriptScriptPath('script.js.Sonstiges.3D_Drucker'), 'Sonstiges / 3D_Drucker');
    assert.equal(formatJavaScriptScriptPath('script.js.3D_Drucker'), '3D_Drucker');
    assert.equal(formatJavaScriptScriptPath('adapter.0.script'), undefined);
    assert.equal(formatJavaScriptScriptPath('script.js.'), undefined);
});

void test('source-line lookup accepts current JavaScript script findings only', () => {
    const blocklyFinding = {
        sourceId: 'javascript',
        kind: 'javascript-api-state-id',
        outcome: 'missing',
        location: { objectId: 'script.js.Sonstiges.3D_Drucker', line: 20 },
    } as const;
    assert.deepEqual(javascriptSourceLineLocation(blocklyFinding), {
        objectId: 'script.js.Sonstiges.3D_Drucker',
        line: 20,
    });
    assert.equal(javascriptSourceLineLocation({ ...blocklyFinding, sourceId: 'matter' }), undefined);
    assert.equal(javascriptSourceLineLocation({ ...blocklyFinding, stale: true }), undefined);
    assert.equal(
        javascriptSourceLineLocation({ ...blocklyFinding, location: { ...blocklyFinding.location, line: 0 } }),
        undefined,
    );
});
