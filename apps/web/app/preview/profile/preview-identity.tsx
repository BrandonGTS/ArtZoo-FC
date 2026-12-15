'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { createContext, useContext, useState, type ReactNode } from 'react';

export type Member = 'owner' | 'guest';
export type Viewer = Member | 'anonymous';

export type AccountEntry = 'login' | 'reset' | 'member' | 'friend' | 'expired';

function previewEntry(account: string | null, invite: string | null): AccountEntry | 'contact' | null {
  if (invite !== null) return invite === 'member' || invite === 'friend' ? invite : 'expired';
  return account === 'login' || account === 'reset' || account === 'contact' ? account : null;
}

function useIdentity() {
  const path = usePathname();
  const params = useSearchParams();
  const entry = path === '/preview/home' ? previewEntry(params.get('account'), params.get('invite')) : null;
  const [logged, setLogged] = useState(!entry);
  const [dialog, setDialog] = useState(entry);
  const [previous, setPrevious] = useState(entry);
  if (entry !== previous) {
    setPrevious(entry);
    setDialog(entry);
    if (entry) setLogged(false);
  }
  function openLogin() {
    setDialog('login');
  }
  function openContact() {
    setDialog('contact');
  }
  function closeAccount() {
    setDialog(null);
    if (!entry) return;
    const url = new URL(window.location.href);
    url.searchParams.delete('invite');
    url.searchParams.delete('account');
    window.history.replaceState(null, '', url);
  }
  const [active, setActive] = useState<Member>('owner');
  // Only a profile URL selects a demo identity. Keep it when following ordinary links.
  const visiting = path === '/preview/profile' && params.get('visitor') === '1';
  const member =
    path !== '/preview/profile' ? active : visiting || params.get('member') === 'guest' ? 'guest' : 'owner';
  if (member !== active) setActive(member);
  const viewer: Viewer = logged ? member : 'anonymous';
  // A directory visit changes the displayed profile, never the viewer's identity.
  const target = path === '/preview/members' ? params.get('view') : null;
  const profile: Member = target === 'owner' || target === 'guest' ? target : visiting ? 'owner' : member;
  const home = member === 'guest' ? '/preview/profile?member=guest' : '/preview/profile';
  return {
    logged,
    setLogged,
    member,
    viewer,
    profile,
    home,
    visiting,
    dialog,
    openLogin,
    openContact,
    closeAccount
  };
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
