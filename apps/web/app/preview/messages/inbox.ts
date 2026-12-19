import { beijingDateKey, fromBeijingPicker } from '@artzoo/domain';
import { monthlyGiftTitle, noticeTimestamp } from '../preview-format';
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
  browser.history.replaceState(null, '', url);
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

export const sunset = '终于等到了海雾村的晚霞！';
export const comment = '这片晚霞好美！下次拍照也叫上我呀。';

const person = (name: string, number: number) => ({
  name,
  avatar: '/artzoo/preview/members/avatar-' + number + '.webp'
});
const mint = person('薄荷拿铁', 5);
const coast = { ...mint, picture: '/artzoo/preview/profile/sunset.webp' };
const hunt = {
  type: '我的招募',
  text: '报名了你发起的活动',
  summary: '周末寻宝',
  icon: 'calendar',
  picture: '/artzoo/preview/activities/treasure-maps.webp',
  target: 'treasure-maps'
} as const;
// Independent sample correspondents leave both demo profiles free to greet each other.
export function samples(
  guest: boolean,
  moves: Greeting[],
  answer: Greeting | undefined,
  reply: (item: Greeting) => void,
  now = Date.now()
): Notice[] {
  const today = (id: string, minutes: number) => ({
    id,
    time: !minutes ? '刚刚' : minutes < 60 ? minutes + ' 分钟前' : minutes / 60 + ' 小时前',
    day: 0,
    fresh: true,
    // Live messages from the last minute take precedence over the sample marked “刚刚”.
    createdAt: now - (minutes ? minutes * 60_000 : 59_999)
  });
  const previousDate = beijingDateKey(now - 86400000);
  const yesterday = (id: string, time: string) => ({
    id,
    time,
    day: 1,
    createdAt: fromBeijingPicker(previousDate + 'T' + time).getTime()
  });
  const earlier = (id: string, days: number) => ({
    id,
    time: days + ' 天前',
    day: 2,
    createdAt: now - days * 86400000
  });
  const sender = { ...today('wave', 0), ...person('星屿', 6), type: '打招呼' };
  const wave = { ...sender, sticker: moves[0], text: moves[0]!.text };
  const response = { ...today('response', 120), ...person('棉花糖', 10), type: '打招呼' };
  const daily = { ...coast, ...today('comment', 8), type: '评论', text: '评论了你的日常' };
  const liked = { ...coast, ...earlier('like', 2), type: '点赞收藏', text: '赞了你的日常' };
  const event = { ...today('move', 26), type: '我的报名', name: '海钓之夜', text: '集合时间有变' };
  const prize = { ...yesterday('prize', '21:46'), type: '抽奖', name: guest ? '星芒节抽奖' : '周年庆抽奖' };
  const draw = { ...earlier('draw', 3), type: '抽奖', name: monthlyGiftTitle(now), text: '新一期抽奖开始了' };
  const system = { ...earlier('system', 2), type: '系统', name: '系统消息', text: '你的入队申请已通过' };
  return [
    { ...wave, answer: answer && '已回应 · ' + answer.label, respond: answer ? undefined : reply },
    { ...daily, summary: comment, icon: 'reply', target: 'comment' },
    {
      ...event,
      summary: '20:00 → 20:30 · 利姆萨·罗敏萨',
      icon: 'calendar',
      picture: '/artzoo/preview/activities/night-fishing.webp',
      target: 'fishing'
    },
    { ...response, text: '回应了你的招呼', sticker: moves[1] },
    {
      ...prize,
      text: '恭喜你中奖了！',
      summary: '你抽中了' + (guest ? '冬日礼盒' : '限定坐骑') + '，中奖券已收入纪念票册。',
      icon: 'ticket',
      picture: '/artzoo/preview/profile/gift.webp',
      target: 'prize'
    },
    { ...hunt, ...person('山岚', 3), ...yesterday('join', '19:20') },
    { ...system, summary: '欢迎加入 ArtZoo！', icon: 'bell' },
    { ...liked, summary: sunset, icon: 'heart', target: 'like' },
    { ...draw, summary: '记得在副券上签到。', icon: 'ticket', target: 'coins' },
    { ...hunt, ...mint, ...earlier('organize', 4) }
  ];
}
