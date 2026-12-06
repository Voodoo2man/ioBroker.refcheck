import assert from 'node:assert/strict';
import test from 'node:test';
import { REFERENCE_SOURCE_IDS } from '../src-admin/reference-search-filters';
import type { Candidate } from '../src/model';
import { builtInSources } from '../src/sources';
import { ReferenceSearchIndex, buildReferenceGraph, isReferenceId } from '../src/reference-search';

function candidate(overrides: Partial<Candidate> = {}): Candidate {
    return {
        sourceId: 'javascript',
        instanceId: 'javascript.0',
        targetId: 'device.0.temperature',
        expected: ['state'],
        usage: 'read',
        kind: 'state-id',
        location: { objectId: 'script.js.home', line: 12, column: 8 },
        ...overrides,
    };
}

void test('global search offers every built-in adapter and both object-reference filters', () => {
    assert.deepEqual(
        [...REFERENCE_SOURCE_IDS].sort(),
        [...builtInSources.map(source => source.id), 'object-configuration', 'enum-reference'].sort(),
    );
});

void test('validates exact object IDs without accepting wildcard or control characters', () => {
    assert.equal(isReferenceId('device.0.temperature'), true);
    assert.equal(isReferenceId('device.0.temperature.value'), true);
    assert.equal(isReferenceId('device.0.*'), false);
    assert.equal(isReferenceId('device..temperature'), false);
    assert.equal(isReferenceId('device.0.\ntemperature'), false);
    assert.equal(isReferenceId('device.0'), true);
});

void test('deduplicates exact locations, keeps uncertain text evidence separate, filters and pages stably', () => {
    const index = new ReferenceSearchIndex('device.0.temperature', 0, 1);
    index.add(candidate());
    index.add(candidate());
    index.add(
        candidate({
            kind: 'javascript-text-literal',
            uncertain: true,
            location: { objectId: 'script.js.home', line: 13, column: 4 },
        }),
    );
    index.add(candidate({ targetId: 'device.0.other', location: { objectId: 'script.js.home', line: 14 } }));

    const first = index.page(0, 1);
    const second = index.page(1, 1);
    assert.equal(first.total, 2);
    assert.equal(first.references.length, 1);
    assert.equal(first.references[0].confidence, 'confirmed');
    assert.equal(first.nextPage, 1);
    assert.equal(second.references[0].confidence, 'uncertain');
    assert.equal(second.nextPage, undefined);

    const filtered = new ReferenceSearchIndex('device.0.temperature', 0, 10, 'javascript', 'write');
    filtered.add(candidate());
    assert.equal(filtered.page().total, 0);
});

void test('filters across the complete index and sorts before pagination', () => {
    const index = new ReferenceSearchIndex('device.0.temperature', 0, 1);
    index.add(candidate({ sourceId: 'zzz', location: { objectId: 'script.z', line: 2 } }));
    index.add(candidate({ sourceId: 'aaa', location: { objectId: 'script.a', line: 30 } }));

    const matchingLaterPage = index.page(0, 1, 'script.z', 'location');
    assert.equal(matchingLaterPage.total, 1);
    assert.equal(matchingLaterPage.references[0].sourceId, 'zzz');
    assert.equal(matchingLaterPage.nextPage, undefined);

    const sorted = index.page(0, 1, '', 'location');
    assert.equal(sorted.references[0].sourceId, 'aaa');
    assert.equal(sorted.nextPage, 1);
});

void test('keeps graph details for every visible hit and reports graph node truncation', () => {
    const grouped = new ReferenceSearchIndex('device.0.temperature', 0, 50);
    for (let line = 1; line <= 6; line++) {
        grouped.add(candidate({ location: { objectId: 'script.js.home', line, column: 8 } }));
    }
    const groupedGraph = buildReferenceGraph(
        'device.0.temperature',
        grouped.page().references,
        'complete',
        false,
        undefined,
        'scan',
        1,
    );
    assert.equal(groupedGraph.edges[0].referenceCount, 6);
    assert.equal(groupedGraph.edges[0].references.length, 6);

    const manySources = new ReferenceSearchIndex('device.0.temperature', 0, 50);
    for (let line = 1; line <= 40; line++) {
        manySources.add(candidate({ location: { objectId: `script.js.${line}`, line } }));
    }
    const graph = buildReferenceGraph(
        'device.0.temperature',
        manySources.page().references,
        'complete',
        false,
        undefined,
        'scan',
        1,
    );
    assert.equal(graph.nodes.length, 33);
    assert.equal(graph.truncated, true);
});

void test('caps the per-target index and graph nodes and edges', () => {
    const index = new ReferenceSearchIndex('device.0.temperature', 0, 100);
    for (let line = 1; line <= 20_001; line++) {
        index.add(candidate({ location: { objectId: `adapter.${line}.config`, line } }));
    }

    const page = index.page(0, 100);
    assert.equal(page.total, 20_000);
    assert.equal(page.truncated, true);
    const graph = buildReferenceGraph(
        'device.0.temperature',
        page.references,
        'partial',
        page.truncated,
        page.nextPage,
        'scan-limit',
        43,
    );
    assert.ok(graph.nodes.length <= 33);
    assert.ok(graph.edges.length <= 64);
    assert.equal(graph.nextPage, 100);
});

void test('builds a bounded directed graph with stable target and edge identities', () => {
    const index = new ReferenceSearchIndex('device.0.temperature', 0, 10);
    index.add(candidate());
    index.add(
        candidate({
            kind: 'javascript-text-literal',
            uncertain: true,
            location: { objectId: 'script.js.home', line: 20, column: 4 },
        }),
    );
    const page = index.page();
    const graph = buildReferenceGraph(
        'device.0.temperature',
        page.references,
        'partial',
        false,
        undefined,
        'scan-1',
        42,
    );
    assert.equal(graph.scanId, 'scan-1');
    assert.equal(graph.createdAt, 42);
    assert.equal(graph.coverage, 'partial');
    assert.equal(graph.nodes.filter(node => node.target).length, 1);
    assert.equal(graph.edges.length, 2);
    assert.ok(graph.edges.every(edge => edge.source !== edge.target));
    assert.ok(graph.edges.some(edge => edge.confidence === 'uncertain'));
});
