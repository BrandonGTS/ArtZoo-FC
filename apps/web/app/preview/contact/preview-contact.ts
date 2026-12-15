import { beijingDateKey } from '@artzoo/domain';
import {
  GUEST_TEXT_ONLY_ERROR,
  guestTextContainsSticker
} from '../../../components/guest-contact/text-policy';
import type { Notice } from '../messages/inbox';
import { formatPreviewDateTime } from '../preview-format';
import type { Member, Viewer } from '../profile/preview-identity';

export type Draft = { qq: string; message: string };
export type ContactErrors = Partial<Record<keyof Draft | 'form', string>>;
export type Contact = Draft & {
  id: string;
  createdAt: number;
  processed?: { name: string; at: number };
};

// Switching the displayed profile must not revive permissions from an earlier login.
export type PreviewLogin = { member: Member; demo: boolean; phone: string };
export const previewAdminPhone = '13900000612';
export function canManageContacts(viewer: Viewer, login?: PreviewLogin) {
  return viewer === 'owner' && login?.member === viewer && login.demo && login.phone === previewAdminPhone;
}

export function validateContact(draft: Draft) {
  const qq = draft.qq.trim();
  const message = draft.message.trim();
  const errors: ContactErrors = {};
  if (!/^[1-9]\d{4,11}$/.test(qq)) errors.qq = '请填写 5 至 12 位数字，首位不能为 0。';
  if (!message) errors.message = '请填写留言内容。';
  else if (message.length > 500) errors.message = '留言不能超过 500 字。';
  else if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(message))
    errors.message = '请移除特殊控制字符后再提交。';
  else if (guestTextContainsSticker(message)) errors.message = GUEST_TEXT_ONLY_ERROR;
  return errors;
}

// Simulate the site's submission limits only for this tab's in-memory messages.
export function contactLimited(entries: Contact[], qq: string, now: number) {
  const recent = entries.filter((entry) => now - entry.createdAt < 60_000);
  return (
    recent.length >= 10 ||
    recent.some((entry) => entry.qq === qq) ||
    entries.filter((entry) => entry.qq === qq && now - entry.createdAt < 86400000).length >= 3
  );
}

export function processContact(entries: Contact[], id: string, name: string, at: number) {
  return entries.map((entry) =>
    entry.id === id && !entry.processed ? { ...entry, processed: { name, at } } : entry
  );
}

export function contactTime(at: number, now: number) {
  const minutes = Math.floor((now - at) / 60000);
  if (minutes < 1) return '刚刚';
  if (minutes < 60) return minutes + ' 分钟前';
  return formatPreviewDateTime(at).label;
}

// Never put the visitor's QQ or text into list items, URLs or read receipts.
export function contactNotice(entry: Contact, now: number): Notice {
  const date = beijingDateKey(entry.createdAt);
  return {
    id: entry.id,
    name: '访客留言',
    text: '',
    type: '系统',
    target: 'contact',
    icon: 'mail',
    processed: !!entry.processed,
    fresh: true,
    createdAt: entry.createdAt,
    day: date === beijingDateKey(now) ? 0 : date === beijingDateKey(now - 86400000) ? 1 : 2,
    time: contactTime(entry.createdAt, now)
  };
}
