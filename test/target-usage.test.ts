import assert from 'node:assert/strict';
import test from 'node:test';
import type { Candidate } from '../src/model';
import { isTargetUsageId, TargetReferenceIndex, TargetUsageReferencePage, targetFamily } from '../src/target-usage';

function candidate(targetId: string, extra: Partial<Candidate> = {}): Candidate {
    return {
        sourceId: 'fixture',
        instanceId: 'fixture.0',
        targetId,
        expected: ['state'],
        usage: 'read',
        kind: 'literal',
        location: { objectId: 'fixture.0.config', path: ['native', 'target'] },
        ...extra,
    };
}

function state(id: string): ioBroker.Object {
    return { _id: id, type: 'state' } as ioBroker.Object;
}

void test('matches confident references by exact IDs for both target families', () => {
    const index = new TargetReferenceIndex();
    index.add(candidate('alias.0.room'));
    index.add(candidate('0_userdata.0.preference'));
    index.add(candidate('alias.0.room.child'));

    const items = index.rows([
        state('alias.0.room'),
        state('0_userdata.0.preference'),
        state('alias.0.room.child'),
        state('alias.0.other'),
    ]);
    assert.deepEqual(
        items.map(item => [item.targetId, item.family, item.status]),
        [
            ['0_userdata.0.preference', 'user-data', 'used'],
            ['alias.0.other', 'alias', 'not-referenced'],
            ['alias.0.room', 'alias', 'used'],
            ['alias.0.room.child', 'alias', 'used'],
        ],
    );
    assert.deepEqual(items.find(item => item.targetId === 'alias.0.room')?.references[0], {
        sourceId: 'fixture',
        instanceId: 'fixture.0',
        location: { objectId: 'fixture.0.config', path: ['native', 'target'] },
    });
});

void test('tracks explicitly discovered manually created States outside the built-in namespaces', () => {
    const targetId = 'javascript.0.created-manually';
    const index = new TargetReferenceIndex();
    index.addCustomTargets([targetId]);
    index.add(candidate(targetId, { sourceId: 'scenes', instanceId: 'scenes.0', kind: 'scene-member' }));
    index.add(candidate('javascript.0.not-a-custom-target'));

    const [item] = index.rows([state(targetId)]);
    assert.equal(item.family, 'custom-data');
    assert.equal(item.status, 'used');
    assert.equal(item.references[0].sourceId, 'scenes');
    assert.equal(isTargetUsageId(targetId), true);
});

void test('tracks custom data points beyond the former 5,000-target cap', () => {
    const targetIds = Array.from({ length: 5_001 }, (_, index) => `javascript.0.custom-${index}`);
    const targetId = 'javascript.0.custom-5000';
    const index = new TargetReferenceIndex();
    index.addCustomTargets(targetIds);
    index.add(candidate(targetId));

    const [item] = index.rows([state(targetId)]);
    assert.equal(index.limitHit, false);
    assert.equal(item?.status, 'used');
});

void test('marks unmatched targets unknown when the reference index is limited', () => {
    const index = new TargetReferenceIndex();
    index.add(candidate(`alias.0.${'x'.repeat(2048)}`));

    const [item] = index.rows([state('alias.0.unmatched')]);
    assert.equal(index.limitHit, true);
    assert.equal(item?.status, 'unknown');
});

void test('deduplicates the same object field found by multiple scanners', () => {
    const index = new TargetReferenceIndex();
    const enumReference = {
        objectId: 'enum.rooms.living',
        path: ['common', 'members', 0],
    } as const;
    index.add(candidate('alias.0.room', { sourceId: 'iot', location: enumReference }));
    index.add(candidate('alias.0.room', { sourceId: 'object-configuration', location: enumReference }));

    const [item] = index.rows([state('alias.0.room')]);
    assert.equal(item.referenceCount, 1);
    assert.equal(item.references.length, 1);

    const page = new TargetUsageReferencePage('alias.0.room', 0, 10);
    page.add(candidate('alias.0.room', { sourceId: 'iot', location: enumReference }));
    page.add(candidate('alias.0.room', { sourceId: 'object-configuration', location: enumReference }));
    assert.equal(page.referenceCount, 1);
});

