import { beijingDateKey, beijingMonthKey, fromBeijingPicker, isMemberId, monthBounds } from '@artzoo/domain';
import { AccountApiError } from '../../../components/account/api';
import { apiRead, apiWrite } from '../client';

export type Checkins = {
  today: string;
  month: string;
  earliest: string;
  days: number[];
  done: boolean;
  joined: number;
  now: number;
};

export function checkinPath(viewer: string, month?: string) {
  if (!isMemberId(viewer)) return null;
  const query = new URLSearchParams({ expectedViewer: viewer });
  if (month) query.set('month', month);
  return 'checkins?' + query;
}

export function nextMidnight(now: number) {
  return fromBeijingPicker(beijingDateKey(now) + 'T00:00').getTime() + 86400000;
}

function unavailable(): never {
  throw new AccountApiError({ code: 'SERVICE_UNAVAILABLE', message: '无法核对签到记录，请重试。' });
}

export async function readCheckins(path: string, signal: AbortSignal, read = apiRead<Checkins>) {
  const data = await read(path, signal);
  const requested = new URLSearchParams(path.split('?')[1]).get('month');
  try {
    const { today, month, earliest, days, done, joined, now } = data;
    const current = beijingMonthKey(now);
    if (
      today !== beijingDateKey(now) ||
      month !== (requested || current) ||
      month > current ||
      earliest > current ||
      typeof done !== 'boolean' ||
      !Number.isSafeInteger(joined) ||
      joined < 0 ||
      !Array.isArray(days) ||
      days.length > monthBounds(month).days
    )
      unavailable();
    monthBounds(earliest);
    let last = '';
    for (const at of days) {
      const day = beijingDateKey(at);
      if (!Number.isSafeInteger(at) || at > now || !day.startsWith(month + '-') || day <= last) unavailable();
      last = day;
    }
    if (month === current && done !== (last === today)) unavailable();
    return data;
  } catch {
    unavailable();
  }
}

export function checkinWriter(viewer: string, write = apiWrite<{ day: string; at: number }>) {
  let attempt: { today: string; requestId: string } | undefined;
  let busy = false;
  let signed = '';
  return async (expectedViewer: string, current: Checkins) => {
    const { today } = current;
    if (
      busy ||
      viewer !== expectedViewer ||
      !checkinPath(viewer) ||
      current.done ||
      signed === today ||
      beijingDateKey(current.now) !== today ||
      current.month !== today.slice(0, 7)
    )
      throw new AccountApiError({ code: 'CONFLICT', message: '签到状态有变化，请刷新后再试。' });
    if (attempt?.today !== today) attempt = { today, requestId: crypto.randomUUID() };
    busy = true;
    try {
      const receipt = await write('checkins/sign', { expectedViewer, today }, attempt.requestId);
      if (receipt?.day !== today || !Number.isSafeInteger(receipt.at) || beijingDateKey(receipt.at) !== today)
        unavailable();
      signed = today;
      return receipt;
    } finally {
      busy = false;
    }
  };
}
