import assert from 'node:assert/strict';
import test from 'node:test';
import { findObjectReferences } from '../src/object-references';

void test('matches only exact requested IDs and does not treat an object _id as a reference', () => {
    const result = findObjectReferences(
        [
            {
                _id: 'device.0.exact',
                type: 'state',
                common: {
                    exact: 'device.0.target',
                    prefix: 'device.0.target.child',
                    suffix: 'prefix.device.0.target',
                    nested: { value: 'device.0.target' },
                },
                native: { nested: { value: 'device.0.target' } },
            },
            { _id: 'device.0.target', type: 'state' },
        ],
        ['device.0.target'],
    );

    assert.deepEqual(result, {
        complete: true,
        candidates: [
            {
                objectId: 'device.0.exact',
                targetId: 'device.0.target',
                path: ['common', 'exact'],
                kind: 'object',
            },
            {
                objectId: 'device.0.exact',
                targetId: 'device.0.target',
                path: ['common', 'nested', 'value'],
                kind: 'object',
            },
            {
                objectId: 'device.0.exact',
                targetId: 'device.0.target',
                path: ['native', 'nested', 'value'],
                kind: 'object',
            },
        ],
    });
});

void test('returns precise nested and array paths, including enum members', () => {
    const result = findObjectReferences(
        [
            {
                _id: 'enum.rooms',
                type: 'enum',
                common: { members: ['device.0.light', 'device.0.sensor'] },
            },
            {
                _id: 'adapter.0.config',
                type: 'config',
                native: { mappings: [{ target: 'device.0.light' }] },
            },
        ],
        ['device.0.light'],
    );

    assert.deepEqual(result, {
        complete: true,
        candidates: [
            {
                objectId: 'enum.rooms',
                targetId: 'device.0.light',
                path: ['common', 'members', 0],
                kind: 'enum',
            },
            {
                objectId: 'adapter.0.config',
                targetId: 'device.0.light',
                path: ['native', 'mappings', 0, 'target'],
                kind: 'object',
            },
        ],
    });
});

void test('quotes unusual property names so candidate paths remain unambiguous', () => {
    const result = findObjectReferences(
        [{ _id: 'adapter.0.config', common: { 'field.with.dot': { '[value]': 'target' } } }],
        ['target'],
    );

    assert.deepEqual(result.candidates[0]?.path, ['common', 'field.with.dot', '[value]']);
});

void test('reports incomplete results when traversal bounds omit data', () => {
    const object = {
        _id: 'adapter.0.config',
        common: { direct: 'target', nested: { value: 'target' } },
        native: { after: 'target' },
    };

    const depthLimited = findObjectReferences([object], ['target'], { maxDepth: 0 });
    assert.deepEqual(
        depthLimited.candidates.map(candidate => candidate.path),
        [
            ['common', 'direct'],
            ['native', 'after'],
        ],
    );
    assert.equal(depthLimited.complete, false);

    const nodeLimited = findObjectReferences([object], ['target'], { maxNodes: 1 });
    assert.deepEqual(nodeLimited.candidates, []);
    assert.equal(nodeLimited.complete, false);

    const objectLimited = findObjectReferences([object, object], ['target'], { maxObjects: 1 });
    assert.equal(objectLimited.candidates.length, 3);
    assert.equal(objectLimited.complete, false);

    const candidateLimited = findObjectReferences([object], ['target'], { maxCandidates: 1 });
    assert.equal(candidateLimited.candidates.length, 1);
    assert.equal(candidateLimited.complete, false);
});

void test('marks cyclic or unidentifiable reference data incomplete', () => {
    const cyclic: Record<string, unknown> = { value: 'target' };
    cyclic.loop = cyclic;

    const result = findObjectReferences(
        [{ _id: 'adapter.0.cyclic', common: cyclic }, { common: { value: 'target' } }],
        ['target'],
    );

    assert.deepEqual(result.candidates, [
        {
            objectId: 'adapter.0.cyclic',
            targetId: 'target',
            path: ['common', 'value'],
            kind: 'object',
        },
    ]);
    assert.equal(result.complete, false);
});
