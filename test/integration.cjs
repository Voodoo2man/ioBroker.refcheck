const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { mkdir, rm, writeFile } = require('node:fs/promises');
const { dirname, join } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { tests } = require('@iobroker/testing');
const { it } = require('mocha');

async function eventually(callback, description) {
    const deadline = Date.now() + 12000;
    do {
        const value = await callback();
        if (value) {
            return value;
        }
        await delay(50);
    } while (Date.now() < deadline);
    assert.fail(description);
}

function savedReport(target, alias) {
    const finishedAt = Date.now();
    const sourceId = 'alias';
    const instanceId = 'alias.0';
    const location = { objectId: alias, path: ['common', 'alias', 'id'] };
    const key = createHash('sha256')
        .update(JSON.stringify([sourceId, instanceId, target, ['state'], 'link', 'alias-target', location]))
        .digest('hex');
    return {
        version: 1,
        report: {
            id: 'integration-saved-report',
            startedAt: finishedAt - 1,
            finishedAt,
            coverage: 'complete',
            sources: [
                {
                    sourceId,
                    instanceId,
                    coverage: 'complete',
                    checked: 1,
                    diagnostics: [],
                },
            ],
            findings: [
                {
                    key,
                    sourceId,
                    instanceId,
                    targetId: target,
                    expected: ['state'],
                    usage: 'link',
                    kind: 'alias-target',
                    location,
                    outcome: 'missing',
                },
            ],
        },
        history: [],
        custom: [],
        ignored: [],
    };
}

function savedReportPath(harness) {
    const appName = require('../package.json').name.split('.')[0];
    // @iobroker/testing stores controller data beside its test installation.
    const testDir = dirname(dirname(harness.testControllerDir));
    return join(testDir, `${appName}-data`, 'refcheck.0', 'refcheck-v1.json');
}

tests.integration(join(__dirname, '..'), {
    controllerVersion: '7.2.5',
    loglevel: 'warn',
    defineAdditionalTests({ suite }) {
        suite('Scan with real controller states and objects', getHarness => {
            it('acknowledges the button without lastScan units and reports an absent alias target', async function () {
                this.timeout(40000);
                const harness = getHarness();
                const target = '0_userdata.0.refcheckIntegration';
                const alias = 'alias.0.refcheckIntegration';
                await harness.objects.delObjectAsync(alias);
                await harness.objects.delObjectAsync(target);
                await harness.objects.setObjectAsync(alias, {
                    _id: alias,
                    type: 'state',
                    common: {
                        name: 'Scan fixture alias',
                        type: 'boolean',
                        role: 'state',
                        read: true,
                        write: false,
                        alias: { id: target },
                    },
                    native: {},
                });
                await harness.states.setStateAsync('refcheck.0.lastScan', { val: -1, ack: true });
                await harness.startAdapterAndWait();
                const lastScanObject = await harness.objects.getObjectAsync('refcheck.0.lastScan');
                assert.ok(lastScanObject);
                assert.equal(lastScanObject.common.unit, undefined);
                await eventually(
                    async () => (await harness.states.getStateAsync('refcheck.0.lastScan'))?.val !== -1,
                    'Adapter did not publish its saved scan state',
                );
                const previousScan = (await harness.states.getStateAsync('refcheck.0.lastScan'))?.val ?? 0;
                await harness.states.setStateAsync('refcheck.0.scan', { val: true, ack: true });
                await delay(100);
                assert.equal((await harness.states.getStateAsync('refcheck.0.lastScan')).val, previousScan);
                await harness.states.setStateAsync('refcheck.0.scan', { val: true, ack: false });
                await eventually(
                    async () => (await harness.states.getStateAsync('refcheck.0.lastScan'))?.val > previousScan,
                    'Scan did not complete',
                );
                await eventually(
                    async () => (await harness.states.getStateAsync('refcheck.0.findings'))?.val === 1,
                    'Missing alias target was not reported',
                );
                const command = await harness.states.getStateAsync('refcheck.0.scan');
                assert.equal(command.val, false);
                assert.equal(command.ack, true);
            });
        });
        suite('Saved scan report restoration', getHarness => {
            it('restores a seeded alias finding and clears it after repair', async function () {
                this.timeout(40000);
                const harness = getHarness();
                const target = '0_userdata.0.refcheckIntegration';
                const alias = 'alias.0.refcheckIntegration';
                const report = savedReport(target, alias);
                const reportPath = savedReportPath(harness);

                try {
                    await mkdir(dirname(reportPath), { recursive: true });
                    await writeFile(reportPath, JSON.stringify(report), { mode: 0o600 });
                    await harness.objects.delObjectAsync(alias);
                    await harness.objects.delObjectAsync(target);
                    await harness.objects.setObjectAsync(alias, {
                        _id: alias,
                        type: 'state',
                        common: {
                            name: 'Scan fixture alias',
                            type: 'boolean',
                            role: 'state',
                            read: true,
                            write: false,
                            alias: { id: target },
                        },
                        native: {},
                    });

                    await harness.startAdapterAndWait();
                    await eventually(
                        async () =>
                            (await harness.states.getStateAsync('refcheck.0.lastScan'))?.val ===
                            report.report.finishedAt,
                        'Seeded report timestamp was not restored',
                    );
                    await eventually(
                        async () => (await harness.states.getStateAsync('refcheck.0.findings'))?.val === 1,
                        'Seeded missing-alias finding was not restored',
                    );

                    await harness.objects.setObjectAsync(target, {
                        _id: target,
                        type: 'state',
                        common: {
                            name: 'Scan fixture state',
                            type: 'boolean',
                            role: 'state',
                            read: true,
                            write: false,
                        },
                        native: {},
                    });
                    await harness.states.setStateAsync('refcheck.0.lastScan', { val: -1, ack: true });
                    await harness.states.setStateAsync('refcheck.0.scan', { val: true, ack: false });
                    await eventually(async () => {
                        const value = (await harness.states.getStateAsync('refcheck.0.lastScan'))?.val;
                        return typeof value === 'number' && value > 0;
                    }, 'Second scan did not complete');
                    await eventually(
                        async () => (await harness.states.getStateAsync('refcheck.0.findings'))?.val === 0,
                        'Resolved alias finding was not cleared',
                    );
                    const command = await harness.states.getStateAsync('refcheck.0.scan');
                    assert.equal(command.val, false);
                    assert.equal(command.ack, true);
                } finally {
                    try {
                        await harness.stopAdapter();
                    } finally {
                        await rm(reportPath, { force: true });
                    }
                }
            });
        });
    },
});
