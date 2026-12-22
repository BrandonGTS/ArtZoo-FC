import { BEIJING_OFFSET_MS } from './beijing-time.js';
import { invalid } from './account-contract.js';
export type LotteryKind = 'ORDINARY' | 'MONTHLY';
export type LotteryMode = 'MANUAL' | 'AUTO';
export type LotteryAudience = 'MEMBER' | 'MEMBER_FRIEND';
export type Prize = { name: string; quantity: number; imageUrl?: string };
export type LotteryInput = {
  idempotencyKey: string;
  title: string;
  kind: LotteryKind;
  mode: LotteryMode;
  audience: LotteryAudience;
  month: string | null;
  minDays: number | null;
  prizes: Prize[];
  drawAt: string;
};
export type Winner = { accountId: string; gameNickname: string; prize: string };
export type DrawResult = {
  drawnAt: string;
  processedAt: string;
  participants: number;
  winners: Winner[];
  unassigned: number;
};
export type LotteryView = Omit<LotteryInput, 'idempotencyKey'> & {
  canModerate?: boolean;
  revision?: number;
  id: string;
  creator: { id: string; displayName: string | null };
  createdAt: string;
  state: 'OPEN' | 'DRAWN' | 'CANCELLED';
  result: (Omit<DrawResult, 'winners'> & { winners: { gameNickname: string; prize: string }[] }) | null;
  isCreator: boolean;
  serverNow: string;
  mine: {
    gameNickname: string;
    membership: string;
    eligible: boolean;
    reason: string | null;
    count: number | null;
    prize: string | null;
    state: 'NONE' | 'ACTIVE' | 'WITHDRAWN';
    source: 'MANUAL' | 'AUTO' | null;
    joinedAt: string | null;
  };
};
export const scopeLabel = (audience: LotteryAudience) =>
  audience === 'MEMBER' ? '正式成员' : '正式成员与朋友';
export const prizeCount = (prizes: Prize[]) => prizes.reduce((sum, p) => sum + p.quantity, 0);
export const beijingMonth = (date: Date) =>
  new Date(date.getTime() + BEIJING_OFFSET_MS).toISOString().slice(0, 7);
export function monthBounds(month: string) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) invalid('month', '请选择签到月份');
  const [year, m] = month.split('-').map(Number);
  if (year! < 2020 || year! > 2100) invalid('month', '签到月份无效');
  return {
    start: new Date(`${month}-01T00:00:00+08:00`),
    end: new Date(Date.UTC(year!, m!, 1) - BEIJING_OFFSET_MS),
    days: new Date(Date.UTC(year!, m!, 0)).getUTCDate()
  };
}
/** Available natural sign-in days, including today, in the selected Beijing month. */
export function monthlyLotteryWindow(month: string, now: Date) {
  const bounds = monthBounds(month);
  const today = new Date(now.getTime() + BEIJING_OFFSET_MS).toISOString().slice(0, 10);
  const currentMonth = today.slice(0, 7);
  return {
    firstAvailableDay: month > currentMonth ? bounds.start : new Date(`${today}T00:00:00+08:00`),
    maxDays:
      month < currentMonth
        ? 0
        : month === currentMonth
          ? bounds.days - Number(today.slice(8, 10)) + 1
          : bounds.days
  };
}
/** N available sign-in dates finish at the following Beijing midnight, not N*24h after publication. */
export function earliestMonthlyDrawAt(month: string, minDays: number, now: Date) {
  return new Date(monthlyLotteryWindow(month, now).firstAvailableDay.getTime() + minDays * 86400000);
}
