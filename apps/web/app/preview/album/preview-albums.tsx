'use client';
import { practice } from '../help/practice';

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { homeOverlay } from '../list-navigation';
import { usePathname } from 'next/navigation';
import { useFeedbackMessage } from '../../../components/use-feedback-message';
import { apiRead, apiWrite, errorDetail, useAstra } from '../client';
import { usePreviewAccount } from '../profile/preview-account';
import { albumChanged } from './album-preview-data';
import { activityChanged } from '../activities/activity-client';
import {
  createFeatureWriter,
  validFeatured,
  type Featured,
  type FeaturedSlide,
  type SetFeatured
} from './featured';

type Catalog = {
  slides: FeaturedSlide[];
  feature?: SetFeatured;
  loading: boolean;
  error?: string;
  refresh(): void;
  revalidate(): void;
  scope: string;
};
const Albums = createContext<Catalog | null>(null);

async function readFeatured(path: string, signal: AbortSignal) {
  const result = await apiRead<Featured>(path, signal);
  if (!practice && !validFeatured(result)) throw new Error('精选照片暂时无法显示。');
  return result;
}

export function PreviewAlbums({ children }: { children: ReactNode }) {
  const { access } = usePreviewAccount();
  const path = usePathname();
  const enabled =
    path === '/' ||
    homeOverlay(path) ||
    path === '/login' ||
    path.startsWith('/invite/') ||
    (access.admin && (path === '/album' || path.startsWith('/album/')));
  const { contextHolder, notify } = useFeedbackMessage();
  const [epoch, advance] = useState(0);
  const invalidate = useCallback(() => advance((value) => value + 1), []);
  const [last, remember] = useState(enabled);
  if (enabled !== last) {
    remember(enabled);
    advance((value) => value + 1);
  }
  // The home feed is public. Hydrating the session must not fetch the same carousel a second time.
  const scope = 'featured:' + epoch;
  const { data, loading, error, refresh } = useAstra<Featured>(
    enabled ? 'albums/featured' : null,
    scope,
    30000,
    readFeatured
  );
  const [send] = useState(() =>
    createFeatureWriter((body, id) => apiWrite<{ version: number }>('albums/feature', body, id))
  );
  const [saving, mark] = useState(false);
  const local = useRef<Event | null>(null);

  useEffect(() => {
    const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(albumChanged) : null;
    // Other tabs receive no album identifiers or image URLs, only an invalidation.
    if (channel) channel.onmessage = invalidate;
    function changed(event: Event) {
      if (event === local.current) refresh();
      else invalidate();
      channel?.postMessage('refresh');
    }
    function visible() {
      if (document.visibilityState === 'visible') invalidate();
    }
    function restored(event: PageTransitionEvent) {
      if (event.persisted) invalidate();
    }
    window.addEventListener(albumChanged, changed);
    window.addEventListener(activityChanged, changed);
    window.addEventListener('online', invalidate);
    window.addEventListener('pageshow', restored);
    document.addEventListener('visibilitychange', visible);
    return () => {
      channel?.close();
      window.removeEventListener(albumChanged, changed);
      window.removeEventListener(activityChanged, changed);
      window.removeEventListener('online', invalidate);
      window.removeEventListener('pageshow', restored);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [invalidate, refresh]);

  const feature: SetFeatured = async (ref, action) => {
    if (!data || !access.admin || loading || saving) return false;
    mark(true);
    try {
      if (!(await send(data, ref, action))) return false;
      local.current = new Event(albumChanged);
      window.dispatchEvent(local.current);
      local.current = null;
      return true;
    } catch (cause) {
      const { code, message } = errorDetail(cause);
      if (
        [
          'CONFLICT',
          'NOT_FOUND',
          'FORBIDDEN',
          'UNAUTHENTICATED',
          'SESSION_CHANGED',
          'ACCOUNT_DISABLED'
        ].includes(code)
      )
        invalidate();
      notify('error', code === 'CONFLICT' ? '精选照片已变动，正在重新读取，请确认后重试。' : message);
      return false;
    } finally {
      mark(false);
    }
  };
  const catalog: Catalog = {
    scope,
    slides: data?.items ?? [],
    loading: loading || saving,
    error,
    refresh: invalidate,
    revalidate: refresh,
    feature: access.admin && data ? feature : undefined
  };
  return (
    <Albums.Provider value={catalog}>
      {contextHolder}
      {children}
    </Albums.Provider>
  );
}

export function usePreviewAlbums() {
  return useContext(Albums)!;
}
