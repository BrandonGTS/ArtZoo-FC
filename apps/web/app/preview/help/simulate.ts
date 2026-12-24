import { fromBeijingPicker, beijingDateKey, beijingMonthKey } from '@artzoo/domain';
import { draftSchedule, type PreviewActivityDraft } from '../activities/preview-activity-draft';
import type { Invitation } from '../management/desk';
import { AccountApiError } from '../../../components/account/api';
import type { PreviewActivity } from '../activities/activities-preview-data';
import type { SessionUser } from '../profile/preview-identity';
import type { GroupRecord } from '../account/qq-client';

// One module instance per practice document. No persistent store, no API fallback.
const uid = () => crypto.randomUUID();
const now = Date.now();
const iso = (hours = 0) => new Date(now + 3600000 * hours).toISOString();
const photo = (name: string) => '/artzoo/preview/profile/' + name + '.webp';
const views = [
  photo('bay'),
  photo('flowers'),
  photo('friends'),
  photo('album'),
  '/artzoo/preview/activities/stargazing.webp',
  '/artzoo/preview/activities/guild-courtyard.webp'
];
const people = ['星屿', '小满', '白露', '千帆', '青禾', '十六夜'].map((name, i) => ({
  id: uid(),
  name,
  avatar: i % 2 ? '/artzoo/preview/members/avatar-2.webp' : photo('avatar'),
  cover: views[i]!,
  bio: '一起去艾欧泽亚看星星。',
  membership: i === 5 ? '其他亲友' : '正式成员',
  location: ['陆行鸟', '红玉海'],
  jobs: ['白魔法师', '骑士'],
  version: 1
}));
const me: SessionUser = { ...people[0]!, role: 'NONE', phoneTail: '0000' };
const friend = people[1]!;
const byline = { version: 1, author: friend.name, authorId: friend.id, avatar: friend.avatar, mine: false };
const own = { ...byline, author: '我', authorId: me.id, avatar: me.avatar, mine: true };
const post = {
  ...byline,
  id: uid(),
  body: '今晚在部队房集合，一起拍张合照吧！',
  createdAt: iso(-1),
  photos: [{ id: uid(), url: views[2]!, name: '部队合照' }],
  liked: false,
  likes: 3,
  replyCount: 1,
  truncated: false
};
const posts = [
  post,
  {
    ...post,
    id: uid(),
    body: '海边的晚霞，送给今天也辛苦了的你。',
    photos: [{ id: uid(), url: views[0]!, name: '晚霞' }],
    replyCount: 0
  }
];
const replies = [
  {
    ...post,
    id: uid(),
    body: '我来带烟花！',
    author: '白露',
    authorId: people[2]!.id,
    depth: 1,
    replyCount: 0,
    photos: post.photos.slice(0, 0),
    postId: post.id
  }
];
const wishes = ['周末一起挖宝', '征集部队合照', '海钓之夜', '寻找装修搭档', '一起刷坐骑', '云海看日出'].map(
  (title, i) => ({
    ...byline,
    id: uid(),
    title,
    time: '周六 20:00',
    category: '其他',
    body: '集合后一起出发，欢迎新朋友加入！有空的话请点感兴趣，或者在下面留言。',
    count: i + 1,
    interested: false,
    size: 'm',
    surface: ['rag', 'fold', 'foxed', 'vellum'][i % 4],
    coverUrl: i % 2 ? views[i] : undefined
  })
);
const notes = [
  {
    ...byline,
    id: uid(),
    text: '还有位置吗？',
    createdAt: iso(-2),
    depth: 1,
    replyCount: 0,
    images: [] as string[],
    wishId: wishes[0]!.id
  }
];
const activities: PreviewActivity[] = ['星空合影', '海钓之夜', '周末挖宝'].map((title, i) => ({
  id: uid(),
  title,
  location: '部队房门口',
  artwork: views[4 + (i % 2)],
  creatorId: i === 2 ? me.id : friend.id,
  scene: 'GAME',
  mode: 'SINGLE',
  capacity: 8,
  registeredCount: 2,
  startsAt: iso(24 + i * 24),
  registrationClosesAt: iso(22 + i * 24),
  registrationLeadMinutes: 120,
  durationMinutes: 90,
  agenda: [{ minutesAfterStart: 0, description: '集合，确认分组' }],
  requirements: '请提前十分钟到场，准备好喜欢的幻化。',
  rosterVersion: 1,
  scheduleVersion: 1,
  freeWithdrawal: true,
  registrationSeats: Array.from({ length: 8 }, (_, j) => ({
    id: uid(),
    requirement: { kind: 'ANY' },
    occupied: j < 2,
    member: j < 2 ? { name: people[j + 1]!.name } : undefined
  }))
}));
const booked = activities[1]!;
booked.registration = { id: uid(), version: 1, scene: 'GAME', seatNumber: 3 };
booked.wasRegistered = true;
if (booked.scene === 'GAME')
  Object.assign(booked.registrationSeats?.[2] ?? {}, { occupied: true, member: { name: me.name } });
