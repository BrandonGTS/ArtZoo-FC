import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState } from 'react';
import { errorDetail } from '../client';
import { mergeReplies, readReplies, type Position, type Thread } from './daily-feed-client';

type Change = {
  viewer: string;
  postId: string;
  replyId?: string;
  action: 'like' | 'remove' | 'publish' | 'refresh';
  source?: string;
};
const eventName = 'astra:daily-change';

// One post can be mounted in a list, a profile and a notification simultaneously.
// Share invalidations only. Each open view reads its own authorized data.
export function dailyChanged(detail: Change) {
  window.dispatchEvent(new CustomEvent(eventName, { detail }));
}
export function useDailyChanges(viewer: string, update: (event: Change) => void) {
  const changed = useEffectEvent(update);
  useEffect(() => {
    function receive(event: Event) {
      const change = (event as CustomEvent<Change>).detail;
      if (change.viewer === viewer) changed(change);
    }
    window.addEventListener(eventName, receive);
    return () => window.removeEventListener(eventName, receive);
  }, [viewer]);
}

type Request = Position & { focus?: boolean };
type Result = { request?: Request; rows?: Thread; error?: string; focus?: string; reset?: boolean };
export function useDailyReplies(
  viewer: string,
  postId: string,
  open: boolean,
  ready: boolean,
  locate?: string
) {
  const source = useId();
  const list = useRef<HTMLUListElement>(null);
  const [request, load] = useState<Request>({ direction: 'locate', cursor: locate, focus: true });
  const [result, display] = useState<Result>({});
  const { rows, error } = result;
  const loading = request !== result.request;
  const [owner, changeOwner] = useState(viewer);
  if (owner !== viewer) {
    changeOwner(viewer);
    load({ direction: 'locate', cursor: locate ?? rows?.items[0]?.id });
  }
  useDailyChanges(viewer, (change) => {
    if (change.postId !== postId || !change.replyId) return;
    const mine = change.action === 'publish' && change.source === source;
    const affected = rows?.items.find((item) => item.id === change.replyId);
    if (change.action === 'like' && !affected) return;
    const cursor =
      mine || change.action === 'like'
        ? change.replyId
        : (locate ?? rows?.items.find((item) => item !== affected)?.id);
    if (change.action === 'remove') display({});
    load({ direction: 'locate', cursor, focus: mine });
  });
  useEffect(() => {
    if (!open || !loading) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function run() {
      try {
        const next = await readReplies(postId, request, signal);
        if (signal.aborted) return;
        const focus =
          request.direction === 'locate'
            ? next.missing
              ? undefined
              : request.cursor
            : request.direction === 'before'
              ? next.items.at(-1)?.id
              : next.items[0]?.id;
        display({
          request,
          rows: mergeReplies(rows, next, request.direction),
          focus: request.focus ? focus : undefined
        });
      } catch (reason) {
        if (signal.aborted) return;
        const { code, message } = errorDetail(reason);
        const reset = [
          'NOT_FOUND',
          'FORBIDDEN',
          'UNAUTHENTICATED',
          'SESSION_CHANGED',
          'ACCOUNT_DISABLED'
        ].includes(code);
        display({ request, rows: reset ? undefined : rows, error: message, reset });
      }
    }
    void run();
    return () => controller.abort();
  }, [postId, open, loading, request, rows]);

  // Network and modal animations can finish in either order. Only the initiating
  // thread moves focus, and only once, after both the list and dialog are ready.
  const moved = useRef<Request>(undefined);
  useLayoutEffect(() => {
    if (!open || !ready || loading || !result.focus || moved.current === request) return;
    const row = list.current?.querySelector<HTMLElement>(
      '[data-reply-id="' + CSS.escape(result.focus) + '"]'
    );
    if (!row) return;
    const frame = requestAnimationFrame(() => {
      moved.current = request;
      row.focus({ preventScroll: true });
      row.scrollIntoView({ block: request.direction === 'locate' ? 'center' : 'nearest' });
      if (request.direction === 'locate' && !matchMedia('(prefers-reduced-motion: reduce)').matches)
        row.animate([{ background: 'var(--wish)' }, { background: 'transparent' }], 1800);
    });
    return () => cancelAnimationFrame(frame);
  }, [ready, open, loading, request, result]);
  function more(direction: 'before' | 'after') {
    const cursor = rows?.items.at(direction === 'before' ? 0 : -1)?.id;
    if (cursor && !loading) load({ direction, cursor, focus: true });
  }
  function retry() {
    load(result.reset ? { direction: 'locate', cursor: locate, focus: true } : { ...request });
  }
  return { source, list, rows, error, loading, more, retry };
}
