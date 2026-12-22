import { AccountApiError } from '../../../components/account/api';

export type QueuePage<T> = { items: T[]; waiting: number; handled: number; page: number };
export type QueuePosition = {
  history: boolean;
  requested: number;
  move(history: boolean, page: number): void;
};
export type DeskCounts = { appeals: number; letters: number; qq?: number };

const count = (n: number) => Number.isSafeInteger(n) && n >= 0;
function invalid(): never {
  throw new AccountApiError({ code: 'SERVICE_UNAVAILABLE', message: '暂时无法核对管理数据，请重试。' });
}
export function readCounts(value: DeskCounts, owner: boolean) {
  if (!value || !count(value.appeals) || !count(value.letters) || (owner && !count(value.qq!))) invalid();
  return { appeals: value.appeals, letters: value.letters, ...(owner && { qq: value.qq }) };
}
export function queuePath(path: string, history: boolean, page: number) {
  return (
    path +
    (path.includes('?') ? '&' : '?') +
    'page=' +
    page +
    '&status=' +
    (history ? 'processed' : 'pending')
  );
}
export function parseQueue<T extends { id: string }>(
  value: QueuePage<T>,
  path: string,
  parse: (item: T) => T,
  done: (item: T) => boolean
) {
  const history = new URLSearchParams(path.split('?')[1]).get('status') === 'processed';
  if (
    !value ||
    !count(value.waiting) ||
    !count(value.handled) ||
    !count(value.page) ||
    !value.page ||
    !Array.isArray(value.items) ||
    value.items.length > 4
  )
    invalid();
  const items = value.items.map(parse);
  if (
    new Set(items.map((item) => item.id)).size !== items.length ||
    items.some((item) => done(item) !== history)
  )
    invalid();
  return { items, waiting: value.waiting, handled: value.handled, page: value.page };
}
