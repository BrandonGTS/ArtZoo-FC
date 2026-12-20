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
  target?: 'comment' | 'like' | 'wish' | 'contact' | 'appeal' | 'activity' | 'lottery';
  subjectId?: string;
  replyId?: string;
  processed?: boolean;
  stickerLabel?: string;
  canRespond?: boolean;
  sticker?: Greeting;
  answer?: string;
};

// Only the open dialog may consume the history entry, even when Escape reaches a previous modal.
export function closeNotice(id: string, browser: Pick<Window, 'history' | 'location'> = window) {
  const url = new URL(browser.location.href);
  if (url.searchParams.get('notice') !== id || browser.history.state?.astraAuthors?.length) return;
  if (browser.history.state?.astraNotice === id) return browser.history.back();
  url.searchParams.delete('notice');
  browser.history.replaceState({ astraList: browser.history.state?.astraList }, '', url);
}
