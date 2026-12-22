'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { homeOverlay } from '../list-navigation';
import { usePathname } from 'next/navigation';
import { ConfigProvider } from 'antd';
import { usePreviewAccount } from '../profile/preview-account';
import { Checkin, SignInCalendar } from './checkin';
import { useFeedbackMessage } from '../../../components/use-feedback-message';
import { artzooTheme } from '../../../components/astra-theme';
import { apiRead, errorDetail, useAstra } from '../client';
import { useOffline } from '../use-offline';
import { checkinPath, checkinWriter, readCheckins, nextMidnight } from './checkin-client';
import {
  lotteryPath,
  lotteryWriter,
  readTickets,
  mayKeepReason,
  type ModerationDraft,
  type LotteryLookup,
  type Action
} from './lottery-client';
import { invalidateTickets, useTicketChannel, useLotteryRefresh } from './lottery-signals';
import type { ticketPins } from './reveal-client';
import styles from './tickets.module.css';

export const lotteryTheme = { ...artzooTheme, cssVar: { key: styles.palette } };

function useSubmission(scope: string) {
  const [sending, setSending] = useState<string>();
  const active = useRef<AbortController>(undefined);
  const { notify, contextHolder } = useFeedbackMessage();
  const offline = useOffline();
  useEffect(
    () => () => {
      active.current?.abort();
      active.current = undefined;
    },
    [scope]
  );
  async function submit(send: () => Promise<unknown>, message: string) {
    if (active.current || offline) return false;
    const request = new AbortController();
    active.current = request;
    setSending(scope);
    try {
      await send();
      if (request.signal.aborted) {
        // The write still completed after navigation. Invalidate without acting on a new dialog.
        invalidateTickets();
        return false;
      }
      notify('success', message);
      invalidateTickets();
      return true;
    } catch (error) {
      if (!request.signal.aborted) {
        const detail = errorDetail(error);
        notify('error', detail.message);
        if (detail.code === 'CONFLICT' || detail.code === 'NOT_FOUND') invalidateTickets();
      }
      return false;
    } finally {
      if (!request.signal.aborted) {
        active.current = undefined;
        setSending(undefined);
      }
    }
  }
  return { busy: sending === scope, offline, submit, notify, contextHolder };
}

export function TicketProvider({ children }: { children: ReactNode }) {
  const { access } = usePreviewAccount();
  const path = usePathname();
  const scope = access.accountId;
  const [calendar, show] = useState<string>();
  const open = access.signed && calendar === scope;
  const active =
    access.signed &&
    (open || path === '/' || homeOverlay(path) || path === '/lotteries' || path.startsWith('/lotteries/'));
  const { busy, offline, submit, contextHolder } = useSubmission(scope);
  const sign = useMemo(() => checkinWriter(scope), [scope]);
  const current = useAstra(active ? checkinPath(scope) : null, scope, 60000, readCheckins);
  const data = current.data;
  useTicketChannel();
  useLotteryRefresh(active, current.refresh, data ? nextMidnight(data.now) - data.now : undefined);
  const ready = !!data && !current.loading && !offline && !busy;
  return (
    <Checkin.Provider
      value={{
        ...current,
        today: data?.today ?? '',
        done: !!data?.done,
        open,
        ready,
        busy,
        show() {
          if (access.signed) show(scope);
        },
        sign() {
          if (ready && !data.done) void submit(() => sign(scope, data), '签到成功');
        }
      }}
    >
      {contextHolder}
      {children}
      {open && (
        <ConfigProvider theme={lotteryTheme} button={{ autoInsertSpace: false }}>
          <SignInCalendar key={scope} viewer={scope} close={() => show(undefined)} />
        </ConfigProvider>
      )}
    </Checkin.Provider>
  );
}

const success = { join: '已参加抽奖', leave: '已退出抽奖', cancel: '已取消抽奖', moderate: '已删除违规抽奖' };

export function usePreviewTickets(lookup?: LotteryLookup, pins?: ReturnType<typeof ticketPins>) {
  const { access } = usePreviewAccount();
  const scope = access.accountId;
  const path = lotteryPath(lookup, scope);
  const read = useCallback(
    (path: string, signal: AbortSignal) => readTickets(scope, pins?.path(path) ?? path, signal, apiRead),
    [scope, pins]
  );
  const page = useAstra(path, scope, 30000, read);
  const write = useMemo(() => lotteryWriter(scope), [scope]);
  const { submit, offline, busy, ...feedback } = useSubmission(scope + ':' + path);
  const rows = page.data?.items ?? [];
  // Keep only unsent text through a transient outage. The old ticket and
  // private choices are not a source of authority while fresh data is missing.
  const id = lookup && 'id' in lookup ? lookup.id : undefined;
  const [saved, save] = useState<ModerationDraft>();
  const keep = saved && mayKeepReason(saved, access, id, rows[0], page.code);
  if (saved && !keep) save(undefined);
  const draft = {
    reason: keep ? saved.reason : '',
    change(reason: string) {
      const row = rows[0];
      save(
        reason && id && row?.canModerate && access.superAdmin && !row.isCreator
          ? { owner: scope, id, revision: row.revision, reason }
          : undefined
      );
    }
  };
  const now = page.data?.now ?? 0;
  const deadline = Math.min(
    ...rows
      .map((row) => (row.seen && !row.mine.prize ? row.seen + 7 * 86400000 : Date.parse(row.drawAt)))
      .filter((t) => t > now)
  );
  useLotteryRefresh(!!path, page.refresh, deadline - now);
  async function change(id: string, action: Action, reason?: string) {
    const row = rows.find((row) => row.id === id);
    if (!row || page.loading || !access.signed) return false;
    return submit(() => write(access, row, action, reason), success[action]);
  }
  return { ...page, ...feedback, rows, busy, offline, change, draft };
}
