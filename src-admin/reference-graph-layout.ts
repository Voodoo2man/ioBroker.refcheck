export type ReferenceGraphUsage = 'read' | 'write' | 'trigger' | 'link';

export type ReferenceGraphPosition = {
    x: number;
    y: number;
    side: number;
};

export type ReferenceGraphEdgeSummaryInput = {
    usage: ReferenceGraphUsage;
    confidence: 'confirmed' | 'uncertain';
    inactive: boolean;
    referenceCount: number;
};

export type ReferenceGraphSummary = {
    text: string;
    usageCounts: Record<ReferenceGraphUsage, number>;
    confirmedCount: number;
    uncertainCount: number;
    inactiveCount: number;
    totalCount: number;
};

export const REFERENCE_GRAPH_NODE_WIDTH = 240;
export const REFERENCE_GRAPH_NODE_HEIGHT = 52;
export const REFERENCE_GRAPH_WIDTH = 1000;
export const REFERENCE_GRAPH_ZOOM_MIN = 0.5;
export const REFERENCE_GRAPH_ZOOM_MAX = 2;
export const REFERENCE_GRAPH_ZOOM_STEP = 0.25;
export const REFERENCE_GRAPH_TARGET_LEFT = 385;
export const REFERENCE_GRAPH_TARGET_RIGHT = 615;

const USAGE_ORDER: readonly ReferenceGraphUsage[] = ['read', 'write', 'trigger', 'link'];

function laneOffset(index: number, count: number, maxOffset: number): number {
    if (count <= 1) {
        return 0;
    }
    const step = Math.min(8, (maxOffset * 2) / (count - 1));
    return (index - (count - 1) / 2) * step;
}

function rounded(value: number): number {
    return Number(value.toFixed(2));
}

export function adjustReferenceGraphZoom(zoom: number, direction: -1 | 1): number {
    return Math.max(
        REFERENCE_GRAPH_ZOOM_MIN,
        Math.min(REFERENCE_GRAPH_ZOOM_MAX, zoom + direction * REFERENCE_GRAPH_ZOOM_STEP),
    );
}

export function clampReferenceNodeX(x: number, side: number): number {
    if (side === 0) {
        return Math.max(0, Math.min(REFERENCE_GRAPH_TARGET_LEFT - REFERENCE_GRAPH_NODE_WIDTH - 1, x));
    }
    return Math.max(REFERENCE_GRAPH_TARGET_RIGHT + 1, Math.min(REFERENCE_GRAPH_WIDTH - REFERENCE_GRAPH_NODE_WIDTH, x));
}

export function referenceEdgeRoute(
    position: ReferenceGraphPosition,
    laneIndex: number,
    laneCount: number,
    targetCenterY: number,
): { d: string; startX: number; startY: number; endX: number; endY: number } {
    const startX = position.side === 0 ? position.x + REFERENCE_GRAPH_NODE_WIDTH : position.x;
    const endX = position.side === 0 ? REFERENCE_GRAPH_TARGET_LEFT : REFERENCE_GRAPH_TARGET_RIGHT;
    const startY = position.y + REFERENCE_GRAPH_NODE_HEIGHT / 2 + laneOffset(laneIndex, laneCount, 20);
    const endY = targetCenterY + laneOffset(laneIndex, laneCount, 30);
    const controlX = (startX + endX) / 2;
    const route = [startX, startY, controlX, startY, controlX, endY, endX, endY].map(rounded);

    return {
        d: `M ${route[0]} ${route[1]} C ${route[2]} ${route[3]}, ${route[4]} ${route[5]}, ${route[6]} ${route[7]}`,
        startX: route[0],
        startY: route[1],
        endX: route[6],
        endY: route[7],
    };
}

export function formatReferenceGraphSummary(edges: readonly ReferenceGraphEdgeSummaryInput[]): ReferenceGraphSummary {
    const usageCounts: Record<ReferenceGraphUsage, number> = { read: 0, write: 0, trigger: 0, link: 0 };
    let confirmedCount = 0;
    let uncertainCount = 0;
    let inactiveCount = 0;
    let totalCount = 0;

    for (const edge of edges) {
        const count = Math.max(0, edge.referenceCount);
        usageCounts[edge.usage] += count;
        totalCount += count;
        if (edge.confidence === 'confirmed') {
            confirmedCount += count;
        } else {
            uncertainCount += count;
        }
        if (edge.inactive) {
            inactiveCount += count;
        }
    }

    return {
        text: USAGE_ORDER.filter(usage => usageCounts[usage] > 0)
            .map(usage => `${usage} ×${usageCounts[usage]}`)
            .join(' · '),
        usageCounts,
        confirmedCount,
        uncertainCount,
        inactiveCount,
        totalCount,
    };
}
