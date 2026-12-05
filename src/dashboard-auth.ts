const ADMIN_INSTANCE_ID = /^system\.adapter\.admin\.(?:0|[1-9]\d*)$/u;
const ADMIN_USER_ID = 'system.user.admin';
const ADMIN_GROUP_ID = 'system.group.administrator';
const USER_ID_PREFIX = 'system.user.';

export interface DashboardAuthAccess {
    getObject(id: string): Promise<ioBroker.Object | null | undefined>;
    getState(id: string): Promise<ioBroker.State | null | undefined>;
}

export async function dashboardMessageUser(
    message: Pick<ioBroker.Message, 'from' | 'user'>,
    access: DashboardAuthAccess,
): Promise<string | undefined> {
    const { from, user } = message;
    if (typeof from !== 'string' || !ADMIN_INSTANCE_ID.test(from)) {
        return undefined;
    }

    const admin = await access.getObject(from);
    if (!admin || admin._id !== from || admin.type !== 'instance' || admin.common?.enabled !== true) {
        return undefined;
    }

    const alive = await access.getState(`${from}.alive`);
    if (alive?.val !== true || alive.ack !== true) {
        return undefined;
    }

    if (
        typeof user !== 'string' ||
        !user.startsWith(USER_ID_PREFIX) ||
        user.length === USER_ID_PREFIX.length ||
        /[*?]/u.test(user)
    ) {
        return undefined;
    }
    if (user === ADMIN_USER_ID) {
        return user;
    }

    const [userObject, administratorGroup] = await Promise.all([
        access.getObject(user),
        access.getObject(ADMIN_GROUP_ID),
    ]);
    if (!userObject || userObject._id !== user || userObject.type !== 'user') {
        return undefined;
    }
    if (!administratorGroup || administratorGroup._id !== ADMIN_GROUP_ID || administratorGroup.type !== 'group') {
        return undefined;
    }
    const members = (administratorGroup.common as Record<string, unknown> | undefined)?.members;
    return Array.isArray(members) && members.includes(user) ? user : undefined;
}
