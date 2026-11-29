const ADMIN_INSTANCE_ID = /^system\.adapter\.admin\.(?:0|[1-9]\d*)$/u;
const USER_ID = /^system\.user\.[\w-]+$/u;

export interface DashboardAuthAccess {
    getObject(id: string): Promise<ioBroker.Object | null | undefined>;
    getState(id: string): Promise<ioBroker.State | null | undefined>;
    isAdministrator(user: string): Promise<boolean>;
}

export async function dashboardMessageAllowed(
    message: Pick<ioBroker.Message, 'from' | 'user'>,
    access: DashboardAuthAccess,
): Promise<boolean> {
    const { from, user } = message;
    if (typeof from !== 'string' || !ADMIN_INSTANCE_ID.test(from)) {
        return false;
    }

    const admin = await access.getObject(from);
    const auth = (admin?.native as Record<string, unknown> | undefined)?.auth;
    if (
        !admin ||
        admin._id !== from ||
        admin.type !== 'instance' ||
        admin.common?.enabled !== true ||
        (auth !== true && auth !== false)
    ) {
        return false;
    }

    const alive = await access.getState(`${from}.alive`);
    if (alive?.val !== true || alive.ack !== true) {
        return false;
    }
    if (auth === false) {
        return true;
    }

    if (typeof user !== 'string' || !USER_ID.test(user)) {
        return false;
    }
    const account = await access.getObject(user);
    if (account?._id !== user || account.type !== 'user' || account.common?.enabled !== true) {
        return false;
    }
    return access.isAdministrator(user);
}
