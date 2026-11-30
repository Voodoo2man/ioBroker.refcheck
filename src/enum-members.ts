export class EnumMemberChangedError extends Error {}

export async function removeEnumMemberSafely(
    enumId: string,
    index: number,
    targetId: string,
    getObject: (id: string) => Promise<ioBroker.Object | null>,
    updateMembers: (id: string, members: unknown[]) => Promise<void>,
): Promise<void> {
    if (!Number.isSafeInteger(index) || index < 0) {
        throw new EnumMemberChangedError('Enum member changed since this scan');
    }
    const object = await getObject(enumId);
    const common = object?.common as Record<string, unknown> | undefined;
    const members = common?.members;
    if (
        !object ||
        object._id !== enumId ||
        object.type !== 'enum' ||
        !Array.isArray(members) ||
        members[index] !== targetId
    ) {
        throw new EnumMemberChangedError('Enum member changed since this scan');
    }
    const nextMembers = members.slice();
    nextMembers.splice(index, 1);
    await updateMembers(enumId, nextMembers);
}
