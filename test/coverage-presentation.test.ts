import assert from 'node:assert/strict';
import test from 'node:test';
import { formatCoverageDiagnostic } from '../src-admin/coverage-presentation';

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
