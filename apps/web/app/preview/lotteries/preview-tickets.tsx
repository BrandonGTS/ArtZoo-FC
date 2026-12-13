'use client';

import { usePreviewIdentity } from '../profile/preview-identity';
import { accountRequest, errorDetail } from '../../../components/account/api';
import { useAuthSession } from '../../../components/auth-session';
import { useFeedbackMessage } from '../../../components/use-feedback-message';
import { enterSample, samples } from './sample-tickets';
import { readReveals, saveReveal, nextAttempt, type Attempt, type LotteryAction } from './ticket-state';
import { createContext, useContext, type ReactNode, useState, useRef, useEffect } from 'react';
import { useLotteryList } from '../../../components/lottery/lottery-browser';
import { artzooTheme } from '../../../components/providers';
import styles from './tickets.module.css';

// Expose the same AntD tokens on the ticket grids and the portal dialogs.
export const lotteryTheme = { ...artzooTheme, cssVar: { key: styles.palette } };

function useGuestTickets() {
  const [examples, setExamples] = useState(samples);
  const reveals = useState(() => new Map<string, number>());
  return { examples, setExamples, reveals };
}

type Tickets = ReturnType<typeof useGuestTickets>;
const GuestTickets = createContext<{ own: Tickets; display: Tickets } | null>(null);

export function GuestTicketProvider({ children }: { children: ReactNode }) {
  const { viewer, profile } = usePreviewIdentity();
  const sets = { owner: useGuestTickets(), guest: useGuestTickets(), anonymous: useGuestTickets() };
  return (
    <GuestTickets.Provider value={{ own: sets[viewer], display: sets[profile] }}>
      {children}
    </GuestTickets.Provider>
  );
}

// A sealed result must stay private even in the simulated account's collection.
export function useRevealedSampleWins() {
  const {
    examples,
    reveals: [seen]
  } = useContext(GuestTickets)!.display;
  return examples.filter((row) => row.state === 'DRAWN' && row.result && row.mine.prize && seen.has(row.id));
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
  const { examples, setExamples, reveals } = useContext(GuestTickets)!.own;
  const memberReveals = useState(() => readReveals(actor?.id));
  const [seen, setSeen] = actor ? memberReveals : reveals;
  function reveal(id: string, time: number) {
    setSeen((previous) => new Map(previous).set(id, time));
    saveReveal(actor?.id, id, time);
  }
  const [busy, setBusy] = useState<string[]>([]);
  const pending = useRef(new Map<string, Attempt>());
  const feedback = useFeedbackMessage();

  async function change(id: string, action: LotteryAction) {
    if (!actor) {
      setExamples((items) =>
        items.map((row) => {
          if (row.id !== id) return row;
          if (action === 'join') return enterSample(row);
          return { ...row, mine: { ...row.mine, state: 'WITHDRAWN' as const, joinedAt: null } };
        })
      );
      return true;
    }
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

  return { ...list, ...feedback, examples, setExamples, revision, reload, busy, change, seen, reveal };
}
