const assert = require('node:assert/strict');
const { join } = require('node:path');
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

tests.integration(join(__dirname, '..'), {
    controllerVersion: '7.2.5',
    loglevel: 'warn',
    defineAdditionalTests({ suite }) {
        suite('Scan with real controller states and objects', getHarness => {
            it('acknowledges the button, reports an absent alias target, and restores the completed scan on restart', async function () {
                this.timeout(40000);
                const harness = getHarness();
                const target = '0_userdata.0.refcheckIntegration';
                const alias = 'alias.0.refcheckIntegration';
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
                    async () => (await harness.states.getStateAsync('refcheck.0.status'))?.val === 'idle',
                    'Adapter did not become idle',
                );
                await harness.states.setStateAsync('refcheck.0.scan', { val: true, ack: true });
                await delay(100);
                assert.equal((await harness.states.getStateAsync('refcheck.0.lastScan')).val, 0);
                await harness.states.setStateAsync('refcheck.0.scan', { val: true, ack: false });
                const first = await eventually(
                    async () => (await harness.states.getStateAsync('refcheck.0.lastScan'))?.val,
                    'Scan did not complete',
                );
                assert.equal((await harness.states.getStateAsync('refcheck.0.findings')).val, 1);
                const command = await harness.states.getStateAsync('refcheck.0.scan');
                assert.equal(command.val, false);
                assert.equal(command.ack, true);
                await harness.stopAdapter();
                await harness.states.setStateAsync('refcheck.0.lastScan', { val: 0, ack: true });
                await harness.startAdapterAndWait();
                await eventually(
                    async () => (await harness.states.getStateAsync('refcheck.0.lastScan'))?.val === first,
                    'Prior report was not restored',
                );
                await harness.objects.setObjectAsync(target, {
                    _id: target,
                    type: 'state',
                    common: { name: 'Scan fixture state', type: 'boolean', role: 'state', read: true, write: false },
                    native: {},
                });
                await harness.states.setStateAsync('refcheck.0.scan', { val: true, ack: false });
                await eventually(
                    async () => (await harness.states.getStateAsync('refcheck.0.lastScan'))?.val > first,
                    'Second scan did not complete',
                );
                assert.equal((await harness.states.getStateAsync('refcheck.0.findings')).val, 0);
            });
        });
    },
});
