'use client';

import { usePracticeRouter as useRouter } from '../help/router';
import { usePathname, useSearchParams } from 'next/navigation';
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
import { apiRead, apiWrite, bindPageViewer, sessionInvalid } from '../client';
import { artzooTheme } from '../../../components/astra-theme';
import { useFeedbackMessage } from '../../../components/use-feedback-message';
import { shareDraft } from '../daily/share-draft';
import { safeDestination } from '../routes';

export type Viewer = string;
export type Member = string;
export type SessionUser = DirectoryMember & { role: AdminRole; phoneTail: string; version: number };
export type Session = { user: SessionUser | null; interruption?: 'expired' | 'disabled' };
export type AccountEntry = 'login' | 'reset' | 'member' | 'friend' | 'expired';
type Dialog = AccountEntry | 'issued' | 'contact' | null;

type Snapshot = { session?: Session; unavailable: boolean; scopeKey: number };

type OpenDialog = {
  page: string;
  scopeKey: number;
  dialog: Dialog;
  origin?: string;
};

// Only a local guest sign-in may keep the public screen and its pending action.
// All other identity or permission changes must discard the previous account tree.
function nextSnapshot(
  previous: Snapshot,
  session?: Session,
  localLogin = false,
  unavailable = false
): Snapshot {
  const before = previous.session?.user;
  const after = session?.user;
  const same =
    before?.id === after?.id && before?.role === after?.role && before?.membership === after?.membership;
  const preserve = same || (localLogin && !before && !!after);
  return { session, unavailable, scopeKey: previous.scopeKey + (preserve ? 0 : 1) };
}

function stripAccountParam() {
  const url = new URL(window.location.href);
  if (!url.searchParams.has('account')) return;
  url.searchParams.delete('account');
  const { astraList, astraDetail, astraProfileScroll } = window.history.state ?? {};
  window.history.replaceState({ astraList, astraDetail, astraProfileScroll }, '', url);
}

