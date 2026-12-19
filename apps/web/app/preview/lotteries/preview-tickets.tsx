'use client';

import { usePreviewAccount } from '../profile/preview-account';
import { beijingDateKey, type Identity } from '@artzoo/domain';
import { ConfigProvider } from 'antd';
import { Deliveries } from '../messages/received';
import { Checkin, SignInCalendar } from './checkin';
import { createTicketSession, playerTickets } from './ticket-session';
import { accountRequest, errorDetail } from '../../../components/account/api';
import { useAuthSession } from '../../../components/auth-session';
import { useFeedbackMessage } from '../../../components/use-feedback-message';
import { samples, ticketForViewer } from './sample-tickets';
import {
  readReveals,
  saveReveal,
  nextAttempt,
  participated,
  type Attempt,
  type LotteryAction
} from './ticket-state';
import {
  createContext,
  useContext,
  type ReactNode,
  useState,
  useRef,
  useEffect,
  useEffectEvent,
  useSyncExternalStore
} from 'react';
import { useLotteryList } from '../../../components/lottery/lottery-browser';
import { artzooTheme } from '../../../components/providers';
import styles from './tickets.module.css';

// Expose the same AntD tokens on the ticket grids and the portal dialogs.
export const lotteryTheme = { ...artzooTheme, cssVar: { key: styles.palette } };

const visitor: Identity = { id: 'anonymous', displayName: null, membership: 'FRIEND', active: false };
type Tickets = ReturnType<typeof createTicketSession>;
const GuestTickets = createContext<{
  book: Tickets;
  state: ReturnType<Tickets['snapshot']>;
  person: Identity;
  own: ReturnType<typeof playerTickets>;
} | null>(null);

export function GuestTicketProvider({ children }: { children: ReactNode }) {
  const { access, players } = usePreviewAccount();
  const [book] = useState(() => createTicketSession(samples, Date.now()));
  const state = useSyncExternalStore(book.subscribe, book.snapshot, book.snapshot);
  const person = players.find((p) => p.id === access.accountId) ?? visitor;
  const own = playerTickets(state, person);
  const [calendar, show] = useState<string>();
  if (calendar && calendar !== person.id) show(undefined);
  const today = beijingDateKey(state.now);
  const done = own.days.some((t) => beijingDateKey(t) === today);
  const next = book.next();
  const tick = useEffectEvent(() => book.tick(Date.now(), players));
  useEffect(() => {
    const refresh = () => tick();
    const timer = window.setTimeout(refresh, Math.max(0, next - Date.now()) + 10);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [next]);
  return (
    <GuestTickets.Provider value={{ book, state, person, own }}>
      <Checkin.Provider
        value={{ today, done, show: () => show(person.id), sign: () => book.checkin(person, Date.now()) }}
      >
        <Deliveries accountId={access.accountId} items={state.receipts}>
          {children}
        </Deliveries>
        {person.active && calendar === person.id && (
          <ConfigProvider theme={lotteryTheme} button={{ autoInsertSpace: false }}>
            <SignInCalendar days={own.days} tickets={own.rows} close={() => show(undefined)} />
          </ConfigProvider>
        )}
      </Checkin.Provider>
    </GuestTickets.Provider>
  );
}

export function useSealedTicket(example?: (typeof samples)[number]) {
  const { own } = useContext(GuestTickets)!;
  return !!example && participated(example) && !own.seen.has(example.id);
}

// A sealed result must stay private even in the simulated account's collection.
export function useRevealedSampleWins(accountId: string) {
  const { players } = usePreviewAccount();
  const { state } = useContext(GuestTickets)!;
  const { rows, seen } = playerTickets(state, players.find((p) => p.id === accountId) ?? visitor);
  return rows.filter((row) => row.state === 'DRAWN' && row.result && row.mine.prize && seen.has(row.id));
}

export function usePreviewTickets(path: string | null, ongoing: boolean) {
  const [revision, reload] = useState(0);
  const list = useLotteryList(path, false, revision);
  const { data } = list;
  // Re-read around the scheduled time. Only the server can declare the draw complete.
  useEffect(() => {
    if (!ongoing || !data?.items.length) return;
    const remaining = Math.min(
      ...data.items.map((row) => Date.parse(row.drawAt) - Date.parse(row.serverNow))
    );
    const timer = setTimeout(
      () => reload((value) => value + 1),
      remaining > 0 ? Math.min(remaining, 86400000) : 10000
    );
    return () => clearTimeout(timer);
  }, [data, ongoing, revision, reload]);
  const { session } = useAuthSession();
  const actor = session?.user;
  const { access, viewer, players } = usePreviewAccount();
  const { book, own, person } = useContext(GuestTickets)!;
  const publish = (row: (typeof samples)[number]) => book.publish(row, access, viewer.name);
  const remove = (id: string) => book.remove(id, access);
  const draw = (id: string) => book.previewDraw(id, person, players, Date.now());
  const examples = own.rows.map((row) => ticketForViewer(row, access));
  const [memberReveals, setSeen] = useState(() => readReveals(actor?.id));
  const seen = actor ? memberReveals : own.seen;
  function reveal(id: string, time: number) {
    if (!actor) return book.reveal(id, person, time);
    setSeen((previous) => new Map(previous).set(id, time));
    saveReveal(actor.id, id, time);
  }
  const [busy, setBusy] = useState<string[]>([]);
  const pending = useRef(new Map<string, Attempt>());
  const feedback = useFeedbackMessage();

  async function change(id: string, action: LotteryAction) {
    if (!actor) return book.change(id, action, person, Date.now());
    if (busy.includes(id)) return false;
    const command = id + '/' + action;
    const attempt = nextAttempt(action, pending.current.get(id));
    pending.current.set(id, attempt);
    setBusy((ids) => [...ids, id]);
    try {
      await accountRequest('/api/lotteries/' + command, {
        method: 'POST',
        body: { idempotencyKey: attempt.key }
      });
      pending.current.delete(id);
      if (action !== 'join') feedback.notify('success', action === 'cancel' ? '抽奖已取消' : '已退出抽奖');
      return true;
    } catch (failure) {
      feedback.notify('error', errorDetail(failure).message);
      return false;
    } finally {
      setBusy((ids) => ids.filter((item) => item !== id));
      reload((value) => value + 1);
    }
  }

  const catalog = { examples, draw, publish, remove };
  return { ...list, ...feedback, ...catalog, revision, reload, busy, change, seen, reveal };
}
