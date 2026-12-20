'use client';
import { useEffect, useMemo, useState } from 'react';
import type { PreviewActivity } from './activities-preview-data';
import { nextActivityRefresh } from './registration-rules';
import { useAstra } from '../client';
import { usePreviewAccount } from '../profile/preview-account';

export const activityChanged = 'astra:activity-change';
export type Published = {
  id: string;
  scheduleVersion: number;
  startsAt: string;
  ids: string[];
  seriesId?: string;
  albumId?: string;
  wishId?: string;
  wishVersion?: number;
};
export function useActivityRead<T>(path: string | null, interval = 30000) {
  const { access } = usePreviewAccount();
  const query =
    path && access.signed
      ? path + (path.includes('?') ? '&' : '?') + 'expectedViewer=' + encodeURIComponent(access.accountId)
      : path;
  const result = useAstra<T>(query, access.accountId + ':' + access.canHost, interval);
  const { refresh } = result;
  useEffect(() => {
    if (!path) return;
    const options = new AbortController();
    const signal = options.signal;
    function resume() {
      if (document.visibilityState === 'visible') refresh();
    }
    window.addEventListener(activityChanged, refresh, { signal });
    window.addEventListener('online', refresh, { signal });
    document.addEventListener('visibilitychange', resume, { signal });
    return () => options.abort();
  }, [path, refresh]);
  return result;
}

export function useActivityBoundary(items?: readonly PreviewActivity[], refresh?: () => void) {
  useEffect(() => {
    if (!items?.length) return;
    const now = Date.now();
    const next = nextActivityRefresh(items, now);
    if (!next || next - now > 2147483647) return;
    const timer = window.setTimeout(() => {
      if (refresh) refresh();
      else window.dispatchEvent(new Event(activityChanged));
    }, next - now);
    return () => window.clearTimeout(timer);
  }, [items, refresh]);
}

// A transient polling failure should not discard an open appeal. A change of
// viewer, host privileges, target or permissions must clear the snapshot.
export function useActivityDetail(path: string | null) {
  const { access } = usePreviewAccount();
  const request = useActivityRead<PreviewActivity>(path);
  const key = access.accountId + ':' + access.canHost + ':' + path;
  const [last, remember] = useState<{ key: string; activity: PreviewActivity }>();
  const temporary = ['NETWORK_ERROR', 'SERVICE_UNAVAILABLE', 'RATE_LIMITED'].includes(request.code ?? '');
  if (request.data && (key !== last?.key || request.data !== last.activity))
    remember({ key, activity: request.data });
  else if (!request.data && last && (key !== last.key || !temporary)) remember(undefined);
  const data = request.data ?? (last?.key === key && temporary ? last.activity : undefined);
  const watching = useMemo(() => (data ? [data] : undefined), [data]);
  useActivityBoundary(watching);
  const stale = request.error && data ? { message: request.error, retry: request.refresh } : undefined;
  return { ...request, data, stale };
}
