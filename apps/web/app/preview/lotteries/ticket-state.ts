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

// A draft image has only been read on this device. It must not be posted to an old media route.
export function displayPrizeImage(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^data:image\/(?:png|jpeg|gif|webp|avif|bmp|tiff);base64,[a-zA-Z0-9+/=]+$/.test(value)
  );
}

export function canReviewTicket(row: LotteryView, seen: number | undefined, now: number) {
  return participated(row) && !!seen && (!!row.mine.prize || now - seen < 7 * 86400000);
}
