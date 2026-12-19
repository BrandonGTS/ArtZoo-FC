import { canAdminister, type AdminRole, type Membership } from '@artzoo/domain';
import type { Viewer } from './preview-identity';

// A displayed profile is never the authority for the current viewer.
export function previewAccess(
  viewer: Viewer,
  membership: string,
  role: AdminRole,
  accountId: string = viewer
) {
  const signed = viewer !== 'anonymous';
  const participation: Membership | null = !signed ? null : membership === '正式成员' ? 'MEMBER' : 'FRIEND';
  const member = participation === 'MEMBER';
  const admin = signed && canAdminister(role);
  return {
    viewer,
    accountId: signed ? accountId : 'anonymous',
    signed,
    membership: participation,
    admin,
    superAdmin: signed && role === 'SUPER_ADMIN',
    canHost: member,
    canPublishWish: member,
    canCreateLottery: member || admin,
    canEnterLottery: (audience: 'MEMBER' | 'MEMBER_FRIEND') =>
      member || (signed && audience === 'MEMBER_FRIEND')
  };
}

export type PreviewAccess = ReturnType<typeof previewAccess>;
