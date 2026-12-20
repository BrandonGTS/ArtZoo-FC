import { isMemberId as isUuid } from '@artzoo/domain';
import { AccountApiError } from '../../../components/account/api';
import { apiRead, apiWrite } from '../client';
import type { LocalPhoto } from '../preview-photos';

type Contribution = {
  id: string;
  version: number;
  body: string;
  createdAt: string;
  author: string;
  authorId?: string;
  avatar?: string;
  location?: string;
  photos: LocalPhoto[];
  mine: boolean;
  liked: boolean;
  likes: number;
  replyCount: number;
};
export type Post = Contribution & { truncated: boolean };
export type Reply = Contribution & { depth: number; parentId?: string; replyTo?: string };
export type Page = { items: Post[]; total: number; page: number; totalPages: number };
export type Thread<T extends { id: string } = Reply> = {
  items: T[];
  total: number;
  earlier: number;
  later: number;
  missing: boolean;
};
export type Direction = 'before' | 'after' | 'locate';
export type Position = { direction: Direction; cursor?: string };

function invalid(): never {
  throw new AccountApiError({ code: 'SERVICE_UNAVAILABLE', message: '无法确认日常内容，请重试。' });
}
const count = (v: number) => Number.isSafeInteger(v) && v >= 0;
function valid(entry: Contribution) {
  return (
    typeof entry?.id === 'string' &&
    isUuid(entry.id) &&
    count(entry.version) &&
    typeof entry.body === 'string' &&
    typeof entry.author === 'string' &&
    typeof entry.createdAt === 'string' &&
    Number.isFinite(Date.parse(entry.createdAt)) &&
    typeof entry.mine === 'boolean' &&
    typeof entry.liked === 'boolean' &&
    count(entry.likes) &&
    count(entry.replyCount) &&
    Array.isArray(entry.photos) &&
    entry.photos.length <= 10 &&
    entry.photos.every(
      (photo) =>
        typeof photo?.id === 'string' && typeof photo.url === 'string' && typeof photo.name === 'string'
    )
  );
}
export function feedPath(page: number, keyword: string, authorId?: string) {
  const params = new URLSearchParams({ page: String(page) });
  if (keyword.trim()) params.set('q', keyword.trim());
  if (authorId) params.set('authorId', authorId);
  return 'daily?' + params;
}

export async function readFeed(path: string, signal: AbortSignal) {
  const data = await apiRead<Page>(path, signal);
  signal.throwIfAborted();
  if (
    !Array.isArray(data?.items) ||
    data.items.length > 5 ||
    !data.items.every(valid) ||
    !count(data.total) ||
    !count(data.page) ||
    data.page < 1 ||
    !count(data.totalPages) ||
    data.page > Math.max(1, data.totalPages)
  )
    invalid();
  return data;
}

export async function readPost(path: string, signal: AbortSignal) {
  const data = await apiRead<Post>(path, signal);
  signal.throwIfAborted();
  if (!valid(data) || data.id !== new URLSearchParams(path.split('?')[1]).get('id')) invalid();
  return data;
}

export async function readReplies(postId: string, { direction, cursor }: Position, signal: AbortSignal) {
  const params = new URLSearchParams({ id: postId });
  if (cursor && isUuid(cursor)) params.set(direction, cursor);
  const data = await apiRead<Thread>('daily/replies?' + params, signal);
  signal.throwIfAborted();
  if (
    !Array.isArray(data?.items) ||
    data.items.length > 24 ||
    !data.items.every((row) => valid(row) && count(row.depth)) ||
    new Set(data.items.map((row) => row.id)).size !== data.items.length ||
    !count(data.total) ||
    !count(data.earlier) ||
    !count(data.later) ||
    data.earlier + data.items.length + data.later !== data.total ||
    typeof data.missing !== 'boolean'
  )
    invalid();
  if (direction === 'locate' && cursor) {
    if (!isUuid(cursor)) return { ...data, missing: true };
    if (data.missing === data.items.some((row) => row.id === cursor)) invalid();
  }
  return data;
}

// Keep adjacent pages together. A concurrent deletion can move every offset,
// so do not attach an old range to a non-adjacent response.
export function mergeReplies<T extends { id: string } = Reply>(
  previous: Thread<T> | undefined,
  next: Thread<T>,
  direction: Direction
): Thread<T> {
  if (!previous) return next;
  const { items, earlier, later } = previous;
  if (direction === 'locate') {
    const offset = next.earlier - earlier;
    if (
      !next.missing &&
      previous.total === next.total &&
      next.items.length &&
      next.items.every((item, i) => items[offset + i]?.id === item.id)
    ) {
      const updated = items.slice();
      updated.splice(offset, next.items.length, ...next.items);
      return { ...previous, items: updated };
    }
    return next;
  }
  if (previous.total !== next.total) return next;
  const before = direction === 'before';
  if (before ? next.earlier + next.items.length !== earlier : earlier + items.length !== next.earlier)
    return next;
  const merged = before ? [...next.items, ...items] : [...items, ...next.items];
  if (new Set(merged.map((row) => row.id)).size !== merged.length) invalid();
  return {
    ...next,
    items: merged,
    earlier: before ? next.earlier : earlier,
    later: before ? later : next.later,
    missing: previous.missing
  };
}

type Target = { postId: string; replyId?: string };
export type Removal = Target & { version: number; reason?: string; requestId: string };
export async function removeDaily({ postId, replyId, version, reason, requestId }: Removal) {
  const intent = reason === undefined ? 'delete' : 'moderate';
  const saved = await apiWrite<{ id: string }>(
    'daily/remove',
    { postId, replyId, version, intent, reason },
    requestId
  );
  if (saved?.id !== (replyId ?? postId)) invalid();
}

// Scope retries to this mounted feed and intent. An interrupted response can
// safely be retried, but a later unlike/like must get a new request id.
export function createLikeWriter() {
  const requests = new Map<string, { liked: boolean; requestId: string }>();
  return async function write({ postId, replyId, liked }: Target & { liked: boolean }) {
    const key = replyId ?? postId;
    const last = requests.get(key);
    const attempt = last?.liked === liked ? last : { liked, requestId: crypto.randomUUID() };
    requests.set(key, attempt);
    const saved = await apiWrite<{ liked: boolean; likes: number }>(
      'daily/like',
      { postId, replyId, liked },
      attempt.requestId
    );
    if (saved?.liked !== liked || !count(saved.likes)) invalid();
    if (requests.get(key) === attempt) requests.delete(key);
    return saved;
  };
}
