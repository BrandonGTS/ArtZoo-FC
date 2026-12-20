'use client';
import { useEffect } from 'react';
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
  const result = useAstra<T>(path, access.accountId, interval);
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
