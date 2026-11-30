import assert from 'node:assert/strict';
import test from 'node:test';
import type { Finding } from '../src/model';
import {
    aliasDeletionId,
    enumMemberDetails,
    enumMemberRemovable,
    findingAdminDestination,
    findingId,
    findingSecondaryField,
    opensAdminDestinationInNewTab,
} from '../src-admin/finding-actions';

function finding(overrides: Partial<Finding> = {}): Finding {
    return {
        key: 'finding',
        sourceId: 'javascript',
        instanceId: 'javascript.0',
        targetId: 'device.state',
        expected: ['state'],
        usage: 'read',
        kind: 'javascript-binding',
        outcome: 'missing',
        location: { objectId: 'script.js.house.lights', line: 12 },
        ...overrides,
    };
}

void test('alias target details show and copy the alias ID while keeping its target secondary', () => {
    const alias = finding({
        sourceId: 'alias',
        instanceId: 'alias.0',
        targetId: 'device.missing',
        kind: 'alias-target',
        location: { objectId: 'alias.0.livingroom.light', path: ['common', 'alias', 'id'] },
    });

    assert.equal(findingId(alias), 'alias.0.livingroom.light');
    assert.deepEqual(findingSecondaryField(alias), { label: 'aliasTarget', value: 'device.missing' });
});

void test('alias deletion is offered only for current alias errors with a safe full object ID', () => {
    const aliasId = 'alias.0.Rolläden.Küche_Rolladen';
    const alias = finding({
        sourceId: 'alias',
        instanceId: 'alias.0',
        targetId: 'missing.state',
        kind: 'alias-target',
        location: { objectId: aliasId, path: ['common', 'alias', 'id'] },
    });
    assert.equal(aliasDeletionId(alias), aliasId);
    assert.deepEqual(findingAdminDestination(alias), {
        hash: '#tab-objects/edit/alias.0.Roll%C3%A4den.K%C3%BCche_Rolladen',
        label: 'openFindingObject',
    });

    const directionalAlias = finding({
        sourceId: 'alias',
        instanceId: 'alias.0',
        targetId: 'missing.state',
        kind: 'alias-target',
        outcome: 'type-conflict',
        location: { objectId: aliasId, path: ['common', 'alias', 'id', 'write'] },
    });
    assert.equal(aliasDeletionId(directionalAlias), aliasId);

    const unconfiguredAlias = finding({
        sourceId: 'alias',
        instanceId: 'alias.0',
        targetId: '',
        kind: 'alias-target-unconfigured',
        outcome: 'invalid',
        location: { objectId: aliasId, path: ['common', 'alias', 'id'] },
    });
    assert.equal(aliasDeletionId(unconfiguredAlias), aliasId);
    assert.equal(aliasDeletionId({ ...alias, targetId: '' }), undefined);
    assert.equal(aliasDeletionId({ ...unconfiguredAlias, targetId: 'stale.state' }), undefined);
    assert.equal(aliasDeletionId({ ...alias, stale: true }), undefined);
    assert.equal(aliasDeletionId({ ...alias, inactive: true }), undefined);
    assert.equal(aliasDeletionId({ ...alias, outcome: 'dynamic' }), undefined);
    assert.equal(aliasDeletionId({ ...alias, sourceId: 'javascript' }), undefined);
    assert.equal(aliasDeletionId({ ...alias, location: { ...alias.location, objectId: 'alias.0.' } }), undefined);
    assert.equal(aliasDeletionId({ ...alias, location: { ...alias.location, objectId: 'alias.0.room.*' } }), undefined);
    assert.equal(
        aliasDeletionId({ ...alias, location: { ...alias.location, path: ['native', 'alias', 'id'] } }),
        undefined,
    );
});

void test('non-alias and unconfigured-alias ID and location behavior is retained', () => {
    const ordinary = finding();
    assert.equal(findingId(ordinary), 'device.state');
    assert.deepEqual(findingSecondaryField(ordinary), { label: 'location' });

    const unconfiguredAlias = finding({
        sourceId: 'alias',
        instanceId: 'alias.0',
        targetId: '',
        kind: 'alias-target-unconfigured',
        location: { objectId: 'alias.0.livingroom.light', path: ['common', 'alias', 'id'] },
    });
    assert.equal(findingId(unconfiguredAlias), 'alias.0.livingroom.light');
    assert.deepEqual(findingSecondaryField(unconfiguredAlias), { label: 'location' });
});

void test('JavaScript findings open the script object while Blockly findings open the matching Scripts tab', () => {
    assert.deepEqual(findingAdminDestination(finding()), {
        hash: '#tab-objects/edit/script.js.house.lights',
        label: 'openScriptObject',
    });
    assert.deepEqual(
        findingAdminDestination(
            finding({ location: { objectId: 'script.js.house.blocks', label: 'generated Blockly code' } }),
        ),
        { hash: '#tab-javascript-0', label: 'openScriptsTab' },
    );
    assert.deepEqual(
        findingAdminDestination(
            finding({
                instanceId: 'javascript.2',
                location: { objectId: 'script.js.house.blocks', label: 'generated Blockly code' },
            }),
        ),
        { hash: '#tab-javascript-2', label: 'openScriptsTab' },
    );
});

