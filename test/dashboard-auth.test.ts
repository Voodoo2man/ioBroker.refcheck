import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dashboardMessageUser } from '../src/dashboard-auth.js';
import type { DashboardAuthAccess } from '../src/dashboard-auth';

const adminId = 'system.adapter.admin.0';
const adminUser = 'system.user.admin';
const administratorGroupId = 'system.group.administrator';

function adminInstance(auth: unknown, id = adminId, enabled = true): ioBroker.Object {
    return {
        _id: id,
        type: 'instance',
        common: { name: 'admin', enabled },
        native: { auth },
    } as unknown as ioBroker.Object;
}

function userObject(id: string): ioBroker.Object {
    return { _id: id, type: 'user', common: { name: id, enabled: true }, native: {} } as unknown as ioBroker.Object;
}

function administratorGroup(members: unknown[]): ioBroker.Object {
    return {
        _id: administratorGroupId,
        type: 'group',
        common: { name: 'administrator', members },
        native: {},
    } as unknown as ioBroker.Object;
}

function access(
    options: {
        admin?: ioBroker.Object | null;
        alive?: ioBroker.State | null;
        user?: ioBroker.Object | null;
        group?: ioBroker.Object | null;
    } = {},
): DashboardAuthAccess {
    const instance = options.admin === undefined ? adminInstance(false) : options.admin;
    const objects = new Map<string, ioBroker.Object | null>([
        [adminId, instance],
        ...(options.user ? [[options.user._id, options.user] as [string, ioBroker.Object]] : []),
        ...(options.group ? [[administratorGroupId, options.group] as [string, ioBroker.Object]] : []),
    ]);
    return {
        async getObject(id) {
            return objects.get(id) ?? null;
        },
        async getState(id) {
            return id === `${adminId}.alive`
                ? options.alive === undefined
                    ? ({ val: true, ack: true } as ioBroker.State)
                    : options.alive
                : null;
        },
    };
}

void test('allows the admin identity with or without Admin authentication', async () => {
    for (const auth of [undefined, false, true]) {
        assert.equal(
            await dashboardMessageUser({ from: adminId, user: adminUser }, access({ admin: adminInstance(auth) })),
            adminUser,
        );
    }
});

void test('allows a user who belongs to the administrator group and returns that ACL principal', async () => {
    const user = 'system.user.operator';
    assert.equal(
        await dashboardMessageUser(
            { from: adminId, user },
            access({
                admin: adminInstance(true),
                user: userObject(user),
                group: administratorGroup([user]),
            }),
        ),
        user,
    );
});

void test('denies non-admin, missing, and unknown identities even when Admin authentication is disabled', async () => {
    const ordinaryUser = 'system.user.ordinary';
    const authAccess = access({
        admin: adminInstance(false),
        user: userObject(ordinaryUser),
        group: administratorGroup([]),
    });
    assert.equal(await dashboardMessageUser({ from: adminId, user: ordinaryUser }, authAccess), undefined);
    assert.equal(await dashboardMessageUser({ from: adminId }, authAccess), undefined);
    assert.equal(await dashboardMessageUser({ from: adminId, user: 'system.user.' }, authAccess), undefined);
    assert.equal(await dashboardMessageUser({ from: adminId, user: 'system.user.unknown' }, authAccess), undefined);
});

void test('requires the exact enabled, active Admin instance for every identity', async () => {
    for (const options of [
        { alive: { val: false, ack: true } as ioBroker.State },
        { alive: { val: true, ack: false } as ioBroker.State },
        { admin: adminInstance(false, adminId, false) },
        { admin: adminInstance(false, 'system.adapter.other.0') },
    ]) {
        assert.equal(await dashboardMessageUser({ from: adminId, user: adminUser }, access(options)), undefined);
    }
    assert.equal(await dashboardMessageUser({ from: 'system.adapter.admin.01', user: adminUser }, access()), undefined);
});
