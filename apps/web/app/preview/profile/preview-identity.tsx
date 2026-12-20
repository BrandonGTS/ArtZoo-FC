'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useHydrated } from '../../../components/account/use-hydrated';
import { directorySamples } from '../members/directory';
import { replaceListParam } from '../list-navigation';
import { managementPath } from '../preview-pages';
import type { MemberChanges } from '../management/members';
import { PreviewComparison } from './preview-comparison';

export type Member = 'owner' | 'guest' | 'friend';
export type Viewer = Member | 'anonymous';

export type AccountEntry = 'login' | 'reset' | 'member' | 'friend' | 'expired';

function previewEntry(
  account: string | null,
  invite: string | null
): AccountEntry | 'issued' | 'contact' | null {
  if (invite && /^[a-f0-9]{32}[.][a-f0-9]{32}$/.test(invite)) return 'issued';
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
  const issue = params.get('state');
  const interruption: 'expired' | 'disabled' | undefined =
    issue === 'disabled' || issue === 'expired' ? issue : undefined;
  const [edits, setChanges] = useState<MemberChanges>((): MemberChanges =>
    interruption === 'disabled' ? { owner: { membership: '正式成员', role: 'NONE', disabled: true } } : {}
  );
  const changes: MemberChanges = managementDemo
    ? { 'traveler-5': { membership: '其他亲友', role: 'NONE', disabled: true }, ...edits }
    : edits;
  const [logged, setLogged] = useState(!entry && !interruption && as !== 'visitor');
  const [dialog, setDialog] = useState(entry);
  const [previous, setPrevious] = useState(entry);
  if (entry !== previous) {
    setPrevious(entry);
    setDialog(entry);
    if (entry) setLogged(false);
  }
  const [origin, setOrigin] = useState('');
  const resume = useRef<(() => void) | undefined>(undefined);
  const trigger = useRef<Element | null>(null);
  function loginFor(content: string, onLogin?: () => void) {
    trigger.current = document.activeElement;
    resume.current = onLogin;
    setOrigin(content);
    setDialog('login');
  }
  function openContact() {
    trigger.current = document.activeElement;
    setDialog('contact');
  }
  useLayoutEffect(() => {
    if (dialog) return;
    const opener = trigger.current;
    trigger.current = null;
    if (document.activeElement === document.body && opener instanceof HTMLElement)
      opener.focus({ preventScroll: true });
  }, [dialog]);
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
  const home = member === 'owner' ? '/preview/profile' : '/preview/profile?member=' + member;
  return {
    ready,
    interruption,
    managementDemo,
    changes,
    setChanges,
    logged,
    setLogged,
    member,
    viewer,
    directoryView: target,
    home,
    visiting,
    dialog,
    invitationToken: params.get('invite'),
    origin,
    openLogin: () => loginFor(''),
    loginFor,
    finishLogin() {
      if (interruption) replaceListParam('state', null);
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
