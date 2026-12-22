import { isMemberId, toBeijingParts } from '@artzoo/domain';
import { AccountApiError } from '../../../components/account/api';
import { apiRead, apiWrite, errorDetail } from '../client';
import { displayPrizeImage } from '../lotteries/ticket-state';
import type { Keepsake } from './keepsake';
import type { TicketTarget } from './use-ticket-drag';

type Archive = { id: string; drawnAt: string; archived: true };
export type Collectible = Keepsake | Archive;
type Display = { items: Keepsake[]; version?: number; available?: number; archived?: number };
export type Collection = { items: Collectible[]; version: number; selected: string[]; available: number };
type Receipt = Pick<Collection, 'version' | 'selected'>;
export const places = 3;

const validId = (s: string) => typeof s === 'string' && isMemberId(s);
const number = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
const named = (s: string) => typeof s === 'string' && !!s.trim();
function unavailable(): never {
  throw new AccountApiError({ code: 'SERVICE_UNAVAILABLE', message: '无法核实纪念券记录，请重试。' });
}
function conflict(): never {
  throw new AccountApiError({ code: 'CONFLICT', message: '收藏或展示位置已有变化，请重新读取并选择。' });
}
export function displayPath(viewer: string, member: string) {
  if (!validId(viewer) || !validId(member)) return null;
  return 'lotteries/display?' + new URLSearchParams({ memberId: member, expectedViewer: viewer });
}
export function collectionPath(viewer: string, cursor?: string) {
  if (!validId(viewer)) return null;
  const query = new URLSearchParams({ expectedViewer: viewer, limit: '100' });
  if (cursor) query.set('cursor', cursor);
  return 'lotteries/collection?' + query;
}

// Whitelist display fields. An archived ticket keeps its date, never a prize, image or claim.
function sanitize(item: Collectible): Collectible {
  if (!item || !validId(item.id) || !named(item.drawnAt)) unavailable();
  const { id, drawnAt } = item;
  try {
    toBeijingParts(drawnAt);
  } catch {
    unavailable();
  }
  if ('archived' in item) {
    if (item.archived !== true) unavailable();
    return { id, drawnAt, archived: true };
  }
  const { title, prize, creator, stamps, imageUrl } = item;
  if (!named(title) || !named(prize) || !named(creator)) unavailable();
  if (stamps !== undefined && (!number(stamps) || stamps < 1 || stamps > 31)) unavailable();
  if (imageUrl !== undefined && !displayPrizeImage(imageUrl, '')) unavailable();
  return {
    id,
    drawnAt,
    title,
    prize,
    creator,
    ...(imageUrl ? { imageUrl } : {}),
    ...(stamps ? { stamps } : {})
  };
}
export function displayable(item: Collectible): item is Keepsake {
  return !('archived' in item);
}
export async function readDisplay(
  path: string,
  signal: AbortSignal,
  read = apiRead<Display>
): Promise<Display> {
  const data = await read(path, signal);
  signal.throwIfAborted();
  if (!Array.isArray(data?.items) || data.items.length > places) unavailable();
  const items = data.items.map(sanitize);
  if (!items.every(displayable) || new Set(items.map((item) => item.id)).size !== items.length) unavailable();
  const query = new URLSearchParams(path.split('?')[1]);
  if (query.get('memberId') !== query.get('expectedViewer')) return { items };
  const { version, available, archived } = data;
  if (!number(version) || !number(available) || available < items.length || !number(archived)) unavailable();
  return { items, version, available, archived };
}

export function sameSelection(a: string[], b: string[]) {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}
export function validSelection(items: Collectible[], selected: string[]) {
  return (
    Array.isArray(selected) &&
    selected.length <= places &&
    new Set(selected).size === selected.length &&
    selected.every((id) => validId(id) && items.some((item) => item.id === id && displayable(item)))
  );
}

export async function readCollection(
  path: string,
  signal: AbortSignal,
  read = apiRead<Collection & { next: string | null }>
): Promise<Collection> {
  const viewer = new URLSearchParams(path.split('?')[1]).get('expectedViewer') ?? '';
  if (path !== collectionPath(viewer)) unavailable();
  let result: Collection | undefined;
  const items = new Map<string, Collectible>();
  const visited = new Set<string>();
  for (;;) {
    signal.throwIfAborted();
    if (visited.has(path)) unavailable();
    visited.add(path);
    const page = await read(path, signal);
    signal.throwIfAborted();
    if (
      !Array.isArray(page?.items) ||
      page.items.length > 100 ||
      !Array.isArray(page.selected) ||
      !number(page.version) ||
      !number(page.available)
    )
      unavailable();
    if (!result)
      result = { items: [], available: page.available, version: page.version, selected: page.selected };
    else if (
      page.version !== result.version ||
      page.available !== result.available ||
      !sameSelection(page.selected, result.selected)
    )
      conflict();
    for (const value of page.items) {
      const item = sanitize(value);
      if (items.has(item.id)) conflict();
      items.set(item.id, item);
    }
    if (page.next === null) break;
    if (!named(page.next) || !page.items.length) unavailable();
    path = collectionPath(viewer, page.next)!;
  }
  result.items = [...items.values()];
  if (
    result.items.filter(displayable).length !== result.available ||
    !validSelection(result.items, result.selected)
  )
    conflict();
  return result;
}

export function moveKeepsake(items: Collectible[], selected: string[], id: string, target: TicketTarget) {
  if (!validSelection(items, selected) || !items.some((item) => item.id === id && displayable(item)))
    return selected;
  if (target === 'collection') return selected.filter((item) => item !== id);
  if (!number(target) || target >= places) return selected;
  const next = [...selected];
  const from = next.indexOf(id);
  const to = Math.min(target, from < 0 ? next.length : next.length - 1);
  if (from >= 0) next[from] = next[to]!;
  next[to] = id;
  return next;
}

export function displayWriter(owner: string, write = apiWrite<Receipt>) {
  let sending = false;
  let attempt: { key: string; id: string } | undefined;
  let closed = -1;
  let stale: Collection | undefined;
  return async (expectedViewer: string, book: Collection, selected: string[]) => {
    const { version } = book;
    if (
      sending ||
      stale === book ||
      owner !== expectedViewer ||
      !validId(owner) ||
      !number(version) ||
      closed === version ||
      !validSelection(book.items, selected)
    )
      conflict();
    const body = { expectedViewer, version, selected: [...selected] };
    const key = JSON.stringify(body);
    if (attempt?.key !== key) attempt = { key, id: crypto.randomUUID() };
    sending = true;
    try {
      const receipt = await write('lotteries/display-save', body, attempt.id);
      if (
        receipt?.version !== version + 1 ||
        !Array.isArray(receipt.selected) ||
        !sameSelection(receipt.selected, body.selected)
      )
        unavailable();
      closed = version;
      return receipt;
    } catch (error) {
      if (
        ['CONFLICT', 'NOT_FOUND', 'SESSION_CHANGED', 'FORBIDDEN', 'UNAUTHENTICATED'].includes(
          errorDetail(error).code
        )
      ) {
        stale = book;
        attempt = undefined;
      }
      throw error;
    } finally {
      sending = false;
    }
  };
}
