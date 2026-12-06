import { toBeijingParts } from '@artzoo/domain';

type Instant = Parameters<typeof toBeijingParts>[0];

export function formatPreviewMonthDay({ month, day }: { month: number; day: number }): string {
  return `${month}月${day}日`;
}

export function formatPreviewDateTime(instant: Instant) {
  const parts = toBeijingParts(instant);
  const date = formatPreviewMonthDay(parts);
  const time = `${String(parts.hour).padStart(2, '0')}:${String(parts.minute).padStart(2, '0')}`;
  return { date, time, label: `${date} ${time}`, weekday: '日一二三四五六'.charAt(parts.weekday) };
}

export function formatPreviewWeekDateTime(instant: Instant, showTime = true): string {
  const { date, time, weekday } = formatPreviewDateTime(instant);
  return `${date} 周${weekday} ${showTime ? time : '--:--'}`;
}
