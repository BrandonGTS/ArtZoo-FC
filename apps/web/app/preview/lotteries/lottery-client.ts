import { isMemberId, type LotteryView } from '@artzoo/domain';
import { AccountApiError } from '../../../components/account/api';
import { apiRead, apiWrite, errorDetail } from '../client';
import type { PreviewAccess } from '../profile/preview-access';
import { inAudience, type LotteryAction } from './ticket-state';
import { verifiedTicket } from './reveal-client';
import type { DrawRow } from './draw-ui';
import { memberReasonError } from '../management/members';

export type LotteryLookup =
  | { id: string }
  | {
      category: 'ongoing' | 'completed' | 'pending' | 'home';
      q?: string;
      page?: number;
      target?: string;
      pinned?: string[];
    };
type PublicRow = Omit<
  DrawRow,
  'mine' | 'isCreator' | 'canModerate' | 'revision' | 'seen' | 'prizeId' | 'claim'
> & { revision: number };
type Personal = Pick<LotteryView, 'mine' | 'id' | 'isCreator' | 'canModerate'> & {
  entryVersion: number;
  seen?: number;
  prizeId?: string;
  claim?: string;
};
type Page = { page: number; pageSize: number; total: number; totalPages: number; now: number };
type Mine = { pending: number; items: Personal[]; now?: number };
export type TicketRow = PublicRow & Personal;
export type TicketPage = Page & { pending: number; items: TicketRow[] };

export function lotteryPath(lookup: LotteryLookup | undefined, viewer: string) {
  if (!lookup) return null;
  if ('id' in lookup) return isMemberId(lookup.id) ? 'lotteries/detail?id=' + lookup.id : null;
  const { category, q, page, target, pinned } = lookup;
  const query = new URLSearchParams({ category, q: q?.trim() ?? '', page: String(page ?? 1) });
  if (target && isMemberId(target)) query.set('target', target);
  if (category === 'pending') {
    if (!isMemberId(viewer)) return null;
    query.set('expectedViewer', viewer);
    const ids = pinned?.filter(isMemberId);
    if (ids?.length) query.set('pinned', ids.join(','));
  }
  return 'lotteries/page?' + query;
}

const guest: LotteryView['mine'] = {
  gameNickname: '',
  membership: '',
  eligible: false,
  reason: null,
  count: null,
  prize: null,
  state: 'NONE',
  source: null,
  joinedAt: null
};
function unavailable(message = '无法核对抽奖数据，请重试。'): never {
  throw new AccountApiError({ code: 'SERVICE_UNAVAILABLE', message });
}
const count = (n: number) => Number.isSafeInteger(n) && n >= 0;

export async function readTickets(
  viewer: string,
  path: string,
  signal: AbortSignal,
  read = apiRead
): Promise<TicketPage> {
  const detail = path.startsWith('lotteries/detail?');
  const source = await read<PublicRow | (Page & { items: PublicRow[] })>(path, signal);
  const page =
    'items' in source
      ? source
      : {
          items: [source],
          now: Date.parse(source.serverNow),
          page: 1,
          pageSize: 1,
          total: 1,
          totalPages: 1
        };
  const { items, now, total, pageSize, totalPages } = page;
  if (
    detail === 'items' in source ||
    !count(now) ||
    !count(total) ||
    !count(page.page) ||
    page.page < 1 ||
    !count(pageSize) ||
    !pageSize ||
    pageSize > 50 ||
    !count(totalPages) ||
    !Array.isArray(items) ||
    items.length > pageSize
  )
    unavailable();
  const ids = items.map((row) => {
    if (
      !isMemberId(row.id) ||
      !count(row.revision) ||
      row.revision < 1 ||
      !Array.isArray(row.prizes) ||
      !row.prizes.length ||
      !Number.isFinite(Date.parse(row.drawAt)) ||
      !Number.isFinite(Date.parse(row.serverNow)) ||
      (detail && row.id !== new URLSearchParams(path.split('?')[1]).get('id'))
    )
      unavailable();
    return row.id;
  });
  if (new Set(ids).size !== items.length) unavailable();
  if (!isMemberId(viewer)) {
    return {
      ...page,
      pending: 0,
      items: items.map((row) => ({
        ...row,
        creator: { ...row.creator, id: '' },
        claim: undefined,
        prizeId: undefined,
        seen: undefined,
        isCreator: false,
        canModerate: false,
        entryVersion: 0,
        mine: guest
      }))
    };
  }
  // Private data is read for the visible page only. Never guess a user's entry when this request fails.
  signal.throwIfAborted();
  const query = new URLSearchParams({ expectedViewer: viewer });
  if (ids.length) query.set('ids', ids.join(','));
  const mine = await read<Mine>('lotteries/mine?' + query, signal);
  signal.throwIfAborted();
  if (!count(mine?.pending) || !Array.isArray(mine.items)) unavailable();
  const serverTime = mine.now ?? now;
  if (!count(serverTime) || serverTime > 8640000000000000) unavailable();
  const byId = new Map(mine.items.map((item) => [item.id, item]));
  if (byId.size !== mine.items.length) unavailable();
  const rows = items.map((row) => {
    const own = byId.get(row.id);
    if (!own) throw new AccountApiError({ code: 'NOT_FOUND', message: '抽奖信息有变化，请重新加载。' });
    if (
      !count(own.entryVersion) ||
      typeof own.isCreator !== 'boolean' ||
      typeof own.canModerate !== 'boolean' ||
      !own.mine ||
      typeof own.mine.eligible !== 'boolean' ||
      !['ACTIVE', 'NONE', 'WITHDRAWN'].includes(own.mine.state)
    )
      unavailable();
    const { isCreator, canModerate, mine, entryVersion, seen, prizeId, claim } = own;
    return verifiedTicket({
      ...row,
      serverNow: new Date(serverTime).toISOString(),
      isCreator,
      canModerate,
      mine,
      entryVersion,
      seen,
      prizeId,
      claim
    });
  });
  return { ...page, now: serverTime, pending: mine.pending, items: rows };
}

