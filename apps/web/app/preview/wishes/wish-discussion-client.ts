import { isMemberId as isUuid } from '@artzoo/domain';
import { AccountApiError } from '../../../components/account/api';
import { apiRead, apiWrite } from '../client';
import type { Thread } from '../daily/daily-feed-client';
import type { DailyPreviewSubmission } from '../daily/daily-publish';
import type { PreviewAccess } from '../profile/preview-access';
import type { Wish, WishReply } from './wish-session';
import { validRelated } from './wish-activity';

type Person = { id: string; name: string; location: string[]; avatar: string };
type InterestPage = { items: Person[]; total: number; page: number; totalPages: number };
type Interest = { id: string; interested: boolean; count: number };

export type Cursor = { direction: 'locate' | 'before' | 'after'; id?: string };
export type Removal = { id: string; version: number; replyId?: string; reason?: string; requestId: string };

function invalid(): never {
  throw new AccountApiError({ code: 'SERVICE_UNAVAILABLE', message: '暂时无法确认心愿状态，请重试。' });
}
const count = (value: number) => Number.isSafeInteger(value) && value >= 0;
const validId = (value: string) => typeof value === 'string' && isUuid(value);

export async function readWish(path: string, signal: AbortSignal) {
  const wish = await apiRead<Wish>(path, signal);
  signal.throwIfAborted();
  if (
    !validId(wish?.id) ||
    wish.id !== new URLSearchParams(path.split('?')[1]).get('id') ||
    !count(wish.version) ||
    !count(wish.count) ||
    typeof wish.title !== 'string' ||
    typeof wish.body !== 'string' ||
    typeof wish.interested !== 'boolean' ||
    typeof wish.mine !== 'boolean' ||
    (wish.activity !== undefined &&
      (!validRelated(wish.activity) || typeof wish.activity.canceled !== 'boolean'))
  )
    invalid();
  return wish;
}

export async function readInterested(path: string, signal: AbortSignal) {
  const result = await apiRead<InterestPage>(path, signal);
  signal.throwIfAborted();
  if (
    !Array.isArray(result?.items) ||
    result.items.length > 10 ||
    !result.items.every(
      (item) =>
        validId(item?.id) &&
        typeof item.name === 'string' &&
        typeof item.avatar === 'string' &&
        Array.isArray(item.location) &&
        item.location.every((part) => typeof part === 'string')
    ) ||
    !count(result.total) ||
    !count(result.page) ||
    result.page < 1 ||
    !count(result.totalPages) ||
    result.page > Math.max(1, result.totalPages)
  )
    invalid();
  return result;
}

export async function readDiscussion(wishId: string, cursor: Cursor, signal: AbortSignal) {
  const params = new URLSearchParams({ id: wishId });
  if (cursor.id && validId(cursor.id)) params.set(cursor.direction, cursor.id);
  const result = await apiRead<Thread<WishReply>>('wishes/replies?' + params, signal);
  signal.throwIfAborted();
  if (
    !Array.isArray(result?.items) ||
    result.items.length > 24 ||
    !result.items.every(
      (item) =>
        validId(item?.id) &&
        count(item.version) &&
        count(item.replyCount) &&
        typeof item.text === 'string' &&
        typeof item.mine === 'boolean' &&
        typeof item.author === 'string' &&
        (item.avatar === undefined || typeof item.avatar === 'string') &&
        Number.isFinite(Date.parse(item.createdAt)) &&
        Array.isArray(item.images) &&
        item.images.length <= 10 &&
        item.images.every((src) => typeof src === 'string')
    ) ||
    new Set(result.items.map((item) => item.id)).size !== result.items.length ||
    !count(result.total) ||
    !count(result.earlier) ||
    !count(result.later) ||
    typeof result.missing !== 'boolean' ||
    result.earlier + result.items.length + result.later !== result.total
  )
    invalid();
  if (cursor.direction === 'locate' && cursor.id) {
    if (!validId(cursor.id)) return { ...result, missing: true };
    if (result.missing === result.items.some((item) => item.id === cursor.id)) invalid();
  }
  return result;
}

export function interestWriter() {
  let last: (Pick<Interest, 'id' | 'interested'> & { requestId: string }) | undefined;
  return async function write(id: string, interested: boolean) {
    if (last?.id !== id || last.interested !== interested)
      last = { id, interested, requestId: crypto.randomUUID() };
    const result = await apiWrite<Interest>('wishes/interest', { id, interested }, last.requestId);
    if (result?.id !== id || result.interested !== interested || !count(result.count)) invalid();
    last = undefined;
    return result;
  };
}

export async function replyToWish(id: string, submission: DailyPreviewSubmission, parentId?: string) {
  const { body, images, mentions, requestId, expectedViewer } = submission;
  const result = await apiWrite<{ id: string; wishId: string }>(
    'wishes/reply',
    { id, body, images, mentions, parentId, expectedViewer },
    requestId
  );
  if (result?.wishId !== id || !validId(result.id)) invalid();
  return result.id;
}

export function mayRemove(
  access: Pick<PreviewAccess, 'signed' | 'superAdmin'>,
  mine: boolean,
  reason?: string
) {
  if (!access.signed) return false;
  if (mine) return reason === undefined;
  return access.superAdmin && !!reason?.trim() && Array.from(reason.trim()).length <= 1000;
}

export async function removeFromWish({ id, version, replyId, reason, requestId }: Removal) {
  const intent = reason === undefined ? 'delete' : 'moderate';
  const result = await apiWrite<{ id: string }>(
    'wishes/remove',
    { id, replyId, version, intent, reason },
    requestId
  );
  if (result?.id !== (replyId ?? id)) invalid();
}
