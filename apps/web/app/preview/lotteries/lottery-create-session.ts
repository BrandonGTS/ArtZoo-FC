import { isMemberId } from '@artzoo/domain';
import { AccountApiError } from '../../../components/account/api';
import { apiRead, apiWrite, errorDetail } from '../client';
import { lotteryUploads, type LotteryDraft, type UploadProgress } from './lottery-create';

type Payload = Awaited<ReturnType<ReturnType<typeof lotteryUploads>>>;
type Attempt = { requestId: string; draft: Payload };
type Receipt = { id: string; revision: number };
type Read = (path: string, signal: AbortSignal) => Promise<Receipt>;
type Send = (path: string, body: object, requestId: string) => Promise<Receipt>;

function valid(receipt: Receipt, creating: boolean) {
  if (
    !receipt ||
    typeof receipt.id !== 'string' ||
    !isMemberId(receipt.id) ||
    !Number.isSafeInteger(receipt.revision) ||
    receipt.revision < 1 ||
    (creating && receipt.revision !== 1)
  )
    throw new AccountApiError({ code: 'SERVICE_UNAVAILABLE', message: '暂时无法核实抽奖发布结果。' });
  return receipt;
}

// The marker is enough to look up a lost response after a reload. Neither the
// claim instructions nor the other form fields belong in browser storage.
export function lotteryPublisher(
  owner: string,
  prepare = lotteryUploads(owner),
  read: Read = apiRead,
  send: Send = apiWrite
) {
  const key = 'astra:lottery-publication:' + owner;
  let published: Receipt | undefined;
  let frozen: Attempt | undefined,
    pending = '',
    busy = false;
  try {
    const id = sessionStorage.getItem(key);
    if (id && isMemberId(id)) pending = id;
  } catch {
    /* Restricted storage: retries still work in the open dialog. */
  }
  function remember(next: string) {
    pending = next;
    try {
      if (next) sessionStorage.setItem(key, next);
      else sessionStorage.removeItem(key);
    } catch {
      /* The in-memory attempt is still authoritative. */
    }
  }
  function finish(receipt: Receipt, creating = false) {
    valid(receipt, creating);
    remember('');
    frozen = undefined;
    published = receipt;
    return receipt;
  }
  async function publish(
    viewer: string,
    signal: AbortSignal,
    input?: LotteryDraft,
    onProgress?: UploadProgress
  ) {
    if (!isMemberId(owner) || viewer !== owner)
      throw new AccountApiError({ code: 'SESSION_CHANGED', message: '账号已切换，请重新打开。' });
    if (busy) throw new AccountApiError({ code: 'CONFLICT', message: '正在核对发布结果。' });
    signal.throwIfAborted();
    if (published) return published;
    busy = true;
    const retry = !!pending;
    try {
      if (retry) {
        try {
          const receipt = await read(
            'lotteries/publication?requestId=' + pending + '&expectedViewer=' + owner,
            signal
          );
          signal.throwIfAborted();
          return finish(receipt);
        } catch (error) {
          signal.throwIfAborted();
          if (errorDetail(error).code !== 'NOT_FOUND' || !frozen) throw error;
        }
      } else {
        if (!input) throw new AccountApiError({ code: 'VALIDATION_ERROR', message: '请先填写抽奖信息。' });
        const draft = await prepare(input, signal, onProgress);
        signal.throwIfAborted();
        if (!frozen || JSON.stringify(draft) !== JSON.stringify(frozen.draft))
          frozen = { requestId: crypto.randomUUID(), draft };
      }
      if (!frozen) throw new AccountApiError({ code: 'NOT_FOUND', message: '暂未查到此前的发布结果。' });
      remember(frozen.requestId);
      try {
        const receipt = await send(
          'lotteries/create',
          { expectedViewer: owner, draft: frozen.draft },
          frozen.requestId
        );
        signal.throwIfAborted();
        return finish(receipt, true);
      } catch (error) {
        signal.throwIfAborted();
        const { code, fieldErrors } = errorDetail(error);
        // A later authentication or quota error says nothing about the earlier commit.
        // A locked validation of an expired schedule does resolve the uncertainty.
        const expired =
          code === 'VALIDATION_ERROR' && ['month', 'drawAt', 'minDays'].some((k) => fieldErrors?.[k]);
        if (
          expired ||
          (!retry &&
            [
              'VALIDATION_ERROR',
              'CONFLICT',
              'FORBIDDEN',
              'NOT_FOUND',
              'RATE_LIMITED',
              'SESSION_CHANGED',
              'UNAUTHENTICATED',
              'ACCOUNT_DISABLED'
            ].includes(code))
        )
          remember('');
        throw error;
      }
    } finally {
      busy = false;
    }
  }
  return {
    publish,
    pending: () => !!pending,
    receiptOnly: () => !!pending && !frozen,
    forget() {
      if (!busy && !frozen) remember('');
    }
  };
}

export function openPublished(id: string, browser: Pick<Window, 'history' | 'dispatchEvent'> = window) {
  if (!isMemberId(id)) return;
  const { history } = browser;
  const { astraDetail, astraList } = history.state ?? {};
  history.replaceState({ astraDetail, astraList }, '', '/lotteries/' + id);
  browser.dispatchEvent(new Event('astra:lotteries-changed'));
}
