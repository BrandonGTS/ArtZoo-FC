'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode
} from 'react';
import type { AdminRole } from '@artzoo/domain';
import type { DirectoryMember } from '../members/directory';
import { apiRead, apiWrite, sessionInvalid } from '../client';
import { safeDestination } from '../routes';

export type Viewer = string;
export type Member = string;
export type SessionUser = DirectoryMember & { role: AdminRole; phoneTail: string; version: number };
export type Session = { user: SessionUser | null; interruption?: 'expired' | 'disabled' };
export type AccountEntry = 'login' | 'reset' | 'member' | 'friend' | 'expired';
type Dialog = AccountEntry | 'issued' | 'contact' | null;

function useIdentity() {
  const path = usePathname();
  const params = useSearchParams();
  const router = useRouter();
  const invitationToken = path.startsWith('/invite/') ? path.slice(8) : null;
  const account = params.get('account');
  const entry: Dialog = invitationToken
    ? 'issued'
    : path === '/login' || account === 'login'
      ? 'login'
      : account === 'reset' || account === 'contact'
        ? account
        : null;
  const [session, setSession] = useState<Session>();
  const [unavailable, setUnavailable] = useState(false);
  const [dialog, setDialog] = useState<Dialog>(entry);
  const [previous, setPrevious] = useState(entry);
  if (entry !== previous) {
    setPrevious(entry);
    setDialog(entry);
  }
  const [origin, setOrigin] = useState('');
  const [changed, setChanged] = useState(false);
  const resume = useRef<(() => void) | undefined>(undefined);
  const trigger = useRef<Element | null>(null);
  const channel = useRef<BroadcastChannel | null>(null);
  const current = useRef<AbortController | null>(null);
  const refresh = useCallback(async () => {
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    const { signal } = controller;
    try {
      const next = await apiRead<Session>('session', signal);
      if (signal.aborted) return;
      setUnavailable(false);
      setSession(next);
      return next.user;
    } catch {
      if (signal.aborted) return;
      setUnavailable(true);
      setSession({ user: null });
    }
  }, []);
  useEffect(() => {
    const bus = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('astra-session') : null;
    channel.current = bus;
    const check = () => {
      void refresh();
    };
    const visible = () => {
      if (!document.hidden) check();
    };
    check();
    bus?.addEventListener('message', check);
    window.addEventListener(sessionInvalid, check);
    window.addEventListener('pageshow', check);
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', visible);
    const timer = window.setInterval(visible, 30000);
    return () => {
      window.clearInterval(timer);
      current.current?.abort();
      bus?.close();
      window.removeEventListener('pageshow', check);
      window.removeEventListener(sessionInvalid, check);
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [refresh]);
  const user = session?.user ?? null;
  const viewer = user?.id ?? 'anonymous';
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
  function closeAccount(signedIn = false) {
    resume.current = undefined;
    setDialog(null);
    setOrigin('');
    if (!entry) return;
    if (invitationToken || path === '/login') {
      router.replace(signedIn ? safeDestination(params.get('returnTo')) : '/');
      return;
    }
    const url = new URL(window.location.href);
    url.searchParams.delete('account');
    window.history.replaceState(null, '', url);
  }
  function apply(next: Session) {
    current.current?.abort();
    setSession(next);
    setUnavailable(false);
    channel.current?.postMessage('refresh');
  }
  return {
    user,
    refresh,
    ready: !!session,
    unavailable,
    interruption: session?.interruption,
    logged: !!user,
    member: viewer,
    viewer,
    home: '/profile',
    visiting: path.startsWith('/profile/') && path.slice(9) !== viewer,
    dialog,
    invitationToken,
    origin,
    openLogin: () => loginFor(''),
    loginFor,
    changed,
    setChanged,
    finishLogin(next: Session) {
      apply(next);
      const after = resume.current;
      closeAccount(true);
      if (after && next.user) requestAnimationFrame(after);
    },
    async logout() {
      await apiWrite('auth/logout', {});
      apply({ user: null });
    },
    passwordChanged() {
      apply({ user: null });
      setChanged(true);
    },
    openContact,
    closeAccount: () => closeAccount()
  };
}

const Identity = createContext<ReturnType<typeof useIdentity> | null>(null);
export function PreviewIdentityProvider({ children }: { children: ReactNode }) {
  const identity = useIdentity();
  return <Identity.Provider value={identity}>{children}</Identity.Provider>;
}
export function usePreviewIdentity() {
  return useContext(Identity)!;
}
