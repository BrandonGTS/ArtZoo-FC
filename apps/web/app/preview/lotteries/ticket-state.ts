import type { LotteryView } from '@artzoo/domain';

export type LotteryAction = 'join' | 'leave' | 'cancel';
export type Attempt = { action: LotteryAction; key: string };

// Only consecutive retries can share a key. After a lost response a member
// may already have acted on the updated state, e.g. left and rejoined.
export function nextAttempt(action: LotteryAction, previous?: Attempt): Attempt {
  return previous?.action === action ? previous : { action, key: crypto.randomUUID() };
}

export function localPage<T extends { id: string; title: string }>(
  items: T[],
  search: string,
  requested: number,
  target?: string
) {
  const pageSize = 5;
  const term = search.toLowerCase();
  const matches = items.filter((row) => row.title.toLowerCase().includes(term));
  // Recalculate the destination when the personal draw index arrives or changes.
  const index = target ? matches.findIndex((row) => row.id === target) : -1;
  const page =
    index >= 0
      ? Math.floor(index / pageSize) + 1
      : Math.min(requested, Math.max(1, Math.ceil(matches.length / pageSize)));
  return {
    items: matches.slice((page - 1) * pageSize, page * pageSize),
    total: matches.length,
    page,
    pageSize
  };
}

export const inAudience = ({ audience, mine }: LotteryView) =>
  audience === 'MEMBER_FRIEND' || mine.membership === 'MEMBER';

export function participated(row: LotteryView) {
  return row.state === 'DRAWN' && !!row.result && (row.mine.state === 'ACTIVE' || !!row.mine.prize);
}

export function saveReveal(owner: string | undefined, id: string, time: number) {
  if (!owner) return;
  try {
    localStorage.setItem('artzoo:revealed:' + owner + ':' + id, String(time));
  } catch {
    // Keep reveals in memory if storage is unavailable.
  }
}

export function readReveals(owner?: string) {
  const seen = new Map<string, number>();
  if (!owner) return seen;
  const prefix = 'artzoo:revealed:' + owner + ':';
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith(prefix)) continue;
      const value = Number(localStorage.getItem(key));
      if (value > 0) seen.set(key.slice(prefix.length), value);
    }
  } catch {
    // Private browsing can restrict access to storage.
  }
  return seen;
}

export function canReviewTicket(row: LotteryView, seen: number | undefined, now: number) {
  return participated(row) && !!seen && (!!row.mine.prize || now - seen < 7 * 86400000);
}
