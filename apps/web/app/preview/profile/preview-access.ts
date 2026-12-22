import { isMemberId, canAdminister, type AdminRole, type Membership } from '@artzoo/domain';
import { getStandalonePage, managementPath } from '../preview-pages';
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
  const admin = member && canAdminister(role);
  return {
    viewer,
    accountId: signed ? accountId : 'anonymous',
    signed,
    membership: participation,
    admin,
    superAdmin: member && role === 'SUPER_ADMIN',
    canHost: member,
    canPublishWish: member,
    canCreateLottery: member,
    canEnterLottery: (audience: 'MEMBER' | 'MEMBER_FRIEND') =>
      member || (signed && audience === 'MEMBER_FRIEND')
  };
}

export type PreviewAccess = ReturnType<typeof previewAccess>;

export function previewRestriction(
  path: string,
  access: PreviewAccess,
  interruption?: 'expired' | 'disabled'
) {
  if (!access.signed && interruption) return interruption;
  path = path.replace(/^\/preview\//, '/');
  const eventForm = /^\/activities\/(new|[^/]+\/edit)$/.test(path);
  const drawForm = path === '/lotteries/new';
  const wishForm = /^\/wishes\/(new|[^/]+\/edit)$/.test(path);
  if (!access.signed && (getStandalonePage(path) || wishForm || eventForm || drawForm)) return 'login';
  if (path === managementPath && !access.admin) return 'management';
  const editable = /^\/wishes\/([^/]+)\/edit$/.exec(path);
  if (access.signed && editable?.[1] && isMemberId(editable[1])) return;
  if (drawForm && !access.canCreateLottery) return 'lottery';
  if (eventForm && !access.canHost) return 'activity';
  if (wishForm && !access.canPublishWish) return 'wish';
}
