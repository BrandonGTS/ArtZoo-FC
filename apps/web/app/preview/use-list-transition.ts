'use client';

import { useEffect, useEffectEvent, useState } from 'react';
import { sessionInvalid } from './client';

// Restart the grace period on a new selection, never on an unrelated render.
export function useFrameTimeout(selection: unknown, clear: () => void, delay = 220) {
  const expire = useEffectEvent(clear);
  useEffect(() => {
    if (!selection) return;
    const timer = window.setTimeout(expire, delay);
    window.addEventListener(sessionInvalid, expire);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener(sessionInvalid, expire);
    };
  }, [selection, delay]);
}

// For a local tab and its lazily mounted neighbour, keep the local content
// visible until the neighbour reports readiness or the grace period ends.
export function useTabWait(delay?: number) {
  const [waiting, wait] = useState(false);
  useFrameTimeout(waiting, () => wait(false), delay);
  return [waiting, wait] as const;
}

// Capture only on a filter click. Never carry rows across accounts or use
// them for actions while the new result is pending.
export function useListTransition<T extends object>(
  value: T,
  ready: boolean,
  pending: boolean,
  scope = '',
  delay?: number
) {
  const [frame, keep] = useState<{ value: T; scope: string }>();
  if (frame && (!pending || scope !== frame.scope)) keep(undefined);
  useFrameTimeout(frame, () => keep(undefined), delay);
  return {
    display: pending && frame ? frame.value : value,
    holding: !!frame && pending,
    beforeSwitch() {
      if (ready) keep({ value, scope });
      else if (frame) keep({ ...frame });
    }
  };
}

// A published announcement or a confirmed empty label may also revalidate
// when a panel opens. Do not flash the initial loader on a fast refresh.
export function useRefreshFrame<T>(value: T | undefined, loading: boolean) {
  const [last, remember] = useState(value);
  if (last !== value && !loading) remember(value);
  const holding = loading && last !== undefined;
  useFrameTimeout(holding, () => remember(undefined));
  return { display: holding ? last : value, holding };
}
