import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dashboardMessageAllowed as checkDashboardMessage } from '../src/dashboard-auth.js';
import type { DashboardAuthAccess } from '../src/dashboard-auth';

const adminId = 'system.adapter.admin.0';
function dashboardMessageAllowed(
    message: Pick<ioBroker.Message, 'from' | 'user'>,
    authAccess: DashboardAuthAccess,
): Promise<boolean> {
    return checkDashboardMessage(message, authAccess);
}

function adminInstance(auth: unknown, id = adminId, enabled = true): ioBroker.Object {
    return {
        _id: id,
        type: 'instance',
        common: { name: 'admin', enabled },
        native: { auth },
    } as unknown as ioBroker.Object;
}

function userAccount(id: string, enabled = true): ioBroker.Object {
    return {
        _id: id,
        type: 'user',
        common: { enabled },
        native: {},
    } as unknown as ioBroker.Object;
}

function access(
    options: {
        admin?: ioBroker.Object | null;
        alive?: ioBroker.State | null;
        users?: ioBroker.Object[];
        administrators?: string[];
    } = {},
): DashboardAuthAccess {
    const instance = options.admin === undefined ? adminInstance(false) : options.admin;
    const objects = new Map<string, ioBroker.Object>();
    if (instance) {
        objects.set(adminId, instance);
    }
    for (const account of options.users ?? []) {
        objects.set(account._id, account);
    }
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
        async isAdministrator(user) {
            return options.administrators?.includes(user) ?? false;
        },
    };
}

void test('allows an active Admin instance without a user when Admin authentication is disabled', async () => {
    assert.equal(await dashboardMessageAllowed({ from: adminId }, access()), true);
});

void test('requires the exact enabled, active Admin instance', async () => {
    assert.equal(
        await dashboardMessageAllowed(
            { from: adminId },
            access({ alive: { val: false, ack: true } as ioBroker.State }),
        ),
        false,
    );
    assert.equal(await dashboardMessageAllowed({ from: adminId }, access({ admin: adminInstance(undefined) })), false);
    assert.equal(
        await dashboardMessageAllowed({ from: adminId }, access({ admin: adminInstance(false, adminId, false) })),
        false,
    );
    assert.equal(
        await dashboardMessageAllowed(
            { from: adminId },
            access({ admin: adminInstance(false, 'system.adapter.other.0') }),
        ),
        false,
    );
    assert.equal(await dashboardMessageAllowed({ from: 'system.adapter.admin.01' }, access()), false);
});

void test('keeps user and administrator authorization when Admin authentication is enabled', async () => {
    const admin = adminInstance(true);
    const administrator = 'system.user.alice';
    const ordinaryUser = 'system.user.bob';
    const users = [userAccount(administrator), userAccount(ordinaryUser)];
    const enabledAccess = access({ admin, users, administrators: [administrator] });

    assert.equal(await dashboardMessageAllowed({ from: adminId }, enabledAccess), false);
    assert.equal(await dashboardMessageAllowed({ from: adminId, user: administrator }, enabledAccess), true);
    assert.equal(await dashboardMessageAllowed({ from: adminId, user: ordinaryUser }, enabledAccess), false);
    assert.equal(
        await dashboardMessageAllowed(
            { from: adminId, user: ordinaryUser },
            access({ admin, users: [userAccount(ordinaryUser, false)], administrators: [ordinaryUser] }),
        ),
        false,
    );
});
