import assert from 'node:assert/strict';
import test from 'node:test';
import {
    formatCoverageDiagnostic,
    integrationStatus,
    integrationStatusCounts,
    integrationStatusPillCounts,
} from '../src-admin/coverage-presentation';
import { targetUsageFamilyDiagnostic } from '../src-admin/target-usage-presentation';

void test('integration counts exclude uninstalled sources and classify other incomplete sources as unsuccessful', () => {
    const sources = [
        { coverage: 'complete' as const },
        { coverage: 'complete' as const },
        { coverage: 'partial' as const },
        { coverage: 'error' as const },
        { coverage: 'not-installed' as const },
        { coverage: 'skipped' as const },
    ];

    assert.deepEqual(integrationStatusCounts(sources), { succeeded: 2, failed: 3 });
    assert.deepEqual(integrationStatusCounts([{ coverage: 'not-installed' }]), { succeeded: 0, failed: 0 });
});

void test('intentional scan-scope exclusions are not reported as failed sources', () => {
    const sources = [
        { coverage: 'complete' as const },
        { coverage: 'partial' as const, diagnostics: [{ code: 'scripts-excluded' }] },
        { coverage: 'skipped' as const, diagnostics: [{ code: 'instance-excluded' }] },
        {
            coverage: 'partial' as const,
            diagnostics: [{ code: 'scripts-excluded' }, { code: 'script-parse-error' }],
        },
        { coverage: 'partial' as const, diagnostics: [{ code: 'script-parse-error' }] },
        { coverage: 'skipped' as const, diagnostics: [{ code: 'scan-aborted' }] },
        { coverage: 'not-installed' as const },
    ];

    assert.deepEqual(sources.map(integrationStatus), [
        'succeeded',
        'skipped',
        'skipped',
        'failed',
        'failed',
        'failed',
        'skipped',
    ]);
    assert.deepEqual(integrationStatusCounts(sources), { succeeded: 1, failed: 3 });
});

void test('integration status pill only shows failed counts when there are failures', () => {
    assert.deepEqual(integrationStatusPillCounts({ succeeded: 2, failed: 0 }), { succeeded: 2 });
    assert.deepEqual(integrationStatusPillCounts({ succeeded: 2, failed: 1 }), { succeeded: 2, failed: 1 });
});

void test('coverage diagnostics display the Yahka names and exact setting path', () => {
    const diagnostic = {
        code: 'missing-yahka-function',
        location: {
            label: 'Büro Drucker / Switch / Active',
            path: ['native', 'bridge', 'devices', 0, 'services', 0, 'characteristics', 0, 'inOutFunction'],
            pin: 'private-pin',
            parameters: 'private-parameters',
        },
    };

    assert.equal(
        formatCoverageDiagnostic('yahka.1', diagnostic),
        'yahka.1: missing-yahka-function — Büro Drucker / Switch / Active · native.bridge.devices[0].services[0].characteristics[0].inOutFunction',
    );
    assert.doesNotMatch(formatCoverageDiagnostic('yahka.1', diagnostic), /private-pin|private-parameters/);
});

void test('coverage diagnostics without location context retain the code-only display', () => {
    assert.equal(
        formatCoverageDiagnostic('yahka.1', { code: 'missing-yahka-function' }),
        'yahka.1: missing-yahka-function',
    );
});

void test('target-usage family diagnostics translate candidate-list and object-scan limits', () => {
    assert.equal(targetUsageFamilyDiagnostic('state-list-limit', 'state list limit'), 'state list limit');
    assert.equal(
        targetUsageFamilyDiagnostic('object-scan-incomplete', 'state list limit', 'scan incomplete'),
        'scan incomplete',
    );
});

void test('coverage diagnostics show the affected object and source position', () => {
    assert.equal(
        formatCoverageDiagnostic('javascript.0', {
            code: 'script-parse-error',
            location: {
                objectId: 'script.js.control',
                line: 12,
                column: 8,
                label: 'TypeScript: Expected a semicolon',
            },
        }),
        'javascript.0 · script.js.control: script-parse-error — TypeScript: Expected a semicolon · line 12:8',
    );
});
