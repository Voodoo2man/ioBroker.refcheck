import assert from 'node:assert/strict';
import test from 'node:test';
import type { HistoryItem } from '../src/storage';
import { compareHistory } from '../src/change-comparison';

function history(
    id: string,
    coverage: HistoryItem['coverage'] = 'complete',
    findingKeys: string[] = [],
    overrides: Partial<HistoryItem> = {},
): HistoryItem {
    return {
        id,
        startedAt: 1,
        finishedAt: 2,
        coverage,
        sources: [{ sourceId: 'javascript', instanceId: 'javascript.0', coverage, checked: 1 }],
        count: findingKeys.length,
        findingSummaries: findingKeys.map(key => ({
            key,
            sourceId: 'javascript',
            instanceId: 'javascript.0',
            targetId: 'device.0.missing',
            outcome: 'missing',
        })),
        ...overrides,
    };
}

void test('classifies changes only when both scans have matching complete source coverage', () => {
    const result = compareHistory(history('old', 'complete', ['a', 'b']), history('new', 'complete', ['b', 'c']));
    assert.deepEqual(result.counts, { new: 1, resolved: 1, unchanged: 1, 'not-verifiable': 0 });
    assert.deepEqual(Object.fromEntries(result.changes.map(change => [change.key, change.status])), {
        a: 'resolved',
        b: 'unchanged',
        c: 'new',
    });
    assert.equal(result.coverageComparable, true);
});

void test('does not resolve disappearing findings when coverage is partial or changed', () => {
    const partial = history('partial', 'partial', ['b', 'c']);
    partial.sources = [{ sourceId: 'javascript', instanceId: 'javascript.0', coverage: 'partial', checked: 1 }];
    const result = compareHistory(history('old', 'complete', ['a', 'b']), partial);
    assert.deepEqual(result.counts, { new: 0, resolved: 0, unchanged: 1, 'not-verifiable': 2 });
    assert.equal(result.coverageComparable, false);
});

void test('marks legacy snapshots without compact finding summaries as not verifiable', () => {
    const old = history('old', 'complete', ['a']);
    const legacy = history('legacy', 'complete', ['b'], { findingSummaries: undefined });
    const result = compareHistory(old, legacy);
    assert.equal(result.historyDataAvailable, false);
    assert.equal(result.counts['not-verifiable'], 1);
    assert.equal(result.counts.resolved, 0);
    assert.equal(result.counts.new, 0);
});

void test('marks comparisons truncated when bounded summaries omit possible changes', () => {
    const result = compareHistory(
        history('old', 'complete', ['a'], { findingSummariesTruncated: true }),
        history('new', 'complete', ['b']),
    );
    assert.equal(result.truncated, true);
    assert.equal(result.counts['not-verifiable'], 2);
});
