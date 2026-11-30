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

    const items = index.rows(
        [state('alias.0.room'), state('0_userdata.0.preference'), state('alias.0.room.child'), state('alias.0.other')],
        true,
    );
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

void test('does not match namespace-prefix collisions or longer IDs as exact uses', () => {
    const index = new TargetReferenceIndex();
    index.add(candidate('alias.0.room.extra'));
    index.add(candidate('alias.00.room'));
    index.add(candidate('0_userdata.00.preference'));

    assert.equal(targetFamily('alias.00.room'), undefined);
    assert.equal(targetFamily('0_userdata.00.preference'), undefined);
    const [item] = index.rows([state('alias.0.room')], true);
    assert.equal(item.status, 'not-referenced');
});

void test('keeps unmatched objects unknown when source coverage is incomplete', () => {
    const index = new TargetReferenceIndex();
    index.add(candidate('alias.0.used'));

    const items = index.rows([state('alias.0.used'), state('alias.0.other')], false);
    assert.deepEqual(
        items.map(item => [item.targetId, item.status]),
        [
            ['alias.0.other', 'unknown'],
            ['alias.0.used', 'used'],
        ],
    );
});

void test('targetless dynamic candidates make all unmatched data points unknown', () => {
    const index = new TargetReferenceIndex();
    index.add(candidate('', { kind: 'dynamic', uncertain: true }));
    index.add(candidate('alias.0.', { kind: 'dynamic' }));

    assert.equal(index.hasUncertainReferences, true);
    assert.deepEqual(
        index.rows([state('alias.0.room'), state('0_userdata.0.preference')], true).map(item => item.status),
        ['unknown', 'unknown'],
    );
});

void test('does not count uncertain candidates and marks their target unknown', () => {
    const index = new TargetReferenceIndex();
    index.add(candidate('0_userdata.0.maybe', { uncertain: true }));

    assert.equal(index.hasUncertainReferences, true);
    const [item] = index.rows([state('0_userdata.0.maybe'), state('0_userdata.0.other')], false);
    assert.equal(item.targetId, '0_userdata.0.maybe');
    assert.equal(item.status, 'unknown');
    assert.deepEqual(item.references, []);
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
    assert.equal(isTargetUsageId('alias.1.selected'), false);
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
