'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { createContext, useContext, useState, type ReactNode } from 'react';

export type Member = 'owner' | 'guest';
export type Viewer = Member | 'anonymous';

function useIdentity() {
  const path = usePathname();
  const params = useSearchParams();
  const [logged, setLogged] = useState(true);
  const [active, setActive] = useState<Member>('owner');
  // Only a profile URL selects a demo identity. Keep it when following ordinary links.
  const visiting = path === '/preview/profile' && params.get('visitor') === '1';
  const member =
    path !== '/preview/profile' ? active : visiting || params.get('member') === 'guest' ? 'guest' : 'owner';
  if (member !== active) setActive(member);
  const viewer: Viewer = logged ? member : 'anonymous';
  const profile: Member = visiting ? 'owner' : member;
  const home = member === 'guest' ? '/preview/profile?member=guest' : '/preview/profile';
  return { logged, setLogged, member, viewer, profile, home, visiting };
}

const Identity = createContext<ReturnType<typeof useIdentity> | null>(null);
export function PreviewIdentityProvider({ children }: { children: ReactNode }) {
  return <Identity.Provider value={useIdentity()}>{children}</Identity.Provider>;
}
export function usePreviewIdentity() {
  return useContext(Identity)!;
}

// Preserve each demo member's edits across changes of perspective, only within this preview.
export function useViewerState<T>(initial: () => T) {
  const { viewer } = usePreviewIdentity();
  const states = { owner: useState(initial), guest: useState(initial), anonymous: useState(initial) };
  return states[viewer];
}
