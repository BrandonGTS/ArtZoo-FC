import { isMemberId as isUuid } from '@artzoo/domain';
import { AccountApiError } from '../../../components/account/api';
import { apiRead, apiWrite } from '../client';
import { greetingNotice } from '../profile/greeting-client';
import { categories, initialView, type Notice, type Status } from './inbox';

type View = typeof initialView;
export type InboxPage = {
  rows: Notice[];
  bell: Notice[];
  total: number;
  unread: number;
  categories: Record<string, number>;
  scopeUnread: number;
  page: number;
  totalPages: number;
  watermark: string;
};

export function inboxPath({ category, type, only, page }: View) {
  return 'inbox?' + new URLSearchParams({ category, type, only: only ? '1' : '0', page: String(page) });
}

function invalid(): never {
  throw new AccountApiError({ code: 'SERVICE_UNAVAILABLE', message: '消息服务返回异常，请稍后重试。' });
}

function validNotice(item: Notice) {
  return (
    typeof item?.id === 'string' &&
    isUuid(item.id) &&
    typeof item.fresh === 'boolean' &&
    [0, 1, 2].includes(item.day) &&
    Number.isSafeInteger(item.createdAt) &&
    [item.name, item.type, item.text, item.time].every((s) => typeof s === 'string')
  );
}

function validCount(n: unknown): n is number {
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
}

export async function readInbox(path: string, signal: AbortSignal, pin?: string) {
  const query = pin && isUuid(pin) ? path + '&pin=' + pin : path;
  const data = await apiRead<InboxPage>(query, signal);
  signal.throwIfAborted();
  if (
    !Array.isArray(data?.rows) ||
    data.rows.length > 7 ||
    !Array.isArray(data.bell) ||
    data.bell.length > 5 ||
    ![...data.rows, ...data.bell].every(validNotice) ||
    ![data.total, data.unread, data.scopeUnread, data.page, data.totalPages].every(validCount) ||
    !categories.every((key) => validCount(data.categories?.[key])) ||
    data.scopeUnread > data.unread ||
    data.unread > data.total ||
    !data.page ||
    data.page > Math.max(data.totalPages, 1) ||
    typeof data.watermark !== 'string' ||
    !/^\d+$/.test(data.watermark)
  )
    invalid();
  return { ...data, rows: data.rows.map(greetingNotice), bell: data.bell.map(greetingNotice) };
}

export async function readNotice(path: string, signal: AbortSignal) {
  const data = await apiRead<Notice>(path, signal);
  signal.throwIfAborted();
  if (!validNotice(data) || data.id !== new URLSearchParams(path.split('?')[1]).get('id')) invalid();
  return greetingNotice(data);
}

export type InboxChange =
  | { kind: 'mark'; body: { id: string; status: Status } }
  | { kind: 'read-all'; body: { category: string; type: string; watermark: string } }
  | { kind: 'undo'; body: { id: string } };

// Calling without a view means the bell's global action, even on a filtered page.
export function readAllChange(data: InboxPage, view: View = initialView): InboxChange {
  const { category, type } = view;
  return { kind: 'read-all', body: { category, type, watermark: data.watermark } };
}

export async function applyChange(change: InboxChange, requestId: string) {
  const result = await apiWrite<{ id?: string; status?: Status; changed?: number }>(
    'inbox/' + change.kind,
    change.body,
    requestId
  );
  if (change.kind === 'mark') {
    if (result?.id !== change.body.id || result.status !== change.body.status) invalid();
    return;
  }
  if (!validCount(result?.changed)) invalid();
  if (change.kind === 'read-all') {
    if (typeof result.id !== 'string' || !isUuid(result.id)) invalid();
    return { id: result.id, changed: result.changed };
  }
}

export function openNotice(
  id: string,
  fromBell: boolean,
  browser: Pick<Window, 'location' | 'history'> = window
) {
  const { location, history } = browser;
  const url = new URL(location.href);
  url.searchParams.set('notice', id);
  history.pushState(
    { astraList: history.state?.astraList, astraNotice: id, astraFromBell: fromBell },
    '',
    url
  );
}

export function inboxRows() {
  return Array.from(document.querySelectorAll<HTMLElement>('[data-message]'));
}

export function focusInboxRow(id: string, index: number) {
  const rows = inboxRows();
  const row = rows.find((item) => item.dataset.message === id) ?? rows[Math.min(index, rows.length - 1)];
  const target = row ?? document.querySelector<HTMLElement>('[data-inbox-heading]');
  target?.focus({ preventScroll: true });
}
