import { isMemberId } from '@artzoo/domain';
import { AccountApiError } from '../../../components/account/api';
import { apiRead, apiWrite, errorDetail } from '../client';
import { personalDraw, type DrawRow } from './draw-ui';
import { canReviewTicket } from './ticket-state';

type Receipt = {
  id: string;
  reviewable: boolean;
  seen?: number;
  prize?: string;
  prizeId?: string;
  claim?: string;
};

function invalid(): never {
  throw new AccountApiError({ code: 'SERVICE_UNAVAILABLE', message: '无法核对揭晓结果，请重试。' });
}

export function prizeFor(row: DrawRow, signed: boolean) {
  const draw = personalDraw(row, signed);
  if (!draw.prize || !row.prizeId) return;
  return row.prizes.find((item) => item.id === row.prizeId && item.name === draw.prize);
}

export function canViewDraw(row: DrawRow, signed: boolean) {
  const draw = personalDraw(row, signed);
  return !!draw.sealed || (!!draw.revealed && canReviewTicket(row, row.seen, Date.parse(row.serverNow)));
}

// Only attach a prize to the exact public prize id. Two prizes may share a name.
// A missing reveal timestamp is never evidence of winning or losing.
export function verifiedTicket<T extends DrawRow>(row: T): T {
  if (row.seen === undefined) {
    return { ...row, prizeId: undefined, claim: undefined, mine: { ...row.mine, prize: null } };
  }
  const outcome = personalDraw(row, true);
  if (!outcome.revealed) invalid();
  if (!outcome.prize) {
    if (row.prizeId !== undefined || row.claim !== undefined) invalid();
  } else if (
    !row.prizeId ||
    !isMemberId(row.prizeId) ||
    !prizeFor(row, true) ||
    typeof row.claim !== 'string'
  ) {
    invalid();
  }
  return row;
}

function confirmed(row: DrawRow, ticket: Receipt) {
  if (
    ticket?.id !== row.id ||
    !ticket.seen ||
    !Number.isSafeInteger(ticket.seen) ||
    typeof ticket.reviewable !== 'boolean'
  )
    invalid();
  const time = Math.max(Date.parse(row.serverNow), ticket.seen);
  if (!Number.isFinite(time) || time > 8640000000000000) invalid();
  const fresh = verifiedTicket({
    ...row,
    serverNow: new Date(time).toISOString(),
    seen: ticket.seen,
    claim: ticket.claim,
    prizeId: ticket.prizeId,
    mine: { ...row.mine, prize: ticket.prize ?? null }
  });
  if (!ticket.reviewable) {
    if (fresh.mine.prize) invalid();
    return;
  }
  return fresh;
}

export async function revealTicket(
  row: DrawRow,
  expectedViewer: string,
  signal: AbortSignal,
  write = apiWrite<Receipt>,
  read = apiRead<Receipt>
) {
  signal.throwIfAborted();
  if (
    !isMemberId(expectedViewer) ||
    !isMemberId(row.id) ||
    !personalDraw(row, true).sealed ||
    row.seen !== undefined
  )
    throw new AccountApiError({ code: 'CONFLICT', message: '奖券状态已变化，请重新查看。' });
  const id = row.id;
  try {
    const receipt = await write('lotteries/reveal', { id, expectedViewer });
    signal.throwIfAborted();
    return confirmed(row, receipt);
  } catch (error) {
    signal.throwIfAborted();
    if (!['NETWORK_ERROR', 'SERVICE_UNAVAILABLE'].includes(errorDetail(error).code)) throw error;
    // A lost response can follow a committed reveal. Reconcile without a second write.
    const receipt = await read('lotteries/ticket?' + new URLSearchParams({ id, expectedViewer }), signal);
    signal.throwIfAborted();
    if (!receipt?.seen) throw error;
    return confirmed(row, receipt);
  }
}

// The URL for a refresh can include just-opened tickets without changing the
// list's React identity. Only these opaque draw ids live for this tab visit.
export function ticketPins() {
  const ids = new Set<string>();
  return {
    pin(id: string) {
      if (!isMemberId(id)) return;
      ids.delete(id);
      ids.add(id);
      if (ids.size > 200) ids.delete(ids.values().next().value!);
    },
    clear() {
      ids.clear();
    },
    path(path: string) {
      if (!ids.size || !path.startsWith('lotteries/page?')) return path;
      const query = new URLSearchParams(path.split('?')[1]);
      if (query.get('category') !== 'pending') return path;
      query.set('pinned', [...ids].join(','));
      return 'lotteries/page?' + query;
    }
  };
}

export function scratchEnough(pixels: Uint8ClampedArray) {
  let cleared = 0;
  for (let i = 3; i < pixels.length; i += 16) if (pixels[i] === 0) cleared++;
  return pixels.length > 0 && cleared >= (pixels.length / 16) * 0.7;
}