function useIdentity() {
  const path = usePathname();
  const params = useSearchParams();
  const page = path + '?' + params;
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
  const [{ session, unavailable, scopeKey }, setSnapshot] = useState<Snapshot>({
    unavailable: false,
    scopeKey: 0
  });
  const user = session?.user ?? null;
  const viewer = user?.id ?? 'anonymous';
  const ready = !!session;
  useLayoutEffect(() => {
    if (ready && !unavailable) shareDraft.syncOwner(user?.id);
  }, [ready, unavailable, user?.id]);
  useLayoutEffect(() => (ready ? bindPageViewer(viewer) : undefined), [ready, viewer]);
  const [opened, setOpened] = useState<OpenDialog>();
  const stale = opened && (opened.page !== page || opened.scopeKey !== scopeKey);
  if (stale) setOpened(undefined);
  const active = stale ? undefined : opened;
  const dialog = user && !invitationToken ? null : active ? active.dialog : entry;
  const [changed, setChanged] = useState(false);
  if (user && changed) setChanged(false);
  const trigger = useRef<Element | null>(null);
  const channel = useRef<BroadcastChannel | null>(null);
  const current = useRef<AbortController | null>(null);
  const writing = useRef<symbol | null>(null);
  const location = useRef({ page, scopeKey });
  useLayoutEffect(() => {
    location.current = { page, scopeKey };
  }, [page, scopeKey]);

  const refresh = useCallback(async () => {
    if (writing.current) return;
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    const { signal } = controller;
    try {
      const next = await apiRead<Session>('session', signal);
      if (signal.aborted) return;
      setSnapshot((previous) => nextSnapshot(previous, next));
      return next.user;
    } catch {
      if (signal.aborted) return;
      setSnapshot((previous) => nextSnapshot(previous, { user: null }, false, true));
    }
  }, []);
  useEffect(() => {
    const bus = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('astra-session') : null;
    channel.current = bus;
    const check = () => {
      void refresh();
    };
    const switched = () => {
      // Another tab has changed the cookie. Hide private data before revalidating.
      writing.current = null;
      setOpened(undefined);
      setChanged(false);
      setSnapshot((previous) => nextSnapshot(previous));
      check();
    };
    const visible = () => {
      if (!document.hidden) check();
    };
    check();
    bus?.addEventListener('message', switched);
    window.addEventListener(sessionInvalid, check);
    window.addEventListener('pageshow', check);
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', visible);
    const timer = window.setInterval(visible, 30000);
    return () => {
      window.clearInterval(timer);
      current.current?.abort();
      writing.current = null;
      bus?.close();
      channel.current = null;
      window.removeEventListener('pageshow', check);
      window.removeEventListener(sessionInvalid, check);
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [refresh]);

  // The first failed session read clears the cookie. A client-side route
  // change keeps this provider alive, so recheck once when leaving that page.
  const previousPath = useRef(path);
  useEffect(() => {
    const moved = previousPath.current !== path;
    previousPath.current = path;
    if (moved && session?.interruption) void refresh();
  }, [path, refresh, session?.interruption]);

  const destination = safeDestination(params.get('returnTo'));
  useEffect(() => {
    if (!user || invitationToken) return;
    if (path === '/login') router.replace(destination);
    else if (entry) stripAccountParam();
  }, [path, user, entry, invitationToken, destination, router]);

  const { hintLogin, contextHolder } = useLoginHint();
  function loginFor(origin: string) {
    trigger.current = document.activeElement;
    setOpened({ page, scopeKey, dialog: 'login', origin });
  }
  function openContact() {
    trigger.current = document.activeElement;
    setOpened({ page, scopeKey, dialog: 'contact' });
  }
  useLayoutEffect(() => {
    if (dialog) return;
    const opener = trigger.current;
    trigger.current = null;
    if (document.activeElement === document.body && opener instanceof HTMLElement && opener.isConnected)
      opener.focus({ preventScroll: true });
  }, [dialog]);

  function closeAccount() {
    if (location.current.page !== page || location.current.scopeKey !== scopeKey) return;
    setOpened({ page, scopeKey, dialog: null });
    if (invitationToken || path === '/login') router.replace('/');
    else if (entry) stripAccountParam();
  }

  function apply(next: Session, localLogin = false) {
    current.current?.abort();
    setSnapshot((previous) => nextSnapshot(previous, next, localLogin));
    channel.current?.postMessage('refresh');
  }

  async function changeLogin(credentials?: { phone: string; password: string }, requestId?: string) {
    if (writing.current) throw new Error('正在处理账号请求，请稍候。');
    const operation = Symbol();
    writing.current = operation;
    current.current?.abort();
    try {
      const next = credentials
        ? await apiWrite<Session>('auth/login', credentials, requestId)
        : await apiWrite('auth/logout', {}).then(() => ({ user: null }));
      if (writing.current !== operation) {
        // The server may already have replaced the cookie, even after navigation.
        void refresh();
        throw new Error('账号已切换，请重新确认。');
      }
      if (credentials && !next?.user) throw new Error('无法确认登录状态，请重试。');
      const here = () => location.current.page === page && location.current.scopeKey === scopeKey;
      apply(next, !!credentials && here());
      if (credentials && here()) {
        setOpened({ page, scopeKey, dialog: null });
        if (invitationToken) router.replace(destination);
      }
    } catch (error) {
      // A lost response does not tell us whether the server has changed the cookie.
      if (writing.current === operation) {
        writing.current = null;
        void refresh();
      }
      throw error;
    } finally {
      if (writing.current === operation) writing.current = null;
    }
  }

  return {
    user,
    refresh,
    scopeKey,
    ready,
    unavailable,
    interruption: session?.interruption,
    logged: !!user,
    member: viewer,
    viewer,
    home: '/profile',
    dialog,
    invitationToken,
    origin: active?.origin ?? '',
    openLogin: () => loginFor(''),
    loginFor,
    hintLogin,
    contextHolder,
    changed,
    setChanged,
    login: (phone: string, password: string, requestId: string) =>
      changeLogin({ phone, password }, requestId),
    logout: () => changeLogin(),
    passwordChanged() {
      apply({ user: null });
      setChanged(true);
    },
    openContact,
    closeAccount
  };
}

export function useLoginHint(getContainer?: () => HTMLElement) {
  const { notify, contextHolder } = useFeedbackMessage({
    compact: true,
    infoColor: artzooTheme.token?.colorInfo,
    getContainer
  });
  return {
    contextHolder,
    hintLogin(action: string) {
      notify('info', '请先登录再' + action);
    }
  };
}

const Identity = createContext<Omit<ReturnType<typeof useIdentity>, 'contextHolder'> | null>(null);
export function PreviewIdentityProvider({ children }: { children: ReactNode }) {
  const { contextHolder, ...identity } = useIdentity();
  return (
    <Identity.Provider value={identity}>
      {contextHolder}
      {children}
    </Identity.Provider>
  );
}
export function usePreviewIdentity() {
  return useContext(Identity)!;
}
