import {
  GUEST_TEXT_ONLY_ERROR,
  guestTextContainsSticker
} from '../../../components/guest-contact/text-policy';
import type { Notice } from '../messages/inbox';
import { noticeTimestamp } from '../preview-format';

export type Draft = { qq: string; message: string };
export type ContactErrors = Partial<Record<keyof Draft | 'form', string>>;
export type Contact = Draft & {
  id: string;
  createdAt: number;
  initiallyRead?: boolean;
  processed?: { name: string; at: number };
};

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

export { formatRelativeTime as contactTime } from '../preview-format';

// Never put the visitor's QQ or text into list items, URLs or read receipts.
export function contactNotice(entry: Contact, now: number): Notice {
  return {
    id: entry.id,
    name: '访客留言',
    text: '',
    type: '系统',
    target: 'contact',
    icon: 'mail',
    processed: !!entry.processed,
    fresh: !entry.initiallyRead,
    ...noticeTimestamp(entry.createdAt, now)
  };
}
