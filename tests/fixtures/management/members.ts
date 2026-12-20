import type { AdminRole } from '@artzoo/domain';
import type { DirectoryMember } from '../../../apps/web/app/preview/members/directory';

export type MemberSettings = { membership: string; role: AdminRole; disabled: boolean };
export type MemberChanges = Record<string, MemberSettings>;
export type ManagedMember = Pick<DirectoryMember, 'id' | 'name' | 'avatar' | 'location'> & MemberSettings;
export const duties = { NONE: '无', ADMIN: '管理员', SUPER_ADMIN: '超级管理员' };

// Keep the example applicants and the signed-in account together on the first page.
const firstPage = ['guest', 'traveler-4', 'traveler-5', 'traveler-6', 'friend', 'owner'];
const rank = (id: string) => (firstPage.includes(id) ? firstPage.indexOf(id) : firstPage.length);

export function memberRoster(
  people: DirectoryMember[],
  superAdmin: boolean,
  viewer: string,
  changes: MemberChanges
): ManagedMember[] {
  if (!superAdmin || changes[viewer]?.disabled) return [];
  return [...people]
    .sort((a, b) => rank(a.id) - rank(b.id))
    .map(({ id, name, avatar, location, membership }) => ({
      id,
      name,
      avatar,
      location,
      membership: changes[id]?.membership ?? membership,
      role: id === viewer ? 'SUPER_ADMIN' : (changes[id]?.role ?? (id === 'traveler-4' ? 'ADMIN' : 'NONE')),
      disabled: !!changes[id]?.disabled
    }));
}

export function canAdjust(self: string, target: ManagedMember) {
  return target.id !== self && target.role !== 'SUPER_ADMIN';
}

export function updateMember(
  current: MemberChanges,
  actor: ManagedMember,
  target: ManagedMember,
  next: MemberSettings
) {
  if (
    actor.disabled ||
    current[actor.id]?.disabled ||
    actor.role !== 'SUPER_ADMIN' ||
    !canAdjust(actor.id, target) ||
    typeof next.disabled !== 'boolean' ||
    !['NONE', 'ADMIN'].includes(next.role) ||
    !['正式成员', '其他亲友'].includes(next.membership)
  )
    return current;
  const { membership, role, disabled } = next;
  return { ...current, [target.id]: { membership, role, disabled } };
}

export function searchMembers(members: ManagedMember[], query: string) {
  const words = query.normalize('NFKC').trim().toLowerCase().split(/\s+/);
  return members.filter((m) => {
    const fields = [m.name, ...m.location, m.membership, duties[m.role], m.disabled ? '已停用' : '正常'];
    return words.every((word) =>
      fields.some((value) => value.normalize('NFKC').toLowerCase().includes(word))
    );
  });
}
