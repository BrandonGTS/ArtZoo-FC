import { isMemberId as isUuid } from '@artzoo/domain';
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { errorDetail, useAstra } from '../client';
import { useInbox, usePreviewAccount } from '../profile/preview-account';
import { usePreviewIdentity } from '../profile/preview-identity';
import { interestWriter, readWish, removeFromWish, type Removal } from './wish-discussion-client';
import { wishChanged, type Wish } from './wish-session';

export type DetailProps = {
  id: string;
  replyId?: string;
  backLabel: string;
  onClose(): void;
  onChange?(next: Wish | null): void;
  onRead?(next: Wish | null): void;
  ready?: boolean;
};

export function useWishDetail(
  { id, onChange, onRead, onClose }: DetailProps,
  fail: (message: string) => void
) {
  const { viewerId } = usePreviewAccount();
  const { ready } = usePreviewIdentity();
  const { refresh: refreshInbox } = useInbox();
  const { data, loading, error, code, refresh } = useAstra(
    ready && isUuid(id) ? 'wishes/detail?id=' + id : null,
    viewerId,
    0,
    readWish
  );
  const [stamp, update] = useState<{ base: Wish; next: Wish }>();
  const [removed, remove] = useState(false);
  const [busy, block] = useState(false);
  const [write] = useState(interestWriter);
  const live = useRef(false);
  const sending = useRef(false);
  const ownEvent = useRef<Event>(undefined);
  const [revision, recheck] = useState(0);
  const missing = removed || !isUuid(id) || code === 'NOT_FOUND';
  const wish = missing ? undefined : stamp && stamp.base === data ? stamp.next : data;
  const read = useEffectEvent((next: Wish | null) => {
    onRead?.(next);
    onChange?.(next);
  });
  useEffect(() => {
    if (wish) read(wish);
    else if (missing && !removed) read(null);
  }, [wish, missing, removed]);
  useLayoutEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  useEffect(() => {
    const invalidate = (event: Event) => {
      if (event === ownEvent.current) return;
      refresh();
      recheck((value) => value + 1);
    };
    const controller = new AbortController();
    const options = { signal: controller.signal };
    window.addEventListener(wishChanged, invalidate, options);
    // Cancelling an activity draft can reveal a paper that stayed mounted.
    // Recheck it even when no successful write emitted a change event.
    window.addEventListener(
      'popstate',
      () => {
        if (location.pathname === '/wishes/' + id) refresh();
      },
      options
    );
    window.addEventListener('online', refresh, options);
    document.addEventListener(
      'visibilitychange',
      () => {
        if (document.visibilityState === 'visible') refresh();
      },
      options
    );
    return () => controller.abort();
  }, [refresh, id]);
  // Other mounted views (including profiles behind a notification) reread
  // their own data. The event carries neither a post nor account information.
  function changed() {
    const event = new Event(wishChanged);
    ownEvent.current = event;
    window.dispatchEvent(event);
    ownEvent.current = undefined;
  }
  function rejected(reason: unknown) {
    const { code, message } = errorDetail(reason);
    if (!live.current) return;
    fail(message);
    if (['CONFLICT', 'FORBIDDEN', 'NOT_FOUND'].includes(code)) {
      refresh();
      return true;
    }
  }
  async function interest() {
    if (!data || !wish || wish.mine || sending.current) return;
    sending.current = true;
    block(true);
    try {
      const { interested, count } = await write(id, !wish.interested);
      if (live.current) {
        update({ base: data, next: { ...wish, interested, count } });
        if (interested) refreshInbox();
      }
      changed();
    } catch (reason) {
      rejected(reason);
    } finally {
      sending.current = false;
      block(false);
    }
  }
  async function erase(target: Removal, afterReply: () => void) {
    if (sending.current || !wish) return false;
    sending.current = true;
    block(true);
    try {
      await removeFromWish(target);
      if (live.current) {
        refreshInbox();
        if (target.replyId) afterReply();
        else {
          remove(true);
          onChange?.(null);
          onClose();
        }
      }
      changed();
      return true;
    } catch (reason) {
      const stale = rejected(reason);
      if (stale && target.replyId) afterReply();
      return !!stale;
    } finally {
      sending.current = false;
      block(false);
    }
  }
  return {
    wish,
    missing,
    loading: !ready || loading,
    error,
    refresh,
    interest,
    busy,
    touched: !!stamp,
    revision,
    erase,
    changed
  };
}
