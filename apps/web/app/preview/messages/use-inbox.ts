import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useFeedbackMessage, FEEDBACK_DURATION_SECONDS } from '../../../components/use-feedback-message';
import { errorDetail, useAstra } from '../client';
import { useInboxClock } from '../contact/use-preview-contacts';
import { useOffline } from '../use-offline';
import {
  createGreetingWriter,
  currentGreeting,
  staleGreeting,
  type Greeting
} from '../profile/greeting-client';
import { initialView, type Notice, type Status } from './inbox';
import {
  applyChange,
  inboxPath,
  openNotice,
  readAllChange,
  readInbox,
  type InboxChange
} from './inbox-client';

export function useInboxState(accountId: string, logged: boolean) {
  const feedback = useFeedbackMessage();
  const offline = useOffline();
  const now = useInboxClock(logged);
  const [view, select] = useState(initialView);
  const [selected, pick] = useState<Notice>();
  const [writeGreeting] = useState(createGreetingWriter);
  const notice = useSearchParams().get('notice');
  const pin = view.only ? (notice ?? selected?.id) : undefined;
  // Pinning changes the server query, not the page key. Keep the scroll container
  // and row buttons mounted while the opened message is marked and refreshed.
  const load = useCallback((path: string, signal: AbortSignal) => readInbox(path, signal, pin), [pin]);
  const { data, error, code, loading, refresh } = useAstra(
    logged ? inboxPath(view) : null,
    accountId,
    30000,
    load
  );
  const greeting = currentGreeting(data?.rows, selected, code);
  if (selected && !greeting && (data || code)) pick(undefined);
  const [busy, setBusy] = useState(false);
  const [failure, fail] = useState<{ change: InboxChange; requestId: string; message: string }>();
  const owner = useRef<string>(null);
  const writing = useRef(false);
  const clearUndo = useRef<() => void>(null);

  useLayoutEffect(() => {
    owner.current = accountId;
    return () => {
      owner.current = null;
      clearUndo.current?.();
    };
  }, [accountId]);
  useEffect(() => {
    if (!logged) return;
    window.addEventListener('online', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      window.removeEventListener('online', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [logged, refresh]);

  function offerUndo(id: string, count: number) {
    clearUndo.current?.();
    const expires = Date.now() + 30000;
    const hide = feedback.notify('success', '已将 ' + count + ' 条消息标为已读', {
      label: '撤销',
      onClick: () => {
        void submit({ kind: 'undo', body: { id } });
      }
    });
    function dismiss() {
      if (Date.now() < expires && document.activeElement?.closest('.ant-message-notice')) {
        timer = window.setTimeout(dismiss, 500);
        return;
      }
      clearUndo.current?.();
    }
    let timer = window.setTimeout(dismiss, FEEDBACK_DURATION_SECONDS * 1000);
    clearUndo.current = () => {
      window.clearTimeout(timer);
      clearUndo.current = null;
      hide();
    };
  }

  async function submit(change: InboxChange, requestId: string = crypto.randomUUID()) {
    if (!logged || owner.current !== accountId || writing.current) return false;
    writing.current = true;
    setBusy(true);
    fail(undefined);
    if (change.kind === 'undo') clearUndo.current?.();
    try {
      if (!navigator.onLine) {
        fail({ change, requestId, message: '网络已断开，请联网后重试。' });
        return false;
      }
      const batch = await applyChange(change, requestId);
      if (owner.current !== accountId) return false;
      if (batch?.changed) offerUndo(batch.id, batch.changed);
      refresh();
      return true;
    } catch (e) {
      if (owner.current !== accountId) return false;
      const { message, code } = errorDetail(e);
      if (code === 'NOT_FOUND' || code === 'CONFLICT') {
        feedback.notify('warning', message);
        refresh();
      } else {
        fail({ change, requestId, message });
      }
      return false;
    } finally {
      if (owner.current === accountId) {
        writing.current = false;
        setBusy(false);
      }
    }
  }

  function mark(id: string, status: Status = 'read') {
    const next: InboxChange = { kind: 'mark', body: { id, status } };
    const retry = failure?.change;
    return submit(
      next,
      retry?.kind === 'mark' && retry.body.id === id && retry.body.status === status
        ? failure?.requestId
        : undefined
    );
  }

  async function respond(item: Notice, sticker: Greeting) {
    if (!item.canRespond || !item.subjectId || owner.current !== accountId)
      throw new Error('Unavailable greeting');
    try {
      await writeGreeting({ id: item.subjectId }, sticker);
      if (owner.current !== accountId) return;
      if (failure?.change.kind === 'mark' && failure.change.body.id === item.id) fail(undefined);
      refresh();
    } catch (error) {
      if (owner.current === accountId && staleGreeting(error)) refresh();
      throw error;
    }
  }

  function open(item: Notice, fromBell = false) {
    if (busy) return;
    if (item.target) openNotice(item.id, fromBell);
    else if (item.fresh) void mark(item.id);
  }
  function readAll(global = false) {
    if (!data || offline || busy || !(global ? data.unread : data.scopeUnread)) return;
    void submit(readAllChange(data, global ? initialView : view));
  }

  return {
    view,
    select,
    greeting,
    pick,
    respond,
    code,
    now,
    data,
    refresh,
    error,
    offline,
    loading,
    busy,
    mark,
    open,
    readAll,
    feedback,
    hasUnread: !!data?.unread,
    rows: data?.rows.filter((row) => !view.only || row.fresh || row.id === pin) ?? [],
    failure: failure?.message,
    retry: () => failure && submit(failure.change, failure.requestId),
    dismiss: () => fail(undefined)
  };
}
