import assert from 'node:assert/strict';
import test from 'node:test';
import {
    AliasObjectChangedError,
    aliasDeletionEvidence,
    aliasDeletionObjectMatches,
    deleteAliasObjectSafely,
    isAliasStateObject,
    isDeletableAliasId,
    isUnconfiguredAliasCandidate,
    simpleMissingAliasEvidence,
} from '../src/alias-deletion';

void test('accepts only safe, exact non-root alias.0 IDs with Unicode dot-separated segments', () => {
    for (const id of [
        'alias.0.livingroom.light',
        'alias.0.sensor_1',
        'alias.0.küche.temperature',
        'alias.0.$sensor-name',
        'alias.0.e\u0301tage',
    ]) {
        assert.equal(isDeletableAliasId(id), true, id);
    }

    for (const id of [
        'alias.0',
        'alias.0.',
        'alias.0.light*',
        'alias.0.light?',
        'alias.0.[light]',
        'alias.0.{light,temp}',
        'alias.0..light',
        'alias.0.light.',
        'alias.0.room/light',
        'alias.0.room\\light',
        'alias.0.@light',
        'alias.1.light',
        'alias.00.light',
        '0_userdata.0.light',
        'xalias.0.light',
        ' alias.0.light',
        'alias.0.light ',
        'alias.0.room. light',
        null,
        undefined,
        42,
    ]) {
        assert.equal(isDeletableAliasId(id), false, String(id));
    }
});

void test('accepts safe alias IDs with internal spaces through evidence validation and deletion', async () => {
    const aliasId = 'alias.0.Sensoren.Bewegungsmelder.Katzenklo Bewegungsmelder.occupancy_timeout';
    const targetId = 'device.0.missing';
    const evidence = aliasDeletionEvidence({
        key: 'a'.repeat(64),
        sourceId: 'alias',
        instanceId: 'alias.0',
        kind: 'alias-target',
        outcome: 'missing',
        targetId,
        location: { objectId: aliasId, path: ['common', 'alias', 'id'] },
    });

    assert.equal(evidence?.aliasId, aliasId);
    assert.equal(isDeletableAliasId('alias.0.Sensoren.Bewegungsmelder. Katzenklo.occupancy_timeout'), false);

    let deleted = false;
    await deleteAliasObjectSafely(
        aliasId,
        'id',
        targetId,
        async id => ({ _id: id, type: 'state', common: { alias: { id: targetId } }, native: {} }),
        async id => {
            assert.equal(id, aliasId);
            deleted = true;
        },
    );
    assert.equal(deleted, true);
});

void test('recognizes alias state objects, including empty config, and unconfigured candidates', () => {
    assert.equal(isAliasStateObject({ type: 'state', common: { alias: { id: 'device.0.source' } } }), true);
    assert.equal(isAliasStateObject({ type: 'state', common: { alias: {} } }), true);

    for (const [common, isAliasObject] of [
        [{}, false],
        [{ alias: undefined }, false],
        [{ alias: null }, false],
        [{ alias: {} }, true],
    ] as const) {
        const object = { type: 'state', common };
        assert.equal(isUnconfiguredAliasCandidate(object), true);
        assert.equal(isAliasStateObject(object), isAliasObject);
    }
    assert.equal(isUnconfiguredAliasCandidate({ type: 'state', common: { alias: { id: 'device.0.source' } } }), false);
});

void test('rejects non-alias and non-state inputs safely', () => {
    for (const value of [
        null,
        undefined,
        'state',
        42,
        [],
        { type: 'channel', common: { alias: {} } },
        { type: 'state' },
        { type: 'state', common: null },
        { type: 'state', common: [] },
        { type: 'state', common: { alias: [] } },
        { type: 'state', common: { alias: 'device.0.source' } },
    ]) {
        assert.equal(isAliasStateObject(value), false);
        assert.equal(isUnconfiguredAliasCandidate(value), false);
    }
});

