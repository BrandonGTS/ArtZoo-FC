'use client';

import { useCallback, useEffect, useRef } from 'react';
import { useAstra } from '../client';
import { activityChanged } from '../activities/activity-client';
import { readStanding, scorePath } from './score-client';

export const scoresChanged = 'astra:scores-change';

export function useReviews(member: string | null = null, admin = false) {
  const request = useAstra(scorePath(member, 'scores'), String(admin) + ':' + member, 30000, readStanding);
  const { refresh: reload } = request;
  const channel = useRef<BroadcastChannel | null>(null);
  const invalidate = useCallback(() => {
    reload();
    window.dispatchEvent(new Event(scoresChanged));
  }, [reload]);
  const refresh = useCallback(() => {
    invalidate();
    channel.current?.postMessage('refresh');
  }, [invalidate]);
  useEffect(() => {
    if (!member) return;
    const controller = new AbortController();
    const options = { signal: controller.signal };
    if (typeof BroadcastChannel !== 'undefined') {
      channel.current = new BroadcastChannel(scoresChanged);
      channel.current.onmessage = invalidate;
    }
    window.addEventListener(activityChanged, refresh, options);
    window.addEventListener('online', invalidate, options);
    document.addEventListener(
      'visibilitychange',
      () => {
        if (document.visibilityState === 'visible') invalidate();
      },
      options
    );
    return () => {
      controller.abort();
      channel.current?.close();
      channel.current = null;
    };
  }, [member, invalidate, refresh]);
  return { ...request, refresh, available: !!request.data, standing: request.data ?? { restricted: false } };
}
