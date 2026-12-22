import { parseQueue, type QueuePage } from '../management/queue';
import { isMemberId } from '@artzoo/domain';
import { AccountApiError } from '../../../components/account/api';
import { apiRead, apiWrite } from '../client';
import {
  reasonError,
  validExplanation,
  withinDeadline,
  type Appeal,
  type RecordItem,
  type Standing
} from './penalties';
import type { Review } from './reviews';

const uuid = (id: string) => typeof id === 'string' && isMemberId(id);
const integer = (n: number) => Number.isSafeInteger(n) && n >= 0;
const instant = (date: string) => typeof date === 'string' && Number.isFinite(Date.parse(date));
function invalid(): never {
  throw new AccountApiError({ code: 'SERVICE_UNAVAILABLE', message: '暂时无法核实申诉或记点信息，请重试。' });
}

export function scorePath(viewer: string | null, path: string) {
  if (!viewer || !uuid(viewer)) return null;
  return path + (path.includes('?') ? '&' : '?') + 'expectedViewer=' + viewer;
}

export async function readStanding(path: string, signal: AbortSignal) {
  const result = await apiRead<Standing>(path, signal);
  signal.throwIfAborted();
  if (
    !result ||
    typeof result.restricted !== 'boolean' ||
    ![result.points, result.total, result.completed, result.revoked, result.adjustment].every(
      (value) => typeof value === 'number' && integer(value)
    ) ||
    ![result.releaseAt, result.nextDecayAt, result.restrictedSince].every(
      (value) => value == null || instant(value)
    )
  )
    invalid();
  return result;
}

function validAppeal(value: Appeal) {
  return (
    !!value &&
    typeof value.reason === 'string' &&
    instant(value.createdAt) &&
    (value.status === 'PENDING'
      ? value.decidedAt === null && value.decisionReason === null
      : ['APPROVED', 'REJECTED'].includes(value.status) &&
        !!value.decidedAt &&
        instant(value.decidedAt) &&
        typeof value.decisionReason === 'string')
  );
}
function validRecord(item: RecordItem) {
  return (
    uuid(item?.id) &&
    uuid(item.activity?.id) &&
    instant(item.activity?.startsAt) &&
    (!item.appeal || validAppeal(item.appeal)) &&
    integer(item.version) &&
    integer(item.points) &&
    instant(item.createdAt) &&
    instant(item.deadline) &&
    ['WITHDRAW', 'CANCEL', 'ABSENT'].includes(item.kind) &&
    typeof item.revoked === 'boolean' &&
    typeof item.canAppeal === 'boolean'
  );
}

function validReview(item: Review) {
  return (
    uuid(item?.id) &&
    uuid(item.member) &&
    typeof item.memberName === 'string' &&
    integer(item.version) &&
    integer(item.points) &&
    integer(item.next) &&
    typeof item.canDecide === 'boolean' &&
    validAppeal(item.appeal) &&
    uuid(item.record?.id) &&
    uuid(item.record.activity?.id) &&
    instant(item.record.activity?.startsAt) &&
    ('seat' in item.record
      ? integer(item.record.seat) &&
        item.record.seat > 0 &&
        ['ABSENT', 'PRESENT'].includes(item.record.from) &&
        ['ABSENT', 'PRESENT'].includes(item.record.requested) &&
        item.record.requested !== item.record.from
      : validRecord(item.record))
  );
}

// The original tabs filter by status, not by request batch. Do not render
// misleading totals if a subsequent page fails, loops or changes owners.
async function collect<T extends { id: string }>(
  path: string,
  signal: AbortSignal,
  valid: (item: T) => boolean
) {
  const items: T[] = [];
  const seen = new Set<string>();
  let cursor = '';
  for (;;) {
    signal.throwIfAborted();
    const batch = await apiRead<{ items: T[]; next?: string }>(
      path + (cursor ? '&cursor=' + cursor : ''),
      signal
    );
    signal.throwIfAborted();
    if (!Array.isArray(batch?.items) || batch.items.length > 50) invalid();
    for (const item of batch.items) {
      if (!valid(item) || seen.has(item.id)) invalid();
      seen.add(item.id);
      items.push(item);
    }
    if (!batch.next) return items;
    if (!uuid(batch.next) || !batch.items.length || batch.next !== batch.items.at(-1)?.id) invalid();
    cursor = batch.next;
  }
}

export function readRecords(path: string, signal: AbortSignal) {
  return collect<RecordItem>(path, signal, validRecord);
}
export async function readAdminReviews(path: string, signal: AbortSignal) {
  const value = await apiRead<QueuePage<Review>>(path, signal);
  signal.throwIfAborted();
  return parseQueue(
    value,
    path,
    (r) => (validReview(r) ? r : invalid()),
    (r) => r.appeal.status !== 'PENDING'
  );
}
export function readReviews(path: string, signal: AbortSignal) {
  const params = new URLSearchParams(path.split('?')[1]);
  const viewer = params.get('expectedViewer');
  return collect<Review>(
    path,
    signal,
    (item) => validReview(item) && (params.get('scope') === 'admin' || item.member === viewer)
  );
}
export async function readReview(path: string, signal: AbortSignal) {
  const review = await apiRead<Review>(path, signal);
  signal.throwIfAborted();
  if (
    !validReview(review) ||
    (review.earlier && !validAppeal(review.earlier)) ||
    review.id !== new URLSearchParams(path.split('?')[1]).get('id')
  )
    invalid();
  return review;
}

type Command = { item: RecordItem; reason: string } | { review: Review; approved: boolean; reason: string };
function conflict(message = '记录或权限已变化，请重新查看。'): never {
  throw new AccountApiError({ code: 'CONFLICT', message });
}

export function scoreCommand(viewer: string, command: Command, now = Date.now()) {
  const reason = command.reason.trim();
  if (!uuid(viewer) || !validExplanation(command.reason)) conflict('请填写 1 至 1000 字的有效说明。');
  if ('item' in command) {
    const { item } = command;
    if (!validRecord(item) || !withinDeadline(item, now)) conflict();
    const error = reasonError(item, reason);
    if (error) conflict(error);
    return {
      path: 'scores/appeal',
      body: { kind: 'PENALTY', id: item.id, version: item.version, expectedViewer: viewer, reason }
    };
  }
  const { review, approved } = command;
  if (
    !validReview(review) ||
    !review.canDecide ||
    review.member === viewer ||
    review.appeal.status !== 'PENDING' ||
    typeof approved !== 'boolean'
  )
    conflict();
  return {
    path: 'scores/decide',
    body: {
      id: review.id,
      version: review.version,
      approved,
      reason,
      expectedViewer: viewer,
      expectedPoints: review.points,
      expectedNext: approved ? review.next : review.points
    }
  };
}

type Receipt = { id: string; version: number };
type Send = (path: string, body: object, requestId: string) => Promise<Receipt>;
export function scoreWriter(owner: string, send: Send = apiWrite) {
  let last: { key: string; requestId: string } | undefined;
  let busy = false;
  return async (viewer: string, command: Command) => {
    if (viewer !== owner || busy) conflict();
    const { path, body } = scoreCommand(viewer, command);
    const key = path + JSON.stringify(body);
    if (last?.key !== key) last = { key, requestId: crypto.randomUUID() };
    busy = true;
    try {
      const receipt = await send(path, body, last.requestId);
      if (
        !uuid(receipt?.id) ||
        !integer(receipt.version) ||
        ('review' in command &&
          (receipt.id !== command.review.id || receipt.version <= command.review.version))
      )
        invalid();
      last = undefined;
      return receipt;
    } finally {
      busy = false;
    }
  };
}
