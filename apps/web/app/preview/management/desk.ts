import { fromBeijingPicker } from '@artzoo/domain';

export const day = 86400000;
type Publication = { id: string; author: string; createdAt: number };
export type Announcement = Publication & { text: string };
export type BulletinBoard = { items: Announcement[]; current: string | null; changed: boolean };
export type InviteDraft = {
  membership: '其他亲友' | '正式成员';
  mode: '单次使用' | '多次使用';
  expires: string;
};
export type Invite = Publication &
  Omit<InviteDraft, 'expires'> & {
    version: number;
    expiresAt: number;
    uses: number;
    usedAt?: number;
    revokedAt?: number;
    status?: '可使用' | '已过期' | '已撤回' | '已使用';
  };

export function announcementError(text: string) {
  if (!text.trim()) return '请填写公告内容。';
  if (Array.from(text.trim()).length > 2000) return '公告内容最多 2000 字。';
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(text))
    return '请移除特殊控制字符。';
}

export function invitationStatus(item: Invite, now: number) {
  if (item.revokedAt != null || item.status === '已撤回') return '已撤回';
  if (item.usedAt != null || item.status === '已使用' || (item.mode === '单次使用' && item.uses > 0))
    return '已使用';
  return item.status !== '已过期' && now < item.expiresAt ? '可使用' : '已过期';
}

export function invitationUsage(item: Pick<Invite, 'mode' | 'uses'>) {
  return `${item.mode} · 已用 ${item.uses} 次`;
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
export function invitationUrl(item: Invitation, origin: string, now = Date.now()) {
  if (invitationStatus(item, now) !== '可使用' || !/^[A-Za-z0-9_-]{43}$/.test(item.token)) return;
  return new URL('/invite/' + item.token, origin).href;
}

export function revokeError(reason: string) {
  if (Array.from(reason.trim()).length > 1000) return '撤回原因最多 1000 字。';
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(reason))
    return '请移除特殊控制字符。';
}

export type InviteResult =
  | { status: '可使用'; membership: InviteDraft['membership'] }
  | { status: '已使用' | '已过期' | '已撤回' | '无效' };
