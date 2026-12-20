import { beijingDateKey, isMemberId as isUuid, toBeijingParts } from '@artzoo/domain';
import type { PreviewActivity } from './activities-preview-data';

export type ActivityList = { items: PreviewActivity[]; now: number };
export type CalendarSelection = {
  month: Date;
  selectedDay?: string;
  focusedActivityId?: string;
  firstAfter?: number;
};
export function calendarSelection(instant: string | number, id?: string): CalendarSelection {
  const { year, month } = toBeijingParts(instant);
  return {
    month: new Date(Date.UTC(year, month - 1, 1)),
    selectedDay: beijingDateKey(instant),
    focusedActivityId: id,
    firstAfter: !id && typeof instant === 'number' ? instant : undefined
  };
}

// UTC fields here represent a civil grid date, not an activity instant.
export function calendarWindow(month: Date) {
  const offset = (month.getUTCDay() + 6) % 7;
  const days = Array.from({ length: 42 }, (_, i) => {
    const date = new Date(month);
    date.setUTCDate(1 - offset + i);
    return date;
  });
  const keys = days.map((day) => day.toISOString().slice(0, 10));
  return {
    path: 'activities?' + new URLSearchParams({ from: keys[0]!, to: keys[41]! }),
    keys,
    weeks: Array.from({ length: 6 }, (_, i) => days.slice(i * 7, i * 7 + 7))
  };
}

export function calendarItems(keys: readonly string[], items: readonly PreviewActivity[] = []) {
  const grouped = new Map<string, PreviewActivity[]>();
  for (const item of [...items].sort(
    (a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt) || a.id.localeCompare(b.id)
  )) {
    const start = Date.parse(item.startsAt);
    const end = start + item.durationMinutes * 60_000;
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
    const first = beijingDateKey(start);
    // The end is exclusive, so an event ending at midnight is absent the next day.
    const last = beijingDateKey(end - 1);
    for (const day of keys) {
      if (day < first || day > last) continue;
      const entries = grouped.get(day);
      if (entries) entries.push(item);
      else grouped.set(day, [item]);
    }
  }
  return grouped;
}

export function moveDate(date: Date, key: string) {
  const next = new Date(date);
  const weekday = (date.getUTCDay() + 6) % 7;
  const steps: Record<string, number> = {
    ArrowLeft: -1,
    ArrowRight: 1,
    ArrowUp: -7,
    ArrowDown: 7,
    Home: -weekday,
    End: 6 - weekday
  };
  const step = steps[key];
  if (typeof step === 'number') next.setUTCDate(date.getUTCDate() + step);
  else if (key === 'PageUp' || key === 'PageDown') {
    next.setUTCMonth(next.getUTCMonth() + (key === 'PageUp' ? 0 : 2), 0);
    next.setUTCDate(Math.min(date.getUTCDate(), next.getUTCDate()));
  } else return;
  return next;
}

export function activityReadPath(path: string, canHost: boolean) {
  if (!path.startsWith('/activities/')) return null;
  const [, section, id, action, ...rest] = path.split('/');
  if (
    section !== 'activities' ||
    !id ||
    !isUuid(id) ||
    rest.length ||
    (action !== undefined && (action !== 'edit' || !canHost))
  )
    return null;
  return 'activities/detail?id=' + encodeURIComponent(id.toLowerCase());
}

export function activeCalendarItem(items: readonly PreviewActivity[] = [], firstAfter?: number) {
  if (firstAfter === undefined) return;
  return items.find((item) => !item.canceled && Date.parse(item.startsAt) >= firstAfter)?.id;
}
