import { usePathname } from 'next/navigation';
import { useCallback, useContext, useLayoutEffect, useState } from 'react';
import { ListVisit, useListState } from '../list-history';
import { usePreviewAccount } from '../profile/preview-account';
import {
  restoreHome,
  screenSelector,
  homeIndex,
  homeReturn,
  rememberHome,
  type HomeArea,
  type HomeTarget,
  type Spot
} from './home-position';

export function useHomeItem(area: 'event' | 'photo', ids: readonly string[]) {
  const [spot, save] = useListState<Spot | undefined>('home:' + area, undefined);
  const index = homeIndex(ids, spot);
  const id = ids[index];
  // A failed read has no ids. Keep only the previous locator for the next successful read.
  if (id && (spot?.id !== id || spot.index !== index)) save({ id, index });
  const select = useCallback(
    (index: number) => {
      const id = ids[index];
      if (id) save((old) => (old?.id === id && old.index === index ? old : { id, index }));
    },
    [ids, save]
  );
  return { index, select };
}

export function useHomeFocus(area: HomeArea, ready: boolean) {
  const visit = useContext(ListVisit);
  const { viewerId } = usePreviewAccount();
  const path = usePathname();
  const [, request] = useState<ReturnType<typeof homeReturn>>();
  const origin = path === '/' ? homeReturn(visit, viewerId, area) : undefined;
  useLayoutEffect(() => {
    if (!origin || !ready) return;
    const frame = requestAnimationFrame(() => restoreHome(visit, viewerId, area, origin, document));
    return () => cancelAnimationFrame(frame);
  }, [area, origin, ready, viewerId, visit]);
  function leaving(target: HomeTarget = area) {
    const screen = document.querySelector<HTMLElement>(screenSelector);
    if (screen && location.pathname === '/') return rememberHome(visit, viewerId, target, screen.scrollTop);
  }
  function retry(refresh: () => void) {
    request(leaving());
    refresh();
  }
  return { leaving, retry };
}
