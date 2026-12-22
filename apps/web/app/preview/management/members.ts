import type { AdminRole } from '@artzoo/domain';
import type { MemberImpact } from './member-lifecycle';
import type { DirectoryMember } from '../members/directory';
import type { PreviewAccess } from '../profile/preview-access';

export type MemberSettings = {
  membership: '正式成员' | '其他亲友';
  role: AdminRole;
  disabled: boolean;
};
export type ManagedMember = Pick<DirectoryMember, 'id' | 'name' | 'avatar' | 'location'> &
  MemberSettings & { version: number };
export type MemberAudit = {
  id: string;
  actor: Pick<DirectoryMember, 'id' | 'name' | 'location'>;
  action: 'MEMBER_CHANGED' | 'MEMBER_DISABLED' | 'MEMBER_RESTORED';
  reason: string;
  createdAt: number;
  before: MemberSettings & { version: number; impact?: MemberImpact };
  after: MemberSettings & { version: number };
};

export const duties = { NONE: '无', ADMIN: '管理员', SUPER_ADMIN: '超级管理员' };

export function canChangeStatus(
  access: Pick<PreviewAccess, 'superAdmin' | 'accountId'>,
  target: ManagedMember
) {
  return (
    access.superAdmin &&
    target.id !== access.accountId &&
    typeof target.disabled === 'boolean' &&
    Number.isSafeInteger(target.version) &&
    target.version >= 0 &&
    (target.role === 'NONE' || target.role === 'ADMIN')
  );
}

export function canAdjust(access: Pick<PreviewAccess, 'superAdmin' | 'accountId'>, target: ManagedMember) {
  return canChangeStatus(access, target) && !target.disabled;
}

export function memberReasonError(reason: string) {
  if (!reason.trim()) return '请填写调整原因。';
  if (Array.from(reason.trim()).length > 1000) return '调整原因最多 1000 字。';
  if (
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(reason) ||
    /[\u0080-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]|\/invite\//iu.test(reason.trim())
  )
    return '请移除特殊控制字符或邀请链接。';
}

export function memberChanges(before: MemberSettings, after: MemberSettings) {
  return [
    ['参与身份', before.membership, after.membership],
    ['管理职责', duties[before.role], duties[after.role]],
    ['账号状态', before.disabled ? '已停用' : '正常', after.disabled ? '已停用' : '正常']
  ].filter(([, old, next]) => old !== next);
}

// Explicit fields keep display data and unavailable account operations out of the request.
export function memberUpdate(
  access: Pick<PreviewAccess, 'superAdmin' | 'accountId'>,
  member: ManagedMember,
  next: MemberSettings,
  reason: string
) {
  if (!canAdjust(access, member) || next.disabled !== false || memberReasonError(reason)) return;
  const { membership, role } = next;
  if (role !== 'NONE' && role !== 'ADMIN') return;
  if (membership !== '正式成员' && membership !== '其他亲友') return;
  if (member.role === 'ADMIN' && membership !== member.membership) return;
  if (role === 'ADMIN' && (membership !== '正式成员' || member.membership !== '正式成员')) return;
  if (member.membership === membership && member.role === role) return;
  return { id: member.id, version: member.version, role, membership, disabled: false, reason: reason.trim() };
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
