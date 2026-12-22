'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { errorDetail, sessionInvalid, useAstra } from '../client';
import { usePreviewIdentity } from '../profile/preview-identity';
import { useInbox, usePreviewAccount } from '../profile/preview-account';
import { useOffline } from '../use-offline';
import { scorePath, scoreWriter } from './score-client';
import { scoresChanged } from './use-reviews';

export function useScoreData<T>(
  path: string | null,
  read: (path: string, signal: AbortSignal) => Promise<T>,
  live = true
) {
  const { access, role } = usePreviewAccount();
  const { refresh: verify } = usePreviewIdentity();
  const [blocked, deny] = useState(false);
  const enabled = path && access.signed && !blocked ? scorePath(access.accountId, path) : null;
  // Never revive a private list from a previous tab visit or permission check.
  const [visit, setVisit] = useState({ enabled, revision: 0 });
  if (visit.enabled !== enabled) setVisit({ enabled, revision: visit.revision + 1 });
  const query = useAstra(enabled, access.accountId + ':' + visit.revision, live ? 60000 : 0, read);
  const { refresh } = query;
  useEffect(() => {
    if (!enabled) return;
    const hide = () => deny(true);
    window.addEventListener(sessionInvalid, hide);
    if (live) window.addEventListener(scoresChanged, refresh);
    return () => {
      window.removeEventListener(sessionInvalid, hide);
      window.removeEventListener(scoresChanged, refresh);
    };
  }, [enabled, live, refresh]);
  async function retry() {
    if (!blocked) return refresh();
    const current = await verify();
    if (current?.id === access.accountId && current.role === role) deny(false);
  }
  return {
    ...query,
    blocked,
    refresh: retry,
    error: blocked ? '暂时无法确认查看权限，请重试。' : query.error
  };
}

export function useScoreAction() {
  const { access, reviews } = usePreviewAccount();
  const inbox = useInbox();
  const [send] = useState(() => scoreWriter(access.accountId));
  const [error, report] = useState('');
  const [busy, mark] = useState(false);
  const offline = useOffline();
  const active = useRef<AbortController>(undefined);
  useLayoutEffect(() => () => active.current?.abort(), [access.accountId]);
  async function run(command: Parameters<typeof send>[1]) {
    if (active.current || offline || !access.signed || ('review' in command && !access.admin)) return;
    const controller = new AbortController();
    active.current = controller;
    mark(true);
    report('');
    try {
      await send(access.accountId, command);
      if (controller.signal.aborted) return;
      reviews.refresh();
      inbox.refresh();
      return 'ok';
    } catch (cause) {
      if (controller.signal.aborted) return;
      const { code, message } = errorDetail(cause);
      report(message);
      if (
        [
          'CONFLICT',
          'NOT_FOUND',
          'FORBIDDEN',
          'SESSION_CHANGED',
          'ACCOUNT_DISABLED',
          'UNAUTHENTICATED'
        ].includes(code)
      ) {
        reviews.refresh();
        return 'stale';
      }
    } finally {
      if (!controller.signal.aborted) mark(false);
      active.current = undefined;
    }
  }
  return {
    run,
    busy,
    error: offline ? '网络已断开，请联网后重试。' : error,
    clear: () => report(''),
    offline
  };
}
