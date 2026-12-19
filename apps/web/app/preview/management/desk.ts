import { fromBeijingPicker } from '@artzoo/domain';

export const day = 86400000;
type Publication = { id: string; author: string; createdAt: number };
export type Announcement = Publication & { text: string };
export type BulletinBoard = { items: Announcement[]; current: string | null; changed: boolean };
export type InviteDraft = { membership: string; mode: string; expires: string };
export type Invite = Publication &
  Omit<InviteDraft, 'expires'> & { expiresAt: number; uses: number; usedAt?: number };

export function initialAnnouncements(now: number): BulletinBoard {
  return {
    current: 'photo',
    changed: false,
    items: [
      {
        id: 'photo',
        text: '本周六 20:00 部队合照，请提前到海雾村集合。',
        author: '白桃乌龙',
        createdAt: now - 2 * day
      },
      {
        id: 'album',
        text: '部队相册欢迎投稿，带上你旅途中最喜欢的一帧。',
        author: '星屿',
        createdAt: now - 9 * day
      },
      {
        id: 'maps',
        text: '本周寻宝在丧灵钟集合，请记得准备好藏宝图。',
        author: '白桃乌龙',
        createdAt: now - 13 * day
      }
    ]
  };
}

export function announcementError(text: string) {
  if (!text.trim()) return '请填写公告内容。';
  if (Array.from(text.trim()).length > 2000) return '公告内容最多 2000 字。';
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(text))
    return '请移除特殊控制字符。';
}

export function publish(board: BulletinBoard, admin: boolean, post: Announcement): BulletinBoard {
  if (!admin || announcementError(post.text) || board.items.some((i) => i.id === post.id)) return board;
  return { changed: true, current: post.id, items: [{ ...post, text: post.text.trim() }, ...board.items] };
}

export function setCurrent(board: BulletinBoard, admin: boolean, id: string | null): BulletinBoard {
  if (!admin || (id !== null && !board.items.some((i) => i.id === id))) return board;
  return { ...board, current: id, changed: true };
}

export function initialInvites(now: number): Invite[] {
  return [
    {
      id: 'K7mj8XQ3',
      membership: '正式成员',
      mode: '单次使用',
      expiresAt: now + 3 * day,
      author: '白桃乌龙',
      createdAt: now - day,
      uses: 0
    },
    {
      id: 'T5zD6Kp9',
      membership: '其他亲友',
      mode: '多次使用',
      expiresAt: now + 14 * day,
      author: '星屿',
      createdAt: now - 4 * day,
      uses: 3
    },
    {
      id: 'J9pk2MB5',
      membership: '正式成员',
      mode: '单次使用',
      expiresAt: now - 2 * day,
      author: '白桃乌龙',
      createdAt: now - 9 * day,
      usedAt: now - 8 * day,
      uses: 1
    },
    {
      id: 'N8cR2aQ6',
      membership: '其他亲友',
      mode: '多次使用',
      expiresAt: now - 4 * day,
      author: '星屿',
      createdAt: now - 11 * day,
      uses: 2
    }
  ];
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

export function makeInvite(draft: InviteDraft, superAdmin: boolean, info: Publication): Invite | undefined {
  const expiresAt = inviteExpiry(draft.expires, info.createdAt);
  if (
    !superAdmin ||
    !expiresAt ||
    !['正式成员', '其他亲友'].includes(draft.membership) ||
    !['单次使用', '多次使用'].includes(draft.mode)
  )
    return;
  return { ...info, membership: draft.membership, mode: draft.mode, expiresAt, uses: 0 };
}

export const invitationUrl = (item: Invite) => 'https://artzoo.example/invite/' + item.id;
