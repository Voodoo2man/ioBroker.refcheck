import type { HistoryItem, HistoryFinding } from './storage';

export type FindingChangeStatus = 'new' | 'resolved' | 'unchanged' | 'not-verifiable';

export interface FindingChange extends Partial<HistoryFinding> {
    key: string;
    status: FindingChangeStatus;
}

export interface HistoryComparison {
    fromId: string;
    toId: string;
    fromFinishedAt: number;
    toFinishedAt: number;
    coverageComparable: boolean;
    historyDataAvailable: boolean;
    truncated: boolean;
    counts: Record<FindingChangeStatus, number>;
    changes: FindingChange[];
}

function coverageScope(item: HistoryItem): string {
    return JSON.stringify(
        item.sources
            .map(source => [source.sourceId, source.instanceId, source.coverage])
            .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
    );
}

function hasCompleteCoverage(item: HistoryItem): boolean {
    return (
        item.sources.length > 0 &&
        item.sources.every(source => source.coverage === 'complete' || source.coverage === 'not-installed')
    );
}

function summaries(item: HistoryItem): Map<string, HistoryFinding> {
    return new Map((item.findingSummaries ?? []).map(summary => [summary.key, summary]));
}

export function compareHistory(from: HistoryItem, to: HistoryItem): HistoryComparison {
    const fromFindings = summaries(from);
    const toFindings = summaries(to);
    const historyDataAvailable = from.findingSummaries !== undefined && to.findingSummaries !== undefined;
    const truncated = from.findingSummariesTruncated === true || to.findingSummariesTruncated === true;
    const coverageComparable =
        coverageScope(from) === coverageScope(to) && hasCompleteCoverage(from) && hasCompleteCoverage(to);
    const counts: Record<FindingChangeStatus, number> = {
        new: 0,
        resolved: 0,
        unchanged: 0,
        'not-verifiable': 0,
    };
    const keys = [...new Set([...fromFindings.keys(), ...toFindings.keys()])].sort();
    const changes = keys.map(key => {
        const previous = fromFindings.get(key);
        const current = toFindings.get(key);
        let status: FindingChangeStatus;
        if (previous && current) {
            status = 'unchanged';
        } else if (!historyDataAvailable || truncated || !coverageComparable) {
            status = 'not-verifiable';
        } else {
            status = current ? 'new' : 'resolved';
        }
        counts[status]++;
        return {
            key,
            status,
            ...(current ?? previous),
        };
    });
    return {
        fromId: from.id,
        toId: to.id,
        fromFinishedAt: from.finishedAt,
        toFinishedAt: to.finishedAt,
        coverageComparable,
        historyDataAvailable,
        truncated,
        counts,
        changes,
    };
}
