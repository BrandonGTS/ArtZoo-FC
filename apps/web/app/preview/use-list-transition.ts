'use client';

import { useEffect, useState } from 'react';
import { sessionInvalid } from './client';

// Only the signed-in viewer's keyed screen owns this frame. Capture it on a
// filter click, never on a refresh. The old rows must be inert until replaced.
export function useListTransition<T extends object>(value: T, ready: boolean, pending: boolean) {
  const [frame, keep] = useState<T>();
  if (frame && !pending) keep(undefined);
  useEffect(() => {
    if (!frame) return;
    const clear = () => keep(undefined);
    const timer = window.setTimeout(clear, 220);
    window.addEventListener(sessionInvalid, clear);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener(sessionInvalid, clear);
    };
  }, [frame]);
  return {
    display: pending && frame ? frame : value,
    holding: !!frame && pending,
    beforeSwitch() {
      if (ready) keep(value);
    }
  };
}