void test('accepts only current active direct missing-alias evidence for simple alias states', () => {
    const evidence = {
        key: 'a'.repeat(64),
        sourceId: 'alias',
        instanceId: 'alias.0',
        kind: 'alias-target',
        outcome: 'missing',
        stale: false,
        inactive: false,
        usage: 'link',
        expected: ['state'],
        targetId: 'device.0.missing',
        location: { objectId: 'alias.0.room.lamp', path: ['common', 'alias', 'id'] },
    };
    assert.deepEqual(simpleMissingAliasEvidence(evidence), {
        key: evidence.key,
        aliasId: 'alias.0.room.lamp',
        targetId: 'device.0.missing',
    });

    for (const patch of [
        { outcome: 'type-conflict' },
        { outcome: 'cycle' },
        { stale: true },
        { inactive: true },
        { usage: 'read' },
        { expected: ['channel'] },
        { instanceId: 'alias.1' },
        { location: { objectId: 'alias.0.room.lamp', path: ['common', 'alias', 'id', 'read'] } },
        { location: { objectId: 'alias.0.room.lamp', path: ['common', 'alias', 'id'] }, targetId: 'alias.0.other' },
    ]) {
        assert.equal(simpleMissingAliasEvidence({ ...evidence, ...patch }), undefined, JSON.stringify(patch));
    }
});

void test('accepts only current findings allowed by individual alias deletion', () => {
    const base = {
        key: 'a'.repeat(64),
        sourceId: 'alias',
        instanceId: 'alias.0',
        kind: 'alias-target',
        outcome: 'missing',
        stale: false,
        inactive: false,
        targetId: 'device.0.missing',
        location: { objectId: 'alias.0.room.lamp', path: ['common', 'alias', 'id'] },
    };
    assert.deepEqual(aliasDeletionEvidence(base), {
        key: base.key,
        aliasId: 'alias.0.room.lamp',
        targetId: base.targetId,
        direction: 'id',
        kind: 'alias-target',
        outcome: 'missing',
    });
    assert.equal(
        aliasDeletionEvidence({
            ...base,
            kind: 'alias-target-unconfigured',
            outcome: 'invalid',
            targetId: '',
        })?.targetId,
        '',
    );
    assert.equal(
        aliasDeletionEvidence({
            ...base,
            outcome: 'type-conflict',
            location: { objectId: 'alias.0.room.lamp', path: ['common', 'alias', 'id', 'write'] },
        })?.direction,
        'write',
    );
    for (const patch of [
        { sourceId: 'javascript' },
        { instanceId: 'alias.1' },
        { kind: 'javascript-binding' },
        { outcome: 'dynamic' },
        { stale: true },
        { inactive: true },
        { location: { objectId: 'device.0.not-alias', path: ['common', 'alias', 'id'] } },
        { location: { objectId: 'alias.0.room.lamp', path: ['native', 'alias', 'id'] } },
        { kind: 'alias-target-unconfigured', targetId: 'device.0.missing' },
        { kind: 'alias-target', targetId: '' },
    ]) {
        assert.equal(aliasDeletionEvidence({ ...base, ...patch }), undefined, JSON.stringify(patch));
    }
});

void test('batch alias object revalidation supports unconfigured direct and directional findings only', () => {
    const unconfigured = {
        key: 'a'.repeat(64),
        aliasId: 'alias.0.unconfigured',
        targetId: '',
        direction: 'id' as const,
        kind: 'alias-target-unconfigured' as const,
        outcome: 'invalid' as const,
    };
    const object = {
        _id: unconfigured.aliasId,
        type: 'state',
        common: { alias: {} },
        native: {},
    };
    assert.equal(aliasDeletionObjectMatches(object, unconfigured), true);
    assert.equal(
        aliasDeletionObjectMatches({ ...object, common: { alias: { id: 'device.0.now-set' } } }, unconfigured),
        false,
    );
    assert.equal(aliasDeletionObjectMatches({ ...object, common: { enabled: false, alias: {} } }, unconfigured), false);

    const directional = {
        ...unconfigured,
        targetId: 'device.0.read',
        direction: 'read' as const,
        kind: 'alias-target' as const,
        outcome: 'type-conflict' as const,
    };
    assert.equal(
        aliasDeletionObjectMatches(
            { ...object, common: { alias: { id: { read: 'device.0.read', write: 'device.0.write' } } } },
            directional,
        ),
        true,
    );
    assert.equal(
        aliasDeletionObjectMatches({ ...object, common: { alias: { id: { read: 'device.0.changed' } } } }, directional),
        false,
    );
});

