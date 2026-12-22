'use client';

import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useActivityRead, useActivityBoundary } from '../activities/activity-client';
import { usePreviewAccount } from '../profile/preview-account';
import {
  personalActivityFocus,
  personalActivityPage,
  personalActivityPath,
  type MinePage
} from './activity-list';

type Origin = 'mine' | 'profile' | 'embedded';
type Visit = { token: string; account: string; origin: Origin; id: string; index: number };
// Going back from an editor remounts this view. Only put an opaque marker in history.
// The original list snapshot is local to the mounted, signed-in component.
const visits = new Map<string, Visit>();
function currentVisit(origin: Origin, account: string) {
  if (typeof window === 'undefined') return;
  const visit = visits.get(history.state?.astraPersonal);
  if (visit?.account === account && visit.origin === origin) return visit;
}

export function usePersonalActivities(
  container: RefObject<HTMLElement | null>,
  origin: Origin,
  past = false,
  category = '全部',
  requested = 1
) {
  const { access } = usePreviewAccount();
  const account = access.accountId;
  const request = useActivityRead<MinePage>(
    access.signed ? personalActivityPath(past, category, requested) : null
  );
  const [visit, select] = useState<(Visit & { original?: MinePage }) | undefined>(() =>
    currentVisit(origin, account)
  );
  const selected = visit?.account === account && access.signed ? visit : undefined;
  const { data, loading } = request;
  useActivityBoundary(data?.items, request.refresh);
  const list = data && personalActivityPage(data, selected);
  const back = useRef<Visit | undefined>(undefined);

  useEffect(() => {
    const sync = () => select(currentVisit(origin, account));
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, [origin, account]);

  useLayoutEffect(() => {
    if (selected) {
      back.current = selected;
      return;
    }
    const target = back.current;
    if (!target || target.account !== account || loading || (data && data.page !== requested)) return;
    const parent = container.current;
    if (!parent) return;
    const buttons = Array.from(parent.querySelectorAll<HTMLButtonElement>('[data-personal-activity]'));
    const trigger =
      personalActivityFocus(buttons, target.id, target.index) ??
      parent.querySelector<HTMLElement>('[data-activity-fallback]');
    if (!trigger) return;
    // A clamped page can remount its rows and restore their scroll position in
    // this same layout pass. Let that finish before revealing the new trigger.
    const frame = requestAnimationFrame(() => {
      back.current = undefined;
      if (!trigger.isConnected) return;
      if (document.activeElement !== document.body && document.activeElement !== trigger) return;
      trigger.focus({ preventScroll: true });
      trigger.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    });
    return () => cancelAnimationFrame(frame);
  }, [account, selected, container, loading, data, requested]);

  function open(id: string) {
    const index = data?.items.findIndex((row) => row.id === id) ?? -1;
    if (!data || index < 0 || selected) return;
    const token = crypto.randomUUID();
    const next = { token, origin, account, id, index };
    if (visits.size >= 50) visits.delete(visits.keys().next().value!);
    visits.set(token, next);
    const screen = container.current?.closest<HTMLElement>('[data-preview-page]');
    history.pushState(
      {
        astraList: history.state?.astraList,
        astraAuthors: history.state?.astraAuthors,
        astraProfileScroll: origin === 'profile' ? (screen?.scrollTop ?? 0) : undefined,
        astraPersonal: token
      },
      '',
      location.href
    );
    select({ ...next, original: data });
  }

  function close() {
    if (selected && history.state?.astraPersonal === selected.token) history.back();
  }

  return {
    list,
    loading,
    error: request.error,
    refresh: request.refresh,
    open,
    close,
    selectedId: selected?.id
  };
}
