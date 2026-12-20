import { noticeTimestamp } from '../preview-format';
import type { Greeting } from '../profile/greeting';

export const categories = ['全部', '互动', '活动', '抽奖', '系统'];
export const types: Record<string, string[]> = {
  互动: ['全部互动', '打招呼', '评论', '点赞收藏', '心愿'],
  活动: ['全部活动', '我的招募', '我的报名']
};
export const initialView = { category: '全部', type: '', only: false, page: 1 };
export type Status = 'unread' | 'read' | 'deleted';
export type Notice = {
  id: string;
  type: string;
  name: string;
  text: string;
  time: string;
  day: number;
  createdAt?: number;
  fresh?: boolean;
  avatar?: string;
  icon?: 'reply' | 'calendar' | 'heart' | 'ticket' | 'bell' | 'mail';
  summary?: string;
  picture?: string;
  target?:
    | 'comment'
    | 'like'
    | 'wish'
    | 'fishing'
    | 'treasure-maps'
    | 'prize'
    | 'coins'
    | 'contact'
    | 'appeal'
    | 'activity'
    | 'lottery';
  subjectId?: string;
  replyId?: string;
  processed?: boolean;
  stickerLabel?: string;
  canRespond?: boolean;
  sticker?: Greeting;
  answer?: string;
  respond?(item: Greeting): void;
  markRead?(): void;
};

// Opening the event resolves the current post, activity or ticket by id.
export type Delivery = Pick<Notice, 'name' | 'text' | 'summary' | 'picture' | 'avatar'> & {
  id: string;
  to: string;
  createdAt: number;
  subjectId: string;
} & (
    | { target: 'activity'; type: '我的招募' | '我的报名' }
    | { target: 'lottery'; type: '抽奖' }
    | { target: 'comment'; type: '评论'; replyId?: string }
    | { target: 'like'; type: '点赞收藏'; replyId?: string }
    | { target: 'wish'; type: '心愿'; replyId?: string }
  );

const deliveryIcons = { activity: 'calendar', lottery: 'ticket', comment: 'reply', like: 'heart' } as const;

export function deliveredNotices(entries: Delivery[], accountId: string, now: number): Notice[] {
  if (accountId === 'anonymous') return [];
  return entries.flatMap(({ to, ...item }): Notice[] =>
    to === accountId
      ? [
          {
            ...item,
            ...noticeTimestamp(item.createdAt, now),
            icon: item.target === 'wish' ? (item.replyId ? 'reply' : 'heart') : deliveryIcons[item.target],
            fresh: true
          }
        ]
      : []
  );
}

// Only the open dialog may consume the history entry, even when Escape reaches a previous modal.
export function closeNotice(id: string, browser: Pick<Window, 'history' | 'location'> = window) {
  const url = new URL(browser.location.href);
  if (url.searchParams.get('notice') !== id || browser.history.state?.astraAuthors?.length) return;
  if (browser.history.state?.astraNotice === id) return browser.history.back();
  url.searchParams.delete('notice');
  browser.history.replaceState({ astraList: browser.history.state?.astraList }, '', url);
}

export function setStatus(current: Record<string, Status>, ids: string[], status: Status) {
  const next = { ...current };
  for (const id of ids) if (current[id] !== 'deleted') next[id] = status;
  return next;
}

export function visibleNotices(items: Notice[], status: Record<string, Status>) {
  const visible = items.filter((m) => status[m.id] !== 'deleted');
  // Merge live requests with greetings before truncating the bell or paginating the inbox.
  if (visible.some((item) => item.target === 'contact' || item.target === 'appeal' || item.subjectId)) {
    visible.sort((a, b) => a.day - b.day || (b.createdAt ?? 0) - (a.createdAt ?? 0));
  }
  return visible.map((m) => ({ ...m, fresh: status[m.id] ? status[m.id] === 'unread' : !!m.fresh }));
}

export function belongs(item: Notice, category: string) {
  return category === '全部' || category === item.type || types[category]?.includes(item.type);
}

export function inboxPage(items: Notice[], view: typeof initialView, pinned?: string) {
  const scope = items.filter(
    (item) => belongs(item, view.category) && (!view.type || item.type === view.type)
  );
  const unread = scope.filter((m) => m.fresh);
  const filtered = view.only ? scope.filter((m) => m.fresh || m.id === pinned) : scope;
  const totalPages = Math.ceil(filtered.length / 7);
  const page = Math.max(1, Math.min(view.page, totalPages));
  return { unread, page, totalPages, rows: filtered.slice((page - 1) * 7, page * 7) };
}
