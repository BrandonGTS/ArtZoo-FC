import { beijingDateKey, toBeijingParts } from '@artzoo/domain';

type Instant = Parameters<typeof toBeijingParts>[0];

export function monthlyGiftTitle(instant: Instant) {
  const names = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二'];
  return names[toBeijingParts(instant).month - 1] + '月签到礼';
}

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

export function formatRelativeTime(at: number, now: number) {
  const minutes = Math.floor((now - at) / 60000);
  if (minutes < 1) return '刚刚';
  if (minutes < 60) return minutes + ' 分钟前';
  return formatPreviewDateTime(at).label;
}

export function noticeTimestamp(createdAt: number, now: number) {
  const date = beijingDateKey(createdAt);
  return {
    createdAt,
    day: date === beijingDateKey(now) ? 0 : date === beijingDateKey(now - 86400000) ? 1 : 2,
    time: formatRelativeTime(createdAt, now)
  };
}
