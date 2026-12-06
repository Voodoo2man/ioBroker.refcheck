import assert from 'node:assert/strict';
import test from 'node:test';
import { findCustomDataPointCandidates, findObjectReferences } from '../src/object-references';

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

void test('collects more than 5,000 matching references within the default candidate budget', () => {
    const targetId = 'javascript.0.custom-target';
    const objects = Array.from({ length: 5_001 }, (_, index) => ({
        _id: `adapter.0.config-${index}`,
        common: { target: targetId },
    }));

    const result = findObjectReferences(objects, [targetId]);

    assert.equal(result.candidates.length, 5_001);
    assert.equal(result.complete, true);
});

void test('does not inspect script source text as generic object configuration', () => {
    const result = findObjectReferences(
        [
            {
                _id: 'script.js.protected',
                type: 'script',
                common: { source: "getState('device.0.target');", name: 'Script' },
                native: { protected: true },
            },
            { _id: 'adapter.0.config', type: 'instance', native: { target: 'device.0.target' } },
        ],
        ['device.0.target'],
    );

    assert.deepEqual(
        result.candidates.map(candidate => candidate.objectId),
        ['adapter.0.config'],
    );
});

const manualDescriptionTranslations = [
    ['en', 'Manually created'],
    ['de', 'Manuell erzeugt'],
    ['es', 'Creación manual'],
    ['fr', 'Créé manuellement'],
    ['it', 'Creato manualmente'],
    ['nl', 'Handmatig aangemaakt'],
    ['pl', 'Utworzone ręcznie'],
    ['pt', 'Criação manual'],
    ['ru', 'Создан в админ'],
    ['uk', 'Створено вручну'],
    ['zh-cn', '手动创建'],
] as const;

for (const [language, description] of manualDescriptionTranslations) {
    void test(`recognizes the verified ${language} manual-object description`, () => {
        assert.deepEqual(
            findCustomDataPointCandidates([
                { _id: `foreign.0.${language}`, type: 'state', common: { desc: description } },
            ]),
            [{ objectId: `foreign.0.${language}`, reasons: ['manual-description'] }],
        );
    });
}

void test('keeps userdata candidates and recognizes manual states in other namespaces', () => {
    assert.deepEqual(
        findCustomDataPointCandidates([
            { _id: '0_userdata.0.noDescription', type: 'state' },
            { _id: 'javascript.0.created', type: 'state', common: { desc: 'Manually created' } },
            { _id: 'otherAdapter.12.created', type: 'state', common: { desc: 'Manuell erzeugt' } },
        ]),
        [
            { objectId: '0_userdata.0.noDescription', reasons: ['0_userdata.0'] },
            { objectId: 'javascript.0.created', reasons: ['manual-description'] },
            { objectId: 'otherAdapter.12.created', reasons: ['manual-description'] },
        ],
    );
});

void test('accepts localized description maps and conservatively normalizes text', () => {
    assert.deepEqual(
        findCustomDataPointCandidates([
            { _id: 'map.0.one', type: 'state', common: { desc: { en: 'manually CREATED ', de: 'free text' } } },
            { _id: 'map.0.two', type: 'state', common: { desc: { fr: '  Cre\u0301e\u0301 manuellement  ' } } },
            { _id: 'map.0.invalid', type: 'state', common: { desc: { en: 42, de: null } } },
        ]),
        [
            { objectId: 'map.0.one', reasons: ['manual-description'] },
            { objectId: 'map.0.two', reasons: ['manual-description'] },
        ],
    );
});

void test('rejects free text and partial matches and excludes non-state objects', () => {
    assert.deepEqual(
        findCustomDataPointCandidates([
            { _id: 'free.0.one', type: 'state', common: { desc: 'Manually created by Alex' } },
            { _id: 'free.0.two', type: 'state', common: { desc: 'manuell' } },
            { _id: 'free.0.three', type: 'state', common: { desc: 'Created manually' } },
            { _id: 'free.0.empty', type: 'state', common: { desc: '   ' } },
            { _id: 'free.0.undefined', type: 'state', common: { desc: undefined } },
            { _id: 'same.0.channel', type: 'channel', common: { desc: 'Manually created' } },
            { _id: 'same.0.device', type: 'device', common: { desc: 'Manuell erzeugt' } },
            { _id: 'same.0.folder', type: 'folder', common: { desc: 'Creación manual' } },
        ]),
        [],
    );
});

void test('deduplicates overlapping and repeated custom data point candidates', () => {
    assert.deepEqual(
        findCustomDataPointCandidates([
            { _id: '0_userdata.0.both', type: 'state', common: { desc: 'Manually created' } },
            { _id: '0_userdata.0.both', type: 'state', common: { desc: 'Manually created' } },
        ]),
        [{ objectId: '0_userdata.0.both', reasons: ['0_userdata.0', 'manual-description'] }],
    );
});

void test('uses the existing exact reference matching for custom candidates', () => {
    const objects = [
        { _id: 'javascript.0.referenced', type: 'state', common: { desc: 'Manually created' } },
        { _id: 'javascript.0.unreferenced', type: 'state', common: { desc: 'Manuell erzeugt' } },
        { _id: 'adapter.0.config', type: 'instance', native: { monitored: 'javascript.0.referenced' } },
    ];
    const customCandidates = findCustomDataPointCandidates(objects);
    const refs = findObjectReferences(
        objects,
        customCandidates.map(candidate => candidate.objectId),
    );

    assert.deepEqual([...new Set(refs.candidates.map(candidate => candidate.targetId))], ['javascript.0.referenced']);
    assert.equal(refs.complete, true);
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