booked.registeredCount = 3;
const albums = ['星海纪念册', '旅途风光', '部队日常', '同城聚会'].map((name, i) => ({
  id: uid(),
  name,
  category: ['活动', '摄影', '日常', '线下'][i],
  date: '8月16日',
  creator: friend.name,
  creatorId: friend.id,
  description: '把每一次相聚都珍藏起来。',
  version: 1,
  visibility: 'PUBLIC',
  uploadMode: 'community',
  uploadsClosed: false,
  count: 3,
  coverUrl: views[i],
  coverPhotoId: uid(),
  color: 'var(--photo)',
  canEdit: false,
  canDelete: false,
  canModerate: false,
  canUpload: true,
  canSetCover: false,
  canFeature: false,
  hasContributors: true,
  uploadPermission: '所有成员'
}));
const photos = albums.flatMap((a, i) =>
  Array.from({ length: 3 }, (_, j) => ({
    id: j ? uid() : a.coverPhotoId,
    albumId: a.id,
    albumName: a.name,
    name: a.name + ' · ' + (j + 1),
    url: views[i + j]!,
    thumbnail: views[i + j]!,
    uploader: friend.name,
    canDelete: false,
    canModerate: false,
    position: j + 1
  }))
);
const notices = ['评论', '点赞收藏', '我的报名', '打招呼'].map((type, i) => ({
  id: uid(),
  type,
  name: people[i + 1]!.name,
  text: ['也带上我吧！', '赞了你的分享', '海钓之夜即将开始', '向你挥了挥手'][i],
  time: '刚刚',
  day: 0,
  createdAt: now - i * 60000,
  fresh: true,
  avatar: friend.avatar,
  icon: i === 2 ? 'calendar' : 'reply',
  target: ['comment', 'like', 'activity'][i],
  subjectId: i === 3 ? uid() : i === 2 ? booked.id : post.id,
  canRespond: i === 3,
  stickerLabel: i === 3 ? '挥手' : undefined
}));
const groups: GroupRecord = {
  mode: 'mock',
  now,
  groups: [{ id: uid(), name: '星海交流小组', version: 1, enabled: true }]
};
const letter = { id: uid(), createdAt: now, version: 1, message: '想参加周末合影，如何加入公会？' };
const record = {
  id: uid(),
  activity: { ...activities[0], startsAt: iso(-48) },
  kind: 'WITHDRAW',
  version: 1,
  revoked: false,
  createdAt: iso(-36),
  points: 1,
  deadline: iso(120),
  reason: '临时退出',
  description: '报名截止后退出',
  canAppeal: true,
  status: '发起申诉'
};
const award = { id: uid(), name: '星空纪念礼盒', quantity: 1, imageUrl: photo('gift') };
const draw = {
  id: uid(),
  revision: 1,
  serverNow: iso(),
  title: '夏夜星光礼',
  kind: 'ORDINARY',
  mode: 'MANUAL',
  audience: 'MEMBER_FRIEND',
  month: null,
  minDays: null,
  prizes: [award],
  drawAt: iso(48),
  createdAt: iso(-24),
  creator: { id: friend.id, displayName: friend.name },
  state: 'OPEN',
  result: null
};
const draws = [
  draw,
  {
    ...draw,
    id: uid(),
    title: '星光签到礼',
    kind: 'MONTHLY',
    mode: 'AUTO',
    month: beijingMonthKey(now) as string | null,
    minDays: 1 as number | null
  }
];
const joined = new Set<string>();
let signed = false;
const page = <T>(items: T[]) => ({
  items,
  total: items.length,
  page: 1,
  totalPages: items.length ? 1 : 0,
  now,
  pageSize: 12,
  missing: false,
  earlier: 0,
  later: 0,
  next: null
});
function refuse(): never {
  throw new AccountApiError({ code: 'VALIDATION_ERROR', message: '此操作不在本次练习中，未提交任何数据。' });
}
type Input = {
  draft: PreviewActivityDraft;
  createAlbum: boolean;
  approved: boolean;
  outcome: string;
  sticker: string;
  version: number;
  entryVersion: number;
  membership: '正式成员' | '其他亲友';
  expires: string;
  mode: '单次使用' | '多次使用';
  to: string;
  id: string;
  postId: string;
  replyId: string;
  wishId: string;
  activityId: string;
  seatId: string;
  job: string;
  body: string;
  images: string[];
  text: string;
  title: string;
  category: string;
  time: string;
  liked: boolean;
  interested: boolean;
  groupId: string;
  status: string;
  photos: { url: string; name: string }[];
  albumId: string;
  reason: string;
};
export function simulate(role: string, path: string, input?: unknown): unknown {
  const url = new URL(path, 'https://practice.invalid');
  const route = url.pathname.replace(/^\/api\/astra\//, '');
  const q = url.searchParams;
  const b = (input ?? {}) as Input;
  const id = q.get('id') ?? b.id;
  const term = q.get('q') ?? '';
  const matches = (s: string) => s.includes(term);
  const find = <T extends { id: string }>(rows: T[], key = id) => rows.find((x) => x.id === key) ?? refuse();
  const member = role !== 'FRIEND' && role !== 'GUEST';
  me.role = role === 'ADMIN' || role === 'SUPER_ADMIN' ? role : 'NONE';
  me.membership = member ? '正式成员' : '其他亲友';
  if (route.startsWith('management/') && !['ADMIN', 'SUPER_ADMIN'].includes(role)) refuse();
  if (/^management\/(members|invitations|groups)/.test(route) && role !== 'SUPER_ADMIN') refuse();
  if (input && role === 'GUEST' && route !== 'contacts') refuse();
  if (!member && ['activities/create', 'wishes/publish', 'lotteries/create'].includes(route)) refuse();
  switch (route) {
    case 'session':
      return { user: role === 'GUEST' ? null : me };
    case 'members':
      return people;
    case 'members/page': {
      const rows = people.filter(
        (p) =>
          matches(p.name) &&
          (!q.get('membership') || ['全部成员', p.membership].includes(q.get('membership')!))
      );
      return { ...page(rows), current: 1, people: rows };
    }
    case 'members/mentions':
      return people;
    case 'members/candidates': {
      const candidates = people.filter((p) => matches(p.name) || p.location.some(matches));
      return q.has('picker') ? page(candidates) : candidates;
    }
    case 'members/profile':
      return find(people, id ?? q.get('memberId') ?? me.id);
    case 'greetings':
      return { day: today, sent: greeting.get(q.get('to') ?? '') ?? null };
    case 'profile':
    case 'profile/cover':
      Object.assign(me, input, { version: me.version + 1 });
      return { user: me, version: me.version };
    case 'announcement':
      return { current: activeNotice, version: board.version };
    case 'daily':
      return page(posts.filter((x) => matches(x.body)));
    case 'daily/detail':
      return find(posts);
    case 'daily/replies':
      return page(replies.filter((x) => x.postId === (q.get('postId') ?? id)));
    case 'daily/like': {
      const row = b.replyId ? find(replies, b.replyId) : find(posts, b.postId);
      if (row.liked !== b.liked) row.likes += b.liked ? 1 : -1;
      row.liked = b.liked;
      return row;
    }
    case 'daily/publish': {
      const row = {
        ...post,
        ...own,
        id: uid(),
        body: b.body,
        createdAt: iso(),
        photos: (b.images ?? []).map((url) => ({ id: uid(), name: '随拍', url })),
        likes: 0,
        liked: false,
        replyCount: 0
      };
      if (b.postId) {
        find(posts, b.postId).replyCount++;
        replies.push({ ...row, depth: 1, postId: b.postId });
      } else posts.unshift(row);
      return { id: row.id, postId: b.postId ?? row.id };
    }
    case 'wishes':
    case 'wishes/cards':
      return { ...page(wishes.filter((x) => matches(x.title))), ids: wishes.map((w) => w.id) };
    case 'wishes/detail':
      return find(wishes);
    case 'wishes/interested': {
      const w = find(wishes, q.get('wishId') ?? id);
      return page([...people.slice(1, 1 + w.count - Number(w.interested)), ...(w.interested ? [me] : [])]);
    }
    case 'wishes/replies':
      return page(notes.filter((n) => n.wishId === (q.get('wishId') ?? id)));
    case 'wishes/reply': {
      const row = {
        ...own,
        id: uid(),
        text: b.body,
        createdAt: iso(),
        images: b.images ?? [],
        replyCount: 0,
        depth: 1,
        wishId: b.wishId ?? id
      };
      notes.push(row);
      return row;
    }
    case 'wishes/interest': {
      const w = find(wishes, b.wishId ?? id);
      if (w.interested !== b.interested) w.count += b.interested ? 1 : -1;
      w.interested = b.interested;
      return w;
    }
    case 'wishes/publish':
    case 'wishes/edit': {
      const w = { ...wishes[0]!, ...own, ...b, id: id ?? uid(), count: 0, interested: false };
      if (id) Object.assign(find(wishes), w);
      else wishes.unshift(w);
      return w;
    }
    case 'albums/featured':
      return {
        version: 1,
        items: albums.map((a) => ({
          albumId: a.id,
          photoId: a.coverPhotoId,
          key: a.id + ':' + a.coverPhotoId,
          name: a.name,
          caption: a.description,
          count: a.count,
          artwork: a.coverUrl,
          thumbnail: a.coverUrl
        }))
      };
    case 'albums':
      return page(
        albums.filter(
          (a) => matches(a.name) && (!q.get('category') || ['全部', a.category].includes(q.get('category')!))
        )
      );
    case 'albums/detail':
      return find(albums);
    case 'albums/profile':
      return page(photos.slice(0, 3));
    case 'albums/photos':
      return page(photos.filter((p) => p.albumId === id));
    case 'albums/upload': {
      const a = find(albums, b.albumId ?? id);
      for (const p of b.photos)
        photos.push({
          ...photos[0]!,
          ...p,
          thumbnail: p.url,
          id: uid(),
          albumId: a.id,
          albumName: a.name,
          position: ++a.count
        });
      return { id: a.id, count: b.photos.length, version: ++a.version };
    }
    case 'media/discard':
      return { discarded: true };
    case 'media/usage':
      return { used: 0, limit: 104857600 };
    default:
      return simulateMore(route, b, q, id);
  }
}

const past = {
  ...draw,
  title: '月光纪念礼',
  id: uid(),
  drawAt: iso(-2),
  state: 'DRAWN',
  result: {
    drawnAt: iso(-2),
    processedAt: iso(-2),
    participants: 3,
    winners: [{ gameNickname: me.name, prize: award.name }],
    unassigned: 0
  }
};
let seen: number | undefined;
const today = beijingDateKey(now);
const greeting = new Map<string, string>();
const claim = '打开消息中心，联系小满确认领取时间。这是演示奖品。';
const managed = people.map((p) => ({ ...p, disabled: false, role: 'NONE' }));
const invites: Invitation[] = [];
const versions = new Map<string, number>();
const noticesRead = new Map<string, string[]>();
const board = {
  version: 1,
  current: {
    id: uid(),
    author: friend.name,
    text: '周六晚八点在部队房集合，记得带上喜欢的幻化！',
    createdAt: now
  }
};
const announcements = [board.current];
let activeNotice: typeof board.current | null = board.current;
const review = {
  id: uid(),
  member: friend.id,
  memberName: friend.name,
  version: 1,
  points: 1,
  next: 0,
  canDecide: true,
  appeal: {
    status: 'PENDING',
    reason: '活动临时调整，烦请核对。',
    createdAt: iso(-12),
    decidedAt: null,
    decisionReason: null
  },
  record: structuredClone(record)
};
let sentReview: typeof review | undefined;
let handled = false,
  resolved = false;
const delivery = {
  id: uid(),
  groupId: groups.groups[0]!.id,
  kind: 'ACTIVITY',
  summary: '星空合影 · 报名提醒',
  startedAt: now - 300000,
  fence: 1
};

const month = beijingMonthKey(now);
function simulateMore(route: string, b: Input, q: URLSearchParams, id: string) {
  const activity = () => activities.find((a) => a.id === (b.activityId ?? id)) ?? refuse();
  switch (route) {
    case 'activities':
    case 'activities/upcoming':
      return page(activities);
    case 'activities/mine':
      return page(
        q.get('period') === 'history'
          ? [record.activity]
          : activities.filter((a) =>
              q.get('category') === '我发起的'
                ? a.creatorId === me.id
                : q.get('category') === '我报名的'
                  ? !!a.registration
                  : a.registration || a.creatorId === me.id
            )
      );
    case 'activities/detail':
      return activity();
    case 'activities/templates':
    case 'albums/linkable':
      return { items: [] };
    case 'activities/effect':
      return {
        ...activity(),
        points: 0,
        registrationId: activity().registration?.id,
        version: activity().registration?.version
      };
    case 'activities/withdraw':
    case 'activities/register':
    case 'activities/move': {
      const a = activity();
      if (a.scene !== 'GAME') refuse();
      const seatNumber = (a.registrationSeats?.findIndex((seat) => seat.id === b.seatId) ?? -1) + 1;
      const seat = a.registrationSeats?.[seatNumber - 1];
      if (route !== 'activities/withdraw' && (!seat || seat.occupied)) refuse();
      if ((route === 'activities/register') === !!a.registration) refuse();
      if (a.registration?.scene === 'GAME') {
        const old = a.registrationSeats?.[a.registration.seatNumber - 1];
        if (old) Object.assign(old, { occupied: false, member: undefined });
        a.registeredCount--;
      }
      if (route === 'activities/withdraw') {
        delete a.registration;
        a.withdrawn = true;
      } else {
        if (!seat) refuse();
        Object.assign(seat, { occupied: true, member: { name: me.name, job: b.job } });
        a.registration = {
          scene: 'GAME',
          id: a.registration?.id ?? uid(),
          version: (a.registration?.version ?? 0) + 1,
          seatNumber,
          job: b.job
        };
        a.registeredCount++;
        a.wasRegistered = true;
        a.withdrawn = false;
      }
      a.rosterVersion = (a.rosterVersion ?? 1) + 1;
      return { ...a, points: 0 };
    }
    case 'activities/create': {
      const d = b.draft;
      if (!d.startsAt) refuse();
      const periods = draftSchedule(d, d.startsAt.slice(0, 10)).periods ?? [];
      const starts = periods.length ? periods.map((p) => p.startsAt) : [fromBeijingPicker(d.startsAt)];
      const ids = starts.map(uid),
        seriesId = d.mode === 'SERIES' ? uid() : undefined;
      starts.forEach((start, i) => {
        const base = {
          id: ids[i]!,
          title: d.title,
          location: d.location || d.customDuty || '游戏内集合',
          creatorId: me.id,
          artwork: d.artwork,
          owned: true,
          startsAt: start.toISOString(),
          registeredCount: 0,
          registrationClosesAt: new Date(
            start.getTime() - (d.registrationLeadMinutes ?? 30) * 60000
          ).toISOString(),
          durationMinutes: d.duration ?? 90,
          agenda: d.agenda.map((a) => ({ ...a, minutesAfterStart: a.minutesAfterStart ?? 0 })),
          requirements: d.requirements,
          rosterVersion: 1,
          scheduleVersion: 1
        };
        if (d.kind === 'offline')
          activities.unshift({ ...base, scene: 'OFFLINE', mode: 'SINGLE', capacity: d.capacity });
        else {
          const capacity = d.capacity ?? 8;
          const game = {
            ...base,
            scene: 'GAME' as const,
            capacity,
            registrationSeats: Array.from({ length: capacity }, (_, j) => ({
              id: uid(),
              occupied: false,
              requirement: d.seatRequirements[j] ?? { kind: 'ANY' as const }
            }))
          };
          activities.unshift(
            seriesId
              ? { ...game, mode: 'SERIES', period: { seriesId, number: i + 1, total: ids.length } }
              : { ...game, mode: 'SINGLE' }
          );
        }
      });
      const albumId = b.createAlbum ? uid() : undefined;
      if (albumId)
        albums.unshift({
          ...albums[0]!,
          id: albumId,
          name: d.title,
          count: 0,
          creator: me.name,
          creatorId: me.id,
          coverUrl: d.artwork
        });
      return { id: ids[0], ids, seriesId, scheduleVersion: 1, startsAt: starts[0]!.toISOString(), albumId };
    }
    case 'scores':
      return { points: 1, total: 1, revoked: 0, completed: 0, adjustment: 0, restricted: false };
    case 'scores/records':
      return { items: [record] };
    case 'scores/appeal': {
      const appeal = {
        id: uid(),
        status: 'PENDING',
        createdAt: iso(),
        reason: b.reason,
        decidedAt: null,
        decisionReason: null
      };
      sentReview = { ...review, id: appeal.id, member: me.id, memberName: me.name, canDecide: false, appeal };
      Object.assign(record, { appeal, canAppeal: false, status: '申诉中' });
      return { ...appeal, version: 1, recordId: record.id };
    }
    case 'inbox': {
      const all = notices.filter((n) => n.fresh);
      const category = q.get('category') ?? '全部';
      const type = q.get('type');
      const items = notices.filter(
        (n) =>
          (category === '全部' || category === (n.target === 'activity' ? '活动' : '互动')) &&
          (!type || type.startsWith('全部') || type === n.type) &&
          (!q.get('only') || q.get('only') === '0' || n.fresh)
      );
      const activityCount = all.filter((n) => n.target === 'activity').length;
      return {
        ...page(items),
        total: notices.length,
        rows: items,
        bell: notices,
        unread: all.length,
        scopeUnread: items.filter((n) => n.fresh).length,
        categories: {
          全部: all.length,
          互动: all.length - activityCount,
          活动: activityCount,
          抽奖: 0,
          系统: 0
        },
        watermark: '3'
      };
    }
    case 'inbox/notice':
      return notices.find((n) => n.id === id);
    case 'inbox/mark': {
      const i = notices.findIndex((n) => n.id === id);
      if (i < 0) refuse();
      if (b.status === 'deleted') notices.splice(i, 1);
      else notices[i]!.fresh = b.status === 'unread';
      return { id, status: b.status };
    }
    case 'inbox/read-all': {
      const key = uid();
      const list = notices.filter(
        (n) =>
          n.fresh && (b.category === '全部' || b.category === (n.target === 'activity' ? '活动' : '互动'))
      );
      noticesRead.set(
        key,
        list.map((n) => n.id)
      );
      for (const row of list) row.fresh = false;
      return { id: key, changed: list.length };
    }
    case 'inbox/undo': {
      const list = noticesRead.get(id) ?? [];
      for (const n of notices) if (list.includes(n.id)) n.fresh = true;
      return { changed: list.length };
    }
    case 'greetings/respond': {
      const n = notices.find((n) => n.subjectId === id && n.canRespond);
      if (!n) refuse();
      Object.assign(n, { answer: b.sticker, canRespond: false });
      return { id, answer: b.sticker };
    }
    case 'greetings/send':
      greeting.set(b.to, b.sticker);
      return { id: uid(), day: today, sent: b.sticker };
    case 'qq/groups':
      return groups;
    case 'qq/issue':
      groups.pending = { id: uid(), groupId: b.groupId, expiresAt: now + 300000 };
      return { ...groups.pending, now, command: '绑定 ' + 'DEMO'.repeat(10) + 'XXX' };
    case 'qq/cancel':
      delete groups.pending;
      return { id };
    case 'lotteries/display':
    case 'lotteries/collection':
      return { items: [], available: 0, archived: 0, selected: [], version: 1, next: null };
    case 'checkins':
      return {
        now,
        today,
        month: q.get('month') ?? month,
        earliest: month,
        days: signed ? [now] : [],
        joined: Number(signed),
        done: signed
      };
    case 'checkins/sign':
      signed = true;
      joined.add(draws.find((x) => x.kind === 'MONTHLY')!.id);
      return { day: today, at: now };
    case 'lotteries/page':
      return page<unknown>(
        (q.get('category') === 'completed' || q.get('category') === 'pending'
          ? seen && q.get('category') === 'pending' && !q.get('pinned')?.includes(past.id)
            ? []
            : [past]
          : draws
        ).filter((d) => d.title.includes(q.get('q') ?? ''))
      );
    case 'lotteries/detail':
      return id === past.id ? past : draws.find((d) => d.id === id);
    case 'lotteries/mine':
      return {
        pending: seen ? 0 : 1,
        now,
        items: (q.get('ids')?.split(',') ?? []).map((key) => {
          const active = joined.has(key) || key === past.id;
          return {
            id: key,
            entryVersion: versions.get(key) ?? (active ? 1 : 0),
            isCreator: draws.some((x) => x.id === key && x.creator.id === me.id),
            canModerate: false,
            seen: key === past.id ? seen : undefined,
            prizeId: award.id,
            claim,
            mine: {
              gameNickname: me.name,
              membership: me.membership,
              eligible: true,
              reason: null,
              count: null,
              prize: key === past.id && seen ? award.name : null,
              state: active ? 'ACTIVE' : 'NONE',
              source: active ? 'MANUAL' : null,
              joinedAt: active ? iso(-5) : null
            }
          };
        })
      };
    case 'lotteries/join':
    case 'lotteries/leave':
      versions.set(id, b.entryVersion + 1);
      if (route.endsWith('join')) joined.add(id);
      else joined.delete(id);
      return {
        id,
        revision: 1,
        entryVersion: b.entryVersion + 1,
        state: joined.has(id) ? 'ACTIVE' : 'WITHDRAWN'
      };
    case 'lotteries/create': {
      const row = {
        ...draw,
        ...(b.draft as unknown as typeof draw),
        id: uid(),
        creator: { id: me.id, displayName: me.name }
      };
      draws.unshift(row);
      return row;
    }
    case 'lotteries/reveal':
    case 'lotteries/ticket':
      seen = now;
      return { id, reviewable: true, seen, prize: award.name, prizeId: award.id, claim };
    case 'management/tasks':
      return { letters: Number(!handled), appeals: Number(review.canDecide), qq: Number(!resolved) };
    case 'scores/reviews': {
      if (q.get('scope') === 'mine') return { items: sentReview ? [sentReview] : [] };
      return {
        items: (q.get('status') === 'processed') === !review.canDecide ? [review] : [],
        waiting: Number(review.canDecide),
        handled: Number(!review.canDecide),
        page: 1
      };
    }
    case 'scores/review':
      return id === review.id ? review : sentReview;
    case 'scores/decide': {
      if (me.role === 'NONE' || id !== review.id || !review.canDecide) refuse();
      Object.assign(review.appeal, {
        decidedAt: iso(),
        decisionReason: b.reason,
        status: b.approved ? 'APPROVED' : 'REJECTED'
      });
      review.canDecide = false;
      return { id, version: ++review.version };
    }
    case 'management/contacts':
      return {
        items: (q.get('status') === 'processed') === handled ? [letter] : [],
        waiting: Number(!handled),
        handled: Number(handled),
        page: 1
      };
    case 'management/contacts/detail':
      return { ...letter, qq: '10000000' };
    case 'management/contacts/process':
      handled = true;
      Object.assign(letter, { processed: { name: me.name, at: now } });
      return { id, version: ++letter.version };
    case 'management/announcements':
      return { ...board, current: activeNotice, items: announcements, page: 1, total: announcements.length };
    case 'management/announcements/publish':
      activeNotice = { id: uid(), author: me.name, text: b.text, createdAt: now };
      announcements.unshift(activeNotice);
      return { version: ++board.version };
    case 'management/announcements/display':
      activeNotice = announcements.find((a) => a.id === id) ?? null;
      return { version: ++board.version };
    case 'management/groups':
      return {
        ...groups,
        groups: groups.groups.map((g) => ({ ...g, generation: 1, notify: true })),
        templates: [],
        unknown: resolved ? [] : [delivery]
      };
    case 'management/groups/resolve':
      resolved = true;
      return { id, outcome: b.outcome };
    case 'management/invitations':
      return invites;
    case 'management/invitations/create': {
      const invite: Invitation = {
        membership: b.membership,
        mode: b.mode,
        id: uid(),
        version: 1,
        uses: 0,
        author: me.name,
        createdAt: now,
        expiresAt: fromBeijingPicker(b.expires).getTime(),
        token: 'DEMO'.repeat(10) + 'XXX'
      };
      invites.unshift(invite);
      return invite;
    }
    case 'management/invitations/revoke': {
      const invite = invites.find((i) => i.id === id) ?? refuse();
      return Object.assign(invite, { version: invite.version + 1, revokedAt: now });
    }
    case 'management/members/impact': {
      const target = managed.find((m) => m.id === id) ?? refuse();
      return { ...target, sessions: 0, affected: 0, hosted: [], joined: [], fingerprint: target.id };
    }
    case 'management/members/update':
    case 'management/members/status': {
      const target = managed.find((m) => m.id === id && m.id !== me.id) ?? refuse();
      return Object.assign(target, b, { version: target.version + 1 });
    }
    case 'management/members/history':
      return [];
    case 'management/members':
      return managed.map((p) => (p.id === me.id ? { ...p, role: me.role } : p));
    case 'contacts':
      return { id: uid() };
    default:
      refuse();
  }
}
