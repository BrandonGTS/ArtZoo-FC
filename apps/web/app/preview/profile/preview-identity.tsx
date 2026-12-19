'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { createContext, useContext, useRef, useState, type ReactNode } from 'react';
import { useHydrated } from '../../../components/account/use-hydrated';
import { directorySamples } from '../members/directory';
import { managementPath } from '../preview-pages';
import type { MemberChanges } from '../management/members';
import { PreviewComparison } from './preview-comparison';

export type Member = 'owner' | 'guest' | 'friend';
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
  const [as] = useState(() => params.get('as'));
  // Only the optional comparison frame starts a simulated management session.
  const [managementEntry] = useState(path === managementPath && as === 'management');
  const ready = useHydrated() || !managementEntry;
  const managementDemo =
    managementEntry &&
    ready &&
    window.frameElement?.id === 'preview-site' &&
    window.frameElement.hasAttribute('data-management');
  const [edits, setChanges] = useState<MemberChanges>({});
  const changes: MemberChanges = managementDemo
    ? { 'traveler-5': { membership: '其他亲友', role: 'NONE', disabled: true }, ...edits }
    : edits;
  const [logged, setLogged] = useState(!entry && as !== 'visitor');
  const [dialog, setDialog] = useState(entry);
  const [previous, setPrevious] = useState(entry);
  if (entry !== previous) {
    setPrevious(entry);
    setDialog(entry);
    if (entry) setLogged(false);
  }
  const [origin, setOrigin] = useState('');
  const resume = useRef<(() => void) | undefined>(undefined);
  function loginFor(content: string, onLogin?: () => void) {
    resume.current = onLogin;
    setOrigin(content);
    setDialog('login');
  }
  function openContact() {
    setDialog('contact');
  }
  function closeAccount() {
    resume.current = undefined;
    setDialog(null);
    setOrigin('');
    if (!entry) return;
    const url = new URL(window.location.href);
    url.searchParams.delete('invite');
    url.searchParams.delete('account');
    window.history.replaceState(null, '', url);
  }
  const [active, setActive] = useState<Member>(as === 'friend' ? 'friend' : 'owner');
  // Only a profile URL selects a demo identity. Keep it when following ordinary links.
  const visiting = path === '/preview/profile' && params.get('visitor') === '1';
  const id = visiting ? 'guest' : params.get('member');
  const selected = id === 'guest' || id === 'friend' ? id : 'owner';
  const member =
    path === '/preview/profile' &&
    logged &&
    !managementDemo &&
    !changes[selected]?.disabled &&
    as !== 'visitor' &&
    as !== 'friend'
      ? selected
      : active;
  if (member !== active) setActive(member);
  const viewer: Viewer = logged ? member : 'anonymous';
  // A directory visit changes the displayed profile, never the viewer's identity.
  const view = path === '/preview/members' ? params.get('view') : null;
  const target = view === directorySamples[0]?.id ? 'friend' : view;
  const profile: Member =
    target === 'owner' || target === 'guest' || target === 'friend' ? target : visiting ? 'owner' : member;
  const home = member === 'owner' ? '/preview/profile' : '/preview/profile?member=' + member;
  return {
    ready,
    managementDemo,
    changes,
    setChanges,
    logged,
    setLogged,
    member,
    viewer,
    profile,
    directoryView: target,
    home,
    visiting,
    dialog,
    origin,
    openLogin: () => loginFor(''),
    loginFor,
    finishLogin() {
      setLogged(true);
      resume.current?.();
    },
    setActive,
    openContact,
    closeAccount
  };
}

const Identity = createContext<ReturnType<typeof useIdentity> | null>(null);
export function PreviewIdentityProvider({ children }: { children: ReactNode }) {
  const identity = useIdentity();
  if (!identity.ready) return null;
  const content = <PreviewComparison>{children}</PreviewComparison>;
  return <Identity.Provider value={identity}>{content}</Identity.Provider>;
}
export function usePreviewIdentity() {
  return useContext(Identity)!;
}

// Preserve each demo member's edits across changes of perspective, only within this preview.
export function useViewerState<T>(initial: () => T) {
  const { viewer } = usePreviewIdentity();
  return useViewerStates(initial)[viewer];
}

export function useViewerStates<T>(initial: () => T) {
  return {
    owner: useState(initial),
    guest: useState(initial),
    friend: useState(initial),
    anonymous: useState(initial)
  };
}
