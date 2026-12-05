import assert from 'node:assert/strict';
import test from 'node:test';
import {
    adjustReferenceGraphZoom,
    clampReferenceNodeX,
    formatReferenceGraphSummary,
    REFERENCE_GRAPH_NODE_HEIGHT,
    REFERENCE_GRAPH_NODE_WIDTH,
    REFERENCE_GRAPH_TARGET_LEFT,
    REFERENCE_GRAPH_TARGET_RIGHT,
    referenceEdgeRoute,
} from '../src-admin/reference-graph-layout';

void test('adjusts dependency graph zoom in bounded 25% steps', () => {
    assert.equal(adjustReferenceGraphZoom(1, 1), 1.25);
    assert.equal(adjustReferenceGraphZoom(1, -1), 0.75);
    assert.equal(adjustReferenceGraphZoom(1.75, 1), 2);
    assert.equal(adjustReferenceGraphZoom(0.5, -1), 0.5);
});

void test('keeps the original centered route for a single edge', () => {
    const route = referenceEdgeRoute({ x: 34, y: 44, side: 0 }, 0, 1, 180);

    assert.deepEqual(route, {
        d: 'M 274 70 C 329.5 70, 329.5 180, 385 180',
        startX: 274,
        startY: 70,
        endX: 385,
        endY: 180,
    });
});

void test('fans many parallel routes into separate ports on the target node', () => {
    const position = { x: 34, y: 44, side: 0 };
    const routes = Array.from({ length: 64 }, (_, lane) => referenceEdgeRoute(position, lane, 64, 180));
    const sourceY = routes.map(route => route.startY);
    const targetY = routes.map(route => route.endY);

    assert.equal(new Set(sourceY).size, routes.length);
    assert.equal(new Set(targetY).size, routes.length);
    assert.ok(sourceY.every(y => y >= position.y && y <= position.y + REFERENCE_GRAPH_NODE_HEIGHT));
    assert.ok(targetY.every(y => y >= 180 - 38 && y <= 180 + 38));
    assert.ok(routes.every(route => route.startX === position.x + REFERENCE_GRAPH_NODE_WIDTH));
    assert.ok(routes.every(route => route.endX === REFERENCE_GRAPH_TARGET_LEFT));
});

void test('keeps right-side routes and dragged nodes outside the target node', () => {
    const position = { x: 700, y: 88, side: 1 };
    const route = referenceEdgeRoute(position, 1, 3, 180);

    assert.equal(route.startX, position.x);
    assert.equal(route.endX, REFERENCE_GRAPH_TARGET_RIGHT);
    assert.ok(route.startY >= position.y && route.startY <= position.y + REFERENCE_GRAPH_NODE_HEIGHT);
    assert.equal(clampReferenceNodeX(760, 0), REFERENCE_GRAPH_TARGET_LEFT - REFERENCE_GRAPH_NODE_WIDTH - 1);
    assert.equal(clampReferenceNodeX(0, 1), REFERENCE_GRAPH_TARGET_RIGHT + 1);
    assert.equal(clampReferenceNodeX(-20, 0), 0);
    assert.equal(clampReferenceNodeX(900, 1), 760);
});

void test('summarizes usage counts and retains confidence and inactive totals', () => {
    const summary = formatReferenceGraphSummary([
        { usage: 'read', confidence: 'confirmed', inactive: false, referenceCount: 3 },
        { usage: 'write', confidence: 'confirmed', inactive: false, referenceCount: 4 },
        { usage: 'write', confidence: 'uncertain', inactive: true, referenceCount: 1 },
    ]);

    assert.equal(summary.text, 'read ×3 · write ×5');
    assert.deepEqual(summary.usageCounts, { read: 3, write: 5, trigger: 0, link: 0 });
    assert.equal(summary.confirmedCount, 7);
    assert.equal(summary.uncertainCount, 1);
    assert.equal(summary.inactiveCount, 1);
    assert.equal(summary.totalCount, 8);
});