void test('deduplicates repeated Yahka read/write candidates at the same target location', () => {
    const targetId = 'alias.0.room';
    const location = {
        objectId: 'system.adapter.yahka.0',
        path: ['native', 'bridge', 'devices', 67, 'services', 0, 'characteristics', 1, 'inOutParameters'],
        label: 'Büro 3D Drucker Licht / Lightbulb / On / ioBroker.State',
    } as const;
    const yahkaCandidate = (
        usage: Candidate['usage'],
        path: readonly (string | number)[] = location.path,
        id = targetId,
        objectId: string = location.objectId,
    ): Candidate =>
        candidate(id, {
            sourceId: 'yahka',
            instanceId: 'yahka.0',
            kind: 'yahka-binding',
            usage,
            location: { ...location, objectId, path },
        });
    const read = yahkaCandidate('read');
    const write = yahkaCandidate('write');
    const otherLocation = yahkaCandidate('read', [
        'native',
        'bridge',
        'devices',
        67,
        'services',
        0,
        'characteristics',
        2,
        'inOutParameters',
    ]);
    const otherObject = yahkaCandidate('read', location.path, targetId, 'system.adapter.yahka.1');
    const index = new TargetReferenceIndex();
    index.add(read);
    index.add(write);
    index.add(otherLocation);
    index.add(otherObject);
    index.add(yahkaCandidate('read', location.path, '0_userdata.0.other'));

    const items = new Map(
        index.rows([state(targetId), state('0_userdata.0.other')]).map(item => [item.targetId, item]),
    );
    assert.equal(items.get(targetId)?.referenceCount, 3);
    assert.deepEqual(
        items.get(targetId)?.references.map(reference => [reference.location.objectId, reference.location.path]),
        [
            [location.objectId, location.path],
            [location.objectId, otherLocation.location.path],
        ],
    );
    assert.equal(items.get('0_userdata.0.other')?.referenceCount, 1);

    const page = new TargetUsageReferencePage(targetId, 0, 10);
    page.add(read);
    page.add(write);
    page.add(otherLocation);
    page.add(otherObject);
    assert.equal(page.referenceCount, 3);
    assert.deepEqual(
        page.references.map(reference => [reference.location.objectId, reference.location.path]),
        [
            [location.objectId, location.path],
            [location.objectId, otherLocation.location.path],
            ['system.adapter.yahka.1', location.path],
        ],
    );
});

void test('does not match namespace-prefix collisions or longer IDs as exact uses', () => {
    const index = new TargetReferenceIndex();
    index.add(candidate('alias.0.room.extra'));
    index.add(candidate('alias.00.room'));
    index.add(candidate('0_userdata.00.preference'));

    assert.equal(targetFamily('alias.00.room'), undefined);
    assert.equal(targetFamily('0_userdata.00.preference'), undefined);
    const [item] = index.rows([state('alias.0.room')]);
    assert.equal(item.status, 'not-referenced');
});

void test('lists unmatched objects without a found reference when the object inventory is incomplete', () => {
    const index = new TargetReferenceIndex();
    index.add(candidate('alias.0.used'));

    const items = index.rows([state('alias.0.used'), state('alias.0.other')]);
    assert.deepEqual(
        items.map(item => [item.targetId, item.status]),
        [
            ['alias.0.other', 'not-referenced'],
            ['alias.0.used', 'used'],
        ],
    );
});

void test('targetless dynamic candidates keep coverage uncertain without hiding unmatched IDs', () => {
    const index = new TargetReferenceIndex();
    index.add(candidate('', { kind: 'dynamic', uncertain: true }));
    index.add(candidate('alias.0.', { kind: 'dynamic' }));

    assert.equal(index.hasUncertainReferences, true);
    assert.deepEqual(
        index.rows([state('alias.0.room'), state('0_userdata.0.preference')]).map(item => item.status),
        ['not-referenced', 'not-referenced'],
    );
});

void test('does not count uncertain candidates and marks their target unknown', () => {
    const index = new TargetReferenceIndex();
    index.add(candidate('0_userdata.0.maybe', { uncertain: true }));

    assert.equal(index.hasUncertainReferences, true);
    const items = index.rows([state('0_userdata.0.maybe'), state('0_userdata.0.other')]);
    assert.equal(items[0].targetId, '0_userdata.0.maybe');
    assert.equal(items[0].status, 'unknown');
    assert.equal(items[1].status, 'not-referenced');
    assert.deepEqual(items[0].references, []);
});

void test('collects only the selected target and returns a bounded reference page with the full known count', () => {
    const page = new TargetUsageReferencePage('alias.0.selected', 1, 2);
    page.add(candidate('alias.0.other', { location: { objectId: 'other' } }));
    page.add(candidate('alias.0.selected', { location: { objectId: 'first' } }));
    page.add(candidate('alias.0.selected', { location: { objectId: 'second' } }));
    page.add(candidate('alias.0.selected', { location: { objectId: 'third' } }));
    page.add(candidate('alias.0.selected', { location: { objectId: 'fourth' } }));

    assert.equal(page.referenceCount, 4);
    assert.deepEqual(
        page.references.map(reference => reference.location.objectId),
        ['second', 'third'],
    );
    assert.equal(isTargetUsageId('alias.0.selected'), true);
    assert.equal(isTargetUsageId('0_userdata.0.preference'), true);
    assert.equal(isTargetUsageId('alias.1.selected'), true);
    assert.equal(isTargetUsageId('javascript.0.custom'), true);
    assert.equal(isTargetUsageId('javascript.0.Manual point/temperature'), true);
    assert.equal(isTargetUsageId('javascript.0.control\n'), false);
    assert.equal(isTargetUsageId('alias.0.'), false);
    assert.equal(isTargetUsageId('alias.0.pattern*'), false);
    assert.equal(isTargetUsageId(`alias.0.${'x'.repeat(2048)}`), false);
});

void test('does not count uncertain target matches in detail pages', () => {
    const page = new TargetUsageReferencePage('0_userdata.0.maybe', 0, 10);
    page.add(candidate('0_userdata.0.maybe', { uncertain: true }));

    assert.equal(page.referenceCount, 0);
    assert.deepEqual(page.references, []);
    assert.equal(page.hasUncertainReference, true);
});
