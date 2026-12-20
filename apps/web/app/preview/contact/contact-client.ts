import { parseQueue, type QueuePage } from '../management/queue';
import { isMemberId as isUuid } from '@artzoo/domain';
import { AccountApiError } from '../../../components/account/api';
import { apiRead, apiWrite, errorDetail } from '../client';
import { validateContact, type Contact, type Draft, type ContactErrors } from './preview-contact';

type Summary = Pick<Contact, 'id' | 'message' | 'createdAt' | 'processed'> & {
  version: number;
  noticeId?: string;
};
type Detail = Summary & { qq: string };
type Page = { items: Summary[]; next: string | null };

function invalid(): never {
  throw new AccountApiError({ code: 'SERVICE_UNAVAILABLE', message: '无法确认留言状态，请稍后重试。' });
}

export async function submitContact(draft: Draft, requestId: string) {
  const qq = draft.qq.trim(),
    message = draft.message.trim();
  const fieldErrors = validateContact({ qq, message });
  if (fieldErrors.qq || fieldErrors.message)
    throw new AccountApiError({
      code: 'VALIDATION_ERROR',
      message: '请检查留言内容。',
      fieldErrors
    });
  const result = await apiWrite<{ id: string }>('contacts', { qq, message }, requestId);
  if (typeof result?.id !== 'string' || !isUuid(result.id)) invalid();
}

export function guestErrors(error: unknown): ContactErrors {
  const { code, message, fieldErrors, retryAfterSeconds } = errorDetail(error);
  if (fieldErrors?.qq || fieldErrors?.message) return { qq: fieldErrors.qq, message: fieldErrors.message };
  if (
    code === 'RATE_LIMITED' &&
    retryAfterSeconds &&
    Number.isFinite(retryAfterSeconds) &&
    retryAfterSeconds > 0
  )
    return { form: '提交过于频繁，请在 ' + Math.ceil(retryAfterSeconds) + ' 秒后重试。' };
  return { form: message };
}

// Construct summaries explicitly so an unexpected detail field never enters list state.
function summary(item: Summary): Summary {
  if (
    typeof item?.id !== 'string' ||
    !isUuid(item.id) ||
    !Number.isSafeInteger(item.createdAt) ||
    typeof item.message !== 'string' ||
    !Number.isSafeInteger(item.version) ||
    item.version < 0 ||
    (item.noticeId !== undefined &&
      (typeof item.noticeId !== 'string' || !isUuid(item.noticeId) || item.noticeId === item.id)) ||
    (item.processed !== undefined &&
      (typeof item.processed?.name !== 'string' || !Number.isSafeInteger(item.processed.at)))
  )
    invalid();
  const { id, createdAt, message, version, noticeId, processed } = item;
  return {
    id,
    createdAt,
    message,
    version,
    noticeId,
    processed: processed && { name: processed.name, at: processed.at }
  };
}

export async function readContactQueue(path: string, signal: AbortSignal) {
  const value = await apiRead<QueuePage<Summary>>(path, signal);
  signal.throwIfAborted();
  return parseQueue(value, path, summary, (item) => !!item.processed);
}
export async function readContacts(path: string, signal: AbortSignal) {
  const rows: Summary[] = [];
  const seen = new Set<string>();
  const query = new URLSearchParams({ limit: '100' });
  for (;;) {
    signal.throwIfAborted();
    const page = await apiRead<Page>(path + '?' + query, signal);
    signal.throwIfAborted();
    if (!Array.isArray(page?.items) || page.items.length > 100) invalid();
    for (const item of page.items) {
      const row = summary(item);
      if (seen.has(row.id)) invalid();
      seen.add(row.id);
      rows.push(row);
    }
    if (page.next === null) return rows;
    if (!page.next || page.next !== page.items.at(-1)?.id) invalid();
    query.set('cursor', page.next);
  }
}

export async function readContactDetail(path: string, signal: AbortSignal) {
  const result = await apiRead<Detail>(path, signal);
  signal.throwIfAborted();
  const entry = summary(result);
  if (
    entry.id !== new URLSearchParams(path.split('?')[1]).get('id') ||
    typeof result.qq !== 'string' ||
    !/^[1-9]\d{4,11}$/.test(result.qq)
  )
    invalid();
  return { ...entry, qq: result.qq };
}

export function createContactProcessor() {
  let last: { id: string; version: number; requestId: string } | undefined;
  return async function process({ id, version }: Pick<Summary, 'id' | 'version'>) {
    if (last?.id !== id || last.version !== version) last = { id, version, requestId: crypto.randomUUID() };
    const result = await apiWrite<{ id: string; version: number }>(
      'management/contacts/process',
      { id, version },
      last.requestId
    );
    if (result?.id !== id || result.version !== version + 1) invalid();
  };
}
