import { fromBeijingPicker, validateGameNickname, validateGameServer } from '@artzoo/domain';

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

export type Invitation = Invite & { token: string };
export const invitationUrl = (item: Invitation, origin: string) =>
  new URL('/preview/home?invite=' + encodeURIComponent(item.token), origin).href;

export type Applicant = { name: string; location: string[]; phoneKey: string };
export type JoinedMember = Omit<Applicant, 'phoneKey'> & { id: string; membership: string };
export type InviteResult =
  | { status: '可使用'; membership: string }
  | { status: '已注册'; member: JoinedMember }
  | { status: '已使用' | '已过期' | '无效' | '手机号重复' | '昵称重复' };

const randomKey = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');

// All tabs redeem against the same in-memory list in the issuing preview. A lookup
// never consumes an invitation. Commit before replying so two tabs cannot both win.
export function createInviteDesk(items: Invite[], existing: Pick<JoinedMember, 'name' | 'location'>[]) {
  const scope = randomKey();
  const issue = (item: Invite): Invitation => ({ ...item, token: scope + '.' + randomKey() });
  const phones = new Set<string>();
  let links = items.map(issue);
  let members: JoinedMember[] = [];
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((listen) => listen());
  return {
    snapshot: () => links,
    members: () => members,
    subscribe(listen: () => void) {
      listeners.add(listen);
      return () => {
        listeners.delete(listen);
      };
    },
    add(item: Invite) {
      const link = issue(item);
      links = [link, ...links];
      notify();
      return link;
    },
    request(token: string, now: number, applicant?: Applicant): InviteResult {
      const link = links.find((item) => item.token === token);
      if (!link) return { status: '无效' };
      const status = invitationStatus(link, now);
      if (status !== '可使用') return { status };
      const { membership } = link;
      if (!applicant) return { status, membership };
      const { phoneKey, location } = applicant;
      if (!/^[a-f0-9]{64}$/.test(phoneKey) || !Array.isArray(location)) return { status: '无效' };
      if (phones.has(phoneKey)) return { status: '手机号重复' };
      let name: string;
      try {
        name = validateGameNickname(applicant.name);
        validateGameServer(location[0], location[1]);
      } catch {
        return { status: '无效' };
      }
      if ([...existing, ...members].some((p) => p.name === name && p.location[1] === location[1]))
        return { status: '昵称重复' };
      const member = { id: crypto.randomUUID(), membership, name, location: location.slice(0, 2) };
      phones.add(phoneKey);
      members = [...members, member];
      const usedAt = link.mode === '单次使用' ? now : undefined;
      links = links.map((i) => (i === link ? { ...link, usedAt, uses: link.uses + 1 } : i));
      notify();
      return { status: '已注册', member };
    }
  };
}