void test('deletes only when a fresh direct alias target still matches, including unconfigured aliases', async () => {
    const aliasId = 'alias.0.livingroom.light';
    const cases: Array<{ alias: unknown; expectedTargetId: string }> = [
        { alias: undefined, expectedTargetId: '' },
        { alias: null, expectedTargetId: '' },
        { alias: {}, expectedTargetId: '' },
        { alias: { id: '' }, expectedTargetId: '' },
        { alias: { id: '   ' }, expectedTargetId: '' },
        { alias: { id: undefined }, expectedTargetId: '' },
        { alias: { id: null }, expectedTargetId: '' },
        { alias: { id: 42 }, expectedTargetId: '' },
        { alias: { id: false }, expectedTargetId: '' },
        { alias: { id: [] }, expectedTargetId: '' },
        { alias: { id: 'device.0.source' }, expectedTargetId: 'device.0.source' },
    ];
    for (const { alias, expectedTargetId } of cases) {
        const events: string[] = [];
        await deleteAliasObjectSafely(
            aliasId,
            'id',
            expectedTargetId,
            async id => {
                events.push('get');
                assert.equal(id, aliasId);
                return { _id: aliasId, type: 'state', common: alias === undefined ? {} : { alias }, native: {} };
            },
            async id => {
                events.push('delete');
                assert.equal(id, aliasId);
            },
        );
        assert.deepEqual(events, ['get', 'delete']);
    }
});

void test('nested alias directions require and compare the current alias.id record', async () => {
    const aliasId = 'alias.0.livingroom.light';
    const current = {
        _id: aliasId,
        type: 'state',
        common: { alias: { id: { read: 'device.0.read', write: 'device.0.write' } } },
        native: {},
    };

    for (const [direction, expectedTargetId] of [
        ['read', 'device.0.read'],
        ['write', 'device.0.write'],
    ] as const) {
        let deleted = false;
        await deleteAliasObjectSafely(
            aliasId,
            direction,
            expectedTargetId,
            async () => current,
            async () => {
                deleted = true;
            },
        );
        assert.equal(deleted, true, direction);
    }

    const missingDirectionTargets = {
        _id: aliasId,
        type: 'state',
        common: { alias: { id: { read: null, write: 42 } } },
        native: {},
    };
    for (const direction of ['read', 'write'] as const) {
        let deleted = false;
        await deleteAliasObjectSafely(
            aliasId,
            direction,
            '',
            async () => missingDirectionTargets,
            async () => {
                deleted = true;
            },
        );
        assert.equal(deleted, true, direction);
    }

    let deleted = false;
    await assert.rejects(
        deleteAliasObjectSafely(
            aliasId,
            'read',
            'device.0.read',
            async () => ({ _id: aliasId, type: 'state', common: { alias: { id: 'device.0.read' } } }),
            async () => {
                deleted = true;
            },
        ),
        AliasObjectChangedError,
    );
    assert.equal(deleted, false);
});

void test('rejects stale targets, mismatched object IDs, and unsafe alias IDs without deleting', async () => {
    const cases: Array<{ aliasId: string; object: unknown; expectedTargetId: string }> = [
        {
            aliasId: 'alias.0.livingroom.light',
            object: { _id: 'alias.0.livingroom.light', type: 'state', common: { alias: { id: 'device.0.new' } } },
            expectedTargetId: 'device.0.old',
        },
        {
            aliasId: 'alias.0.livingroom.light',
            object: { _id: 'alias.0.other', type: 'state', common: { alias: { id: 'device.0.old' } } },
            expectedTargetId: 'device.0.old',
        },
        {
            aliasId: 'alias.0.livingroom.light',
            object: {
                _id: 'alias.0.livingroom.light',
                type: 'state',
                common: { alias: { id: { read: 'device.0.read', write: 'device.0.write' } } },
            },
            expectedTargetId: '',
        },
        {
            aliasId: 'alias.0.livingroom.*',
            object: { _id: 'alias.0.livingroom.*', type: 'state', common: { alias: { id: 'device.0.old' } } },
            expectedTargetId: 'device.0.old',
        },
    ];

    for (const item of cases) {
        let read = false;
        let deleted = false;
        await assert.rejects(
            deleteAliasObjectSafely(
                item.aliasId,
                'id',
                item.expectedTargetId,
                async () => {
                    read = true;
                    return item.object;
                },
                async () => {
                    deleted = true;
                },
            ),
            AliasObjectChangedError,
        );
        assert.equal(deleted, false);
        if (item.aliasId.includes('*')) {
            assert.equal(read, false);
        }
    }
});
