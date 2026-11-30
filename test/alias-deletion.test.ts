import assert from 'node:assert/strict';
import test from 'node:test';
import {
    AliasObjectChangedError,
    deleteAliasObjectSafely,
    isAliasStateObject,
    isDeletableAliasId,
    isUnconfiguredAliasCandidate,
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
        null,
        undefined,
        42,
    ]) {
        assert.equal(isDeletableAliasId(id), false, String(id));
    }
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
                return { _id: aliasId, type: 'state', common: alias === undefined ? {} : { alias } };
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
