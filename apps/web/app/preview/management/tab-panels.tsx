'use client';

import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useFrameTimeout } from '../use-list-transition';

const Panel = createContext<(() => void) | 'leaving' | null>(null);

export function useLeavingPanel() {
  return useContext(Panel) === 'leaving';
}

// A nested list signals its closest waiting panel when it can show rows,
// an empty state or a failure. Initial visits show their loader immediately.
export function usePanelReady(pending: boolean) {
  const finish = useContext(Panel);
  useLayoutEffect(() => {
    if (!pending && typeof finish === 'function') finish();
  }, [pending, finish]);
}

// Keep the last mounted panel inert only until the destination is ready.
// Children that depend on a URL-scoped query receive it through props.
export default function TabPanels({ activeKey, children }: { activeKey: string; children: ReactNode }) {
  const parent = useContext(Panel);
  // Returning immediately to the outgoing tab must start a new visit.
  // A retired instance (in particular the invite list) never becomes live again.
  const [shown, show] = useState({ key: activeKey, children, slot: 0, retired: false });
  const panelRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const list = panelRef.current?.parentElement;
    if (list?.hasAttribute('data-management-list')) list.scrollTop = 0;
  }, [shown.slot]);
  const switching = shown.retired || shown.key !== activeKey;
  if (!shown.retired && switching) show({ ...shown, retired: true });
  if (!switching && children !== shown.children) show({ ...shown, children });
  const current = { key: activeKey, children, slot: switching ? 1 - shown.slot : shown.slot, retired: false };
  const finish = () => show(current);
  useFrameTimeout(switching && activeKey, finish);
  return (switching ? [shown, current] : [current]).map((panel) => {
    const previous = panel !== current;
    const status = previous || parent === 'leaving' ? 'leaving' : switching ? finish : parent;
    const id = panel.slot + ':' + panel.key;
    return (
      <div
        key={id}
        ref={previous ? undefined : panelRef}
        hidden={switching && !previous}
        inert={previous}
        aria-busy={previous}
      >
        <Panel.Provider value={status}>{panel.children}</Panel.Provider>
      </div>
    );
  });
}
