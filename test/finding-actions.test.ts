import assert from 'node:assert/strict';
import test from 'node:test';
import type { Finding } from '../src/model';
import {
    aliasBatchSelectable,
    validAliasDeletionPreparation,
    aliasDeletionId,
    enumMemberDetails,
    enumMemberRemovable,
    findingAdminDestination,
    findingDetailAdminDestination,
    findingId,
    findingSecondaryField,
    opensAdminDestinationInNewTab,
    renderPreservingPageScroll,
    resolveAuraFrontendUrl,
    resolveVis2EditorUrl,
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

void test('restores the page position after an alias selection render resets it', () => {
    const page = {
        scrollX: 24,
        scrollY: 780,
        scrollTo(options: { left: number; top: number; behavior: 'instant' }) {
            this.scrollX = options.left;
            this.scrollY = options.top;
        },
    };
    let rendered = false;

    renderPreservingPageScroll(() => {
        rendered = true;
        page.scrollX = 0;
        page.scrollY = 0;
    }, page);

    assert.equal(rendered, true);
    assert.deepEqual({ x: page.scrollX, y: page.scrollY }, { x: 24, y: 780 });
});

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
    assert.equal(aliasBatchSelectable(unconfiguredAlias), true);
    assert.equal(aliasBatchSelectable({ ...directionalAlias, ignored: true }), false);
    assert.equal(aliasBatchSelectable({ ...alias, stale: true }), false);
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

void test('allows safe alias findings with an internal ASCII space to be batch-selected', () => {
    const aliasId = 'alias.0.Sensoren.Bewegungsmelder.Katzenklo Bewegungsmelder.occupancy_timeout';
    const alias = finding({
        sourceId: 'alias',
        instanceId: 'alias.0',
        targetId: 'device.0.missing',
        kind: 'alias-target',
        location: { objectId: aliasId, path: ['common', 'alias', 'id'] },
    });

    assert.equal(aliasDeletionId(alias), aliasId);
    assert.equal(aliasBatchSelectable(alias), true);
    assert.deepEqual(findingAdminDestination(alias), {
        hash: '#tab-objects/edit/alias.0.Sensoren.Bewegungsmelder.Katzenklo%20Bewegungsmelder.occupancy_timeout',
        label: 'openFindingObject',
    });
    assert.equal(
        aliasBatchSelectable({
            ...alias,
            location: { ...alias.location, objectId: 'alias.0.Sensoren.Bewegungsmelder. Katzenklo.occupancy_timeout' },
        }),
        false,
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

void test('Text2Command source settings open the matching per-instance Admin tab', () => {
    assert.deepEqual(
        findingAdminDestination(
            finding({
                sourceId: 'text2command',
                instanceId: 'text2command.3',
                kind: 'command-argument',
                location: { objectId: 'system.adapter.text2command.3', path: ['native', 'rules', 0, 'args', 0] },
            }),
        ),
        { hash: '#tab-text2command-3', label: 'openSourceSettings' },
    );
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

void test('JavaScript, Blockly, and Yahka destinations open in a new Admin tab', () => {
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
    assert.equal(opensAdminDestinationInNewTab(yahkaDestination), true);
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

void test('vis-2 finding details open the editor for their source instance, not adapter settings', () => {
    const vis2Finding = finding({
        sourceId: 'vis-2',
        instanceId: 'vis-2.2',
        kind: 'vis-binding',
        location: { objectId: 'system.adapter.vis-2.2', path: ['native', 'config'] },
    });

    assert.deepEqual(findingDetailAdminDestination(vis2Finding), {
        label: 'openVis2Editor',
        openInNewTab: true,
    });
    assert.equal(findingDetailAdminDestination({ ...vis2Finding, instanceId: 'vis-2.invalid' }), undefined);
});

void test('Aura finding details open the frontend for their source instance', () => {
    const auraFinding = finding({
        sourceId: 'aura',
        instanceId: 'aura.2',
        kind: 'aura-widget-datapoint',
        location: { objectId: 'aura.2.config.dashboard' },
    });

    assert.deepEqual(findingDetailAdminDestination(auraFinding), {
        label: 'openAuraFrontend',
        openInNewTab: true,
    });
    assert.equal(findingDetailAdminDestination({ ...auraFinding, instanceId: 'aura.invalid' }), undefined);
});

void test('Aura frontend links resolve the selected instance local link for own-port and web-extension routes', async () => {
    const getHostAddresses = async (host: string): Promise<string[]> => {
        assert.fail(`Unexpected host lookup for ${host}`);
    };
    const auraInstances = [
        {
            _id: 'system.adapter.aura.0',
            common: {
                enabled: true,
                host: 'aura-host',
                localLinks: { frontend: { link: 'https://other.example.test/' } },
            },
            native: { bind: '10.0.0.10', port: 8100, secure: true, ownPort: true },
        },
        {
            _id: 'system.adapter.aura.2',
            common: {
                enabled: true,
                host: 'aura-host',
                localLinks: { frontend: { link: '%protocol%://%ip%:%port%/' } },
            },
            native: { bind: '10.0.0.22', port: 8122, secure: true, ownPort: true },
        },
    ];

    assert.equal(
        await resolveAuraFrontendUrl('aura.2', auraInstances, [], 'admin-host', 'admin.example.test', getHostAddresses),
        'https://10.0.0.22:8122/',
    );

    const auraUsingWeb = {
        _id: 'system.adapter.aura.3',
        common: {
            enabled: true,
            host: 'aura-host',
            localLinks: { frontend: { link: 'http://%ip%:8083/aura/' } },
        },
        native: { bind: '', port: 8095, secure: true, ownPort: false, webInstance: 'web.1' },
    };
    const webInstances = [
        {
            _id: 'system.adapter.web.0',
            common: { enabled: true, host: 'other-host' },
            native: { bind: '10.0.0.30', port: 8082, secure: true },
        },
        {
            _id: 'system.adapter.web.1',
            common: { enabled: true, host: 'admin-host' },
            native: { bind: '', port: 8083, secure: false },
        },
    ];
    assert.equal(
        await resolveAuraFrontendUrl(
            'aura.3',
            [auraUsingWeb],
            webInstances,
            'admin-host',
            'admin.example.test',
            getHostAddresses,
        ),
        'http://admin.example.test:8083/aura/',
    );
});

void test('Aura web-extension links resolve only a unique address for the selected web host', async () => {
    const auraInstance = {
        _id: 'system.adapter.aura.4',
        common: {
            enabled: true,
            host: 'aura-host',
            localLinks: { frontend: { link: 'http://%ip%:8083/aura/' } },
        },
        native: { ownPort: false, webInstance: 'web.1' },
    };
    const webInstances = [
        {
            _id: 'system.adapter.web.0',
            common: { enabled: true, host: 'other-web-host' },
            native: { bind: '', port: 8082, secure: false },
        },
        {
            _id: 'system.adapter.web.1',
            common: { enabled: true, host: 'web-host' },
            native: { bind: '', port: 8083, secure: false },
        },
    ];
    const lookedUpHosts: string[] = [];
    const getHostAddresses = async (host: string): Promise<string[]> => {
        lookedUpHosts.push(host);
        return ['10.0.0.44'];
    };

    assert.equal(
        await resolveAuraFrontendUrl(
            'aura.4',
            [auraInstance],
            webInstances,
            'admin-host',
            'admin.example.test',
            getHostAddresses,
        ),
        'http://10.0.0.44:8083/aura/',
    );
    assert.deepEqual(lookedUpHosts, ['web-host']);
    assert.equal(
        await resolveAuraFrontendUrl(
            'aura.4',
            [auraInstance],
            webInstances,
            'admin-host',
            'admin.example.test',
            async () => ['10.0.0.44', '10.0.0.45'],
        ),
        undefined,
    );
});

void test('vis-2 editor URLs use the enabled web instance on the finding instance host', () => {
    const url = resolveVis2EditorUrl(
        '%web_protocol%://%ip%:%web_port%/vis-2/edit.html',
        [
            {
                common: { enabled: true, host: 'vis-host' },
                native: { bind: '10.0.0.22', port: '8082', protocol: 'https' },
            },
            {
                common: { enabled: true, host: 'other-host' },
                native: { bind: '10.0.0.33', port: '8083', protocol: 'http' },
            },
        ],
        'vis-host',
        'admin-host',
        'admin.example.test',
    );

    assert.equal(url, 'https://10.0.0.22:8082/vis-2/edit.html');
});

void test('vis-2 editor URLs reject ambiguous web instances and unresolved link placeholders', () => {
    const webInstance = {
        common: { enabled: true, host: 'vis-host' },
        native: { bind: '10.0.0.22', port: 8082, secure: false },
    };
    assert.equal(
        resolveVis2EditorUrl(
            '%web_protocol%://%ip%:%web_port%/vis-2/edit.html',
            [webInstance, webInstance],
            'vis-host',
            'admin-host',
            'admin.example.test',
        ),
        undefined,
    );
    assert.equal(
        resolveVis2EditorUrl(
            '%web_protocol%://%ip%:%web_port%/%unknown%/edit.html',
            [webInstance],
            'vis-host',
            'admin-host',
            'admin.example.test',
        ),
        undefined,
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

void test('rejects incomplete or stale batch preparation responses before displaying them', () => {
    const item = {
        key: 'a',
        aliasId: 'alias.0.a',
        targetId: 'x.0.a',
        inbound: { count: 0, references: [], truncated: false, uncertain: false },
    };
    const data = {
        preparationId: 'token',
        reportId: 'report',
        reportCoverage: 'complete',
        inboundCoverage: 'partial',
        inboundDiagnostics: [],
        count: 1,
        items: [item],
        backup: { ready: true, backupId: 'backup', fileName: 'backup.json', byteLength: 2 },
    };
    assert.equal(validAliasDeletionPreparation(data, 'report', ['a']), true);
    assert.equal(validAliasDeletionPreparation({}, 'report', ['a']), false);
    assert.equal(validAliasDeletionPreparation({ ...data, items: undefined }, 'report', ['a']), false);
    assert.equal(validAliasDeletionPreparation({ ...data, inboundDiagnostics: undefined }, 'report', ['a']), false);
    assert.equal(
        validAliasDeletionPreparation({ ...data, items: [{ ...item, inbound: undefined }] }, 'report', ['a']),
        false,
    );
    assert.equal(validAliasDeletionPreparation(data, 'other', ['a']), false);
    assert.equal(validAliasDeletionPreparation(data, 'report', ['b']), false);
});
