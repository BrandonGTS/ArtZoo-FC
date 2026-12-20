'use client';

import { createContext, useContext, useState, type ReactNode } from 'react';
import { ConfigProvider } from 'antd';
import { beijingDateKey, type LotteryView } from '@artzoo/domain';
import { usePreviewAccount } from '../profile/preview-account';
import { Checkin, SignInCalendar } from './checkin';
import { useFeedbackMessage } from '../../../components/use-feedback-message';
import { artzooTheme } from '../../../components/astra-theme';
import type { LotteryAction } from './ticket-state';
import styles from './tickets.module.css';

// Expose the same AntD tokens on the ticket grids and the portal dialogs.
export const lotteryTheme = { ...artzooTheme, cssVar: { key: styles.palette } };

// Only server-confirmed entries belong in a ticket book. A guest book cannot
// supply membership, sign-ins, or revealed results for a signed-in account.
type TicketBook = {
  accountId: string;
  rows: LotteryView[];
  seen: ReadonlyMap<string, number>;
  today: string;
  days: number[];
};
const Tickets = createContext<TicketBook | undefined>(undefined);

export function GuestTicketProvider({ children, book }: { children: ReactNode; book?: TicketBook }) {
  const { access } = usePreviewAccount();
  const current = book?.accountId === access.accountId ? book : undefined;
  const [calendar, show] = useState<string>();
  const { notify, contextHolder } = useFeedbackMessage();
  const today = current?.today ?? '';
  const days = access.signed ? current?.days : undefined;
  return (
    <Tickets.Provider value={current}>
      <Checkin.Provider
        value={{
          today,
          done: !!days?.some((time) => beijingDateKey(time) === today),
          show: () => {
            if (days) show(access.accountId);
            else notify('error', '签到记录暂时无法查看，请稍后再试。');
          },
          sign: () => notify('error', '签到暂时不可用，请稍后再试。')
        }}
      >
        {contextHolder}
        {children}
        {current && days && calendar === access.accountId && (
          <ConfigProvider theme={lotteryTheme} button={{ autoInsertSpace: false }}>
            <SignInCalendar days={days} tickets={current.rows} close={() => show(undefined)} />
          </ConfigProvider>
        )}
      </Checkin.Provider>
    </Tickets.Provider>
  );
}

export function usePreviewTickets() {
  const book = useContext(Tickets);
  const feedback = useFeedbackMessage();
  const unavailable = () => feedback.notify('error', '抽奖服务暂时不可用，请稍后再试。');
  const change: (id: string, action: LotteryAction) => Promise<boolean> = async () => {
    unavailable();
    return false;
  };
  return {
    ...feedback,
    rows: book?.rows ?? [],
    seen: book?.seen ?? new Map<string, number>(),
    unavailable,
    change,
    reveal: unavailable
  };
}