void test('JavaScript script and Blockly Scripts-tab destinations open in a new Admin tab', () => {
    const scriptDestination = findingAdminDestination(finding());
    assert.ok(scriptDestination);
    assert.equal(opensAdminDestinationInNewTab(scriptDestination), true);

    const blocklyDestination = findingAdminDestination(
        finding({ location: { objectId: 'script.js.house.blocks', label: 'generated Blockly code' } }),
    );
    assert.ok(blocklyDestination);
    assert.equal(opensAdminDestinationInNewTab(blocklyDestination), true);

    const yahkaDestination = findingAdminDestination(
        finding({
            sourceId: 'yahka',
            instanceId: 'yahka.2',
            kind: 'yahka-binding',
            location: { objectId: 'system.adapter.yahka.2', path: ['native', 'bridge'] },
        }),
    );
    assert.ok(yahkaDestination);
    assert.equal(opensAdminDestinationInNewTab(yahkaDestination), false);
});

void test('Yahka findings open the matching adapter configuration', () => {
    assert.deepEqual(
        findingAdminDestination(
            finding({
                sourceId: 'yahka',
                instanceId: 'yahka.2',
                kind: 'yahka-binding',
                location: { objectId: 'system.adapter.yahka.2', path: ['native', 'bridge'] },
            }),
        ),
        { hash: '#tab-instances/config/system.adapter.yahka.2', label: 'openYahkaSettings' },
    );
});

void test('IoT source settings open in a new Admin tab while other source settings stay in the current tab', () => {
    const iotDestination = findingAdminDestination(
        finding({
            sourceId: 'iot',
            instanceId: 'iot.0',
            kind: 'iot-binding',
            location: { objectId: 'system.adapter.iot.0' },
        }),
    );
    assert.ok(iotDestination);
    assert.equal(iotDestination.openInNewTab, true);
    assert.equal(opensAdminDestinationInNewTab(iotDestination), true);

    const matterDestination = findingAdminDestination(
        finding({
            sourceId: 'matter',
            instanceId: 'matter.0',
            kind: 'matter-binding',
            location: { objectId: 'system.adapter.matter.0' },
        }),
    );
    assert.ok(matterDestination);
    assert.equal(matterDestination.openInNewTab, undefined);
    assert.equal(opensAdminDestinationInNewTab(matterDestination), false);
});

void test('other adapter findings open their source settings or the reported object', () => {
    assert.deepEqual(
        findingAdminDestination(
            finding({
                sourceId: 'matter',
                instanceId: 'matter.0',
                kind: 'matter-binding',
                location: { objectId: 'system.adapter.matter.0' },
            }),
        ),
        { hash: '#tab-instances/config/system.adapter.matter.0', label: 'openSourceSettings' },
    );
    assert.deepEqual(
        findingAdminDestination(
            finding({
                sourceId: 'matter',
                instanceId: 'matter.0',
                kind: 'matter-binding',
                location: { objectId: 'matter.0.devices.lamp' },
            }),
        ),
        { hash: '#tab-objects/edit/matter.0.devices.lamp', label: 'openFindingObject' },
    );
});

void test('IoT enum errors identify and navigate to their exact Unicode enum member', () => {
    const enumFinding = finding({
        sourceId: 'iot',
        instanceId: 'iot.0',
        targetId: 'device.0.missing',
        kind: 'enum-member',
        location: { objectId: 'enum.rooms.küche', path: ['common', 'members', 2] },
    });

    assert.deepEqual(enumMemberDetails(enumFinding), { enumId: 'enum.rooms.küche', index: 2 });
    assert.equal(enumMemberRemovable(enumFinding), true);
    assert.equal(findingId(enumFinding), 'enum.rooms.küche');
    assert.deepEqual(findingSecondaryField(enumFinding), {
        label: 'enumMember',
        value: 'common.members[2] = device.0.missing',
    });
    const destination = findingAdminDestination(enumFinding);
    assert.deepEqual(destination, {
        hash: '#tab-objects/edit/enum.rooms.k%C3%BCche',
        label: 'openFindingObject',
    });
    assert.ok(destination);
    assert.equal(opensAdminDestinationInNewTab(destination), false);
});

void test('enum removal is limited to current missing IoT enum members without broadening other links', () => {
    const enumFinding = finding({
        sourceId: 'iot',
        instanceId: 'iot.0',
        targetId: 'device.0.missing',
        kind: 'enum-member',
        location: { objectId: 'enum.rooms.küche', path: ['common', 'members', 0] },
    });
    assert.equal(enumMemberRemovable({ ...enumFinding, outcome: 'type-conflict' }), false);
    assert.equal(enumMemberRemovable({ ...enumFinding, sourceId: 'matter' }), false);
    assert.equal(
        findingAdminDestination(
            finding({
                sourceId: 'matter',
                instanceId: 'matter.0',
                kind: 'matter-binding',
                location: { objectId: 'enum.rooms.küche' },
            }),
        ),
        undefined,
    );
    assert.equal(
        findingAdminDestination(
            finding({
                sourceId: 'iot',
                instanceId: 'iot.0',
                kind: 'iot-binding',
                location: { objectId: 'enum.rooms.küche' },
            }),
        ),
        undefined,
    );
});

void test('alias findings can jump to their own object rather than the target', () => {
    assert.deepEqual(
        findingAdminDestination(
            finding({
                sourceId: 'alias',
                instanceId: 'alias.0',
                kind: 'alias-target',
                location: { objectId: 'alias.0.livingroom.light' },
            }),
        ),
        { hash: '#tab-objects/edit/alias.0.livingroom.light', label: 'openFindingObject' },
    );
});

void test('navigation omits missing, unsafe, or mismatched destinations', () => {
    assert.equal(findingAdminDestination(finding({ location: { line: 2 } })), undefined);
    assert.equal(findingAdminDestination(finding({ location: { objectId: 'script.js.safe/%23hash' } })), undefined);
    assert.equal(
        findingAdminDestination(
            finding({ sourceId: 'yahka', instanceId: 'yahka.nope', location: { objectId: 'system.adapter.yahka.0' } }),
        ),
        undefined,
    );
});
