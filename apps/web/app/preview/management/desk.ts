import { fromBeijingPicker } from '@artzoo/domain';

export const day = 86400000;
type Publication = { id: string; author: string; createdAt: number };
export type Announcement = Publication & { text: string };
export type BulletinBoard = { items: Announcement[]; current: string | null; changed: boolean };
export type InviteDraft = { membership: string; mode: string; expires: string };
export type Invite = Publication &
  Omit<InviteDraft, 'expires'> & { expiresAt: number; uses: number; usedAt?: number };

export function announcementError(text: string) {
  if (!text.trim()) return '请填写公告内容。';
  if (Array.from(text.trim()).length > 2000) return '公告内容最多 2000 字。';
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(text))
    return '请移除特殊控制字符。';
}

export function invitationStatus(item: Invite, now: number) {
  return item.usedAt ? '已使用' : now >= item.expiresAt ? '已过期' : '可使用';
}

export function inviteExpiry(value: string, now: number) {
  try {
    const at = fromBeijingPicker(value).getTime();
    return at > now ? at : undefined;
  } catch {
    return undefined;
  }
}

export type Invitation = Invite & { token: string };
export const invitationUrl = (item: Invitation, origin: string) =>
  new URL('/invite/' + encodeURIComponent(item.token), origin).href;

export type Applicant = { name: string; location: string[]; phoneKey: string };
export type JoinedMember = Omit<Applicant, 'phoneKey'> & { id: string; membership: string };
export type InviteResult =
  | { status: '可使用'; membership: string }
  | { status: '已注册'; member: JoinedMember }
  | { status: '已使用' | '已过期' | '无效' | '手机号重复' | '昵称重复' };