export type Action = LotteryAction | 'moderate';
export type ModerationDraft = { owner: string; id: string; revision: number; reason: string };
export function mayKeepReason(
  draft: ModerationDraft,
  access: PreviewAccess,
  id: string | undefined,
  row: TicketRow | undefined,
  code?: string
) {
  if (!access.signed || !access.superAdmin || access.accountId !== draft.owner || draft.id !== id)
    return false;
  if (code) return ['NETWORK_ERROR', 'SERVICE_UNAVAILABLE', 'RATE_LIMITED'].includes(code);
  return !!row && row.id === id && row.revision === draft.revision && !!row.canModerate && !row.isCreator;
}

export function moderationError(reason: string) {
  return memberReasonError(reason)?.replace('调整原因', '处理原因');
}

export function lotteryCommand(access: PreviewAccess, row: TicketRow, action: Action, reason?: string) {
  const { accountId: expectedViewer } = access;
  const { id, revision, entryVersion, mine } = row;
  if (!access.signed || !isMemberId(expectedViewer) || !isMemberId(id) || !count(revision) || !revision)
    return;
  const base = { id, revision, expectedViewer };
  if (action === 'moderate') {
    if (access.superAdmin && !row.isCreator && row.canModerate && reason && !moderationError(reason))
      return { ...base, confirmed: true, reason: reason.trim() };
    return;
  }
  if (row.state !== 'OPEN' || !(Date.parse(row.serverNow) < Date.parse(row.drawAt))) return;
  if (action === 'cancel') return row.isCreator ? { ...base, confirmed: true } : undefined;
  if (!count(entryVersion)) return;
  if (
    action === 'join' &&
    row.mode === 'MANUAL' &&
    mine.state !== 'ACTIVE' &&
    mine.eligible &&
    inAudience(row) &&
    access.canEnterLottery(row.audience)
  )
    return { ...base, entryVersion };
  if (action === 'leave' && mine.state === 'ACTIVE') return { ...base, entryVersion };
}

type Receipt = { id: string; revision: number; entryVersion?: number; state?: string };
export function lotteryWriter(owner: string, write = apiWrite<Receipt>) {
  let sending = false;
  let attempt: { key: string; requestId: string } | undefined;
  let last = '';
  return async (access: PreviewAccess, row: TicketRow, action: Action, reason?: string) => {
    const body = lotteryCommand(access, row, action, reason);
    const key = action + JSON.stringify(body);
    if (sending || owner !== access.accountId || !body || last === key)
      throw new AccountApiError({ code: 'CONFLICT', message: '抽奖状态已变化，请重新核对。' });
    if (attempt?.key !== key) attempt = { key, requestId: crypto.randomUUID() };
    sending = true;
    try {
      const receipt = await write('lotteries/' + action, body, attempt.requestId);
      const entry = action === 'join' || action === 'leave';
      if (
        receipt?.id !== row.id ||
        receipt.revision !== row.revision + (entry ? 0 : 1) ||
        (entry &&
          (receipt.entryVersion !== row.entryVersion + 1 ||
            receipt.state !== (action === 'join' ? 'ACTIVE' : 'WITHDRAWN')))
      )
        unavailable('暂时无法确认操作结果，请重试。');
      last = key;
      attempt = undefined;
      return receipt;
    } catch (error) {
      if (['CONFLICT', 'NOT_FOUND', 'SESSION_CHANGED'].includes(errorDetail(error).code)) attempt = undefined;
      throw error;
    } finally {
      sending = false;
    }
  };
}
