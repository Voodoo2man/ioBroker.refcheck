import assert from 'node:assert/strict';
import test from 'node:test';
import { findingActionKey, findingGuidanceKeys, findingLabelKey } from '../src-admin/finding-presentation';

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
