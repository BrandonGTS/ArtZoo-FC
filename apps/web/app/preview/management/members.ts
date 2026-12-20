import type { AdminRole } from '@artzoo/domain';
import type { DirectoryMember } from '../members/directory';

export type MemberSettings = { membership: string; role: AdminRole; disabled: boolean };
export type MemberChanges = Record<string, MemberSettings>;
export type ManagedMember = Pick<DirectoryMember, 'id' | 'name' | 'avatar' | 'location'> & MemberSettings;
export const duties = { NONE: '无', ADMIN: '管理员', SUPER_ADMIN: '超级管理员' };

export function canAdjust(self: string, target: ManagedMember) {
  return target.id !== self && target.role !== 'SUPER_ADMIN';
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
