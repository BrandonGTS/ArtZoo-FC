import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  calendarItems,
  weekWindow,
  mobileAgenda,
  calendarWindow,
  calendarSelection,
  moveDate,
  activityReadPath,
  activeCalendarItem
} from '../../apps/web/app/preview/activities/activity-calendar.ts';
import { activityTarget } from '../../apps/web/app/preview/activities/activity-session.ts';
import { activityLocation } from '../../apps/web/app/preview/activities/activities-preview-data.ts';

const date = (value) => new Date(value + 'T00:00:00.000Z');
const key = (value) => value.toISOString().slice(0, 10);
const event = (start, durationMinutes, id = randomUUID()) => ({
  id,
  startsAt: new Date(start + ':00+08:00').toISOString(),
  durationMinutes,
  mode: 'SINGLE',
  scene: 'OFFLINE'
});
const january = calendarWindow(date('2027-01-01'));

test('a complete Monday–Sunday grid covers the year boundary, including both adjacent months', () => {
  assert.equal(january.path, 'activities?from=2026-12-28&to=2027-02-07');
  assert.equal(january.weeks.length, 6);
  assert.deepEqual(january.weeks.flat().map(key), january.keys);
  for (const week of january.weeks)
    assert.deepEqual(
      week.map((day) => day.getUTCDay()),
      [1, 2, 3, 4, 5, 6, 0]
    );
  assert.equal(new Set(january.keys).size, 42);
  assert.equal(calendarWindow(date('2024-02-01')).keys.includes('2024-02-29'), true);
  assert.equal(calendarWindow(date('2027-02-01')).path, 'activities?from=2027-02-01&to=2027-03-14');
});

test('only intersecting Beijing dates receive a card, even across a month and an exact midnight end', () => {
  const midnight = event('2026-12-31T23:00', 60);
  const later = event('2026-12-31T23:00', 61);
  const leap = event('2027-01-31T23:59', 3);
  const events = calendarItems(january.keys, [midnight, later, leap]);
  assert.deepEqual(new Set(events.get('2026-12-31')), new Set([midnight, later]));
  assert.deepEqual(events.get('2027-01-01'), [later]);
  assert.deepEqual(events.get('2027-01-31'), [leap]);
  assert.deepEqual(events.get('2027-02-01'), [leap]);
  assert.equal(events.size, 4);
});

test('long activity spans are clipped to the requested 42 days', () => {
  const entire = event('2026-01-01T00:00', 750 * 1440);
  const events = calendarItems(january.keys, [
    entire,
    event('2026-12-27T23:00', 60),
    event('2027-02-08T00:00', 60),
    event('2027-01-01T00:00', 0)
  ]);
  assert.equal(events.size, 42);
  for (const date of january.keys) assert.deepEqual(events.get(date), [entire]);
});

test('all 20 same-day items remain ordered, canceled items stay visible, publication can select the last', () => {
  const rows = Array.from({ length: 20 }, (_, i) => ({
    ...event('2027-01-31T23:30', 90, String(i + 1).padStart(2, '0')),
    canceled: i === 3
  }));
  const reversed = rows.slice().reverse();
  const days = calendarItems(january.keys, reversed);
  for (const date of ['2027-01-31', '2027-02-01']) assert.deepEqual(days.get(date), rows);
  const last = rows.at(-1);
  const view = calendarSelection(last.startsAt, last.id);
  assert.equal(key(view.month), '2027-01-01');
  assert.equal(view.selectedDay, '2027-01-31');
  assert.equal(
    days.get(view.selectedDay).findIndex((row) => row.id === view.focusedActivityId),
    19
  );
  assert.equal(reversed[0], last);
});

test('today focuses the next non-canceled activity, even where a previous night continues into today', () => {
  const now = Date.parse('2026-12-31T16:01:00Z');
  const selection = calendarSelection(now);
  assert.equal(selection.selectedDay, '2027-01-01');
  assert.equal(key(selection.month), '2027-01-01');
  const later = event('2027-01-01T09:30', 30);
  const rows = [later, event('2026-12-31T23:00', 90), { ...event('2027-01-01T01:00', 30), canceled: true }];
  const items = calendarItems(january.keys, rows).get(selection.selectedDay);
  assert.equal(activeCalendarItem(items, selection.firstAfter), later.id);
  assert.equal(activeCalendarItem(items, now + 86400000), undefined);
});

test('calendar keys move without mutating the selected date and clamp leap-day month transitions', () => {
  const selected = date('2024-01-31');
  const expected = {
    ArrowRight: '2024-02-01',
    ArrowLeft: '2024-01-30',
    ArrowDown: '2024-02-07',
    ArrowUp: '2024-01-24',
    Home: '2024-01-29',
    End: '2024-02-04',
    PageDown: '2024-02-29',
    PageUp: '2023-12-31'
  };
  for (const [action, target] of Object.entries(expected))
    assert.equal(key(moveDate(selected, action)), target);
  assert.equal(key(moveDate(date('2025-03-31'), 'PageUp')), '2025-02-28');
  for (const action of ['Enter', ' ', 'Escape', 'Tab']) assert.equal(moveDate(selected, action), undefined);
  assert.equal(key(selected), '2024-01-31');
});

test('a public deep link reads its own detail without consulting a month, and never grants editing', () => {
  const record = event('2030-11-13T18:00', 60);
  const href = '/activities/' + record.id;
  const now = Date.parse(record.startsAt) - 1;
  assert.equal(calendarItems(january.keys, [record]).size, 0);
  assert.equal(activityReadPath(href, false), 'activities/detail?id=' + record.id);
  assert.equal(activityReadPath(href + '/edit', false), null);
  assert.equal(activityReadPath(href + '/edit', true), 'activities/detail?id=' + record.id);
  assert.equal(activityTarget(href, [record], null, now).kind, 'detail');
  assert.equal(activityTarget(href + '/edit', [record], null, now).kind, 'missing');
  assert.equal(activityLocation(record, false), '登录后查看集合地点');
  for (const path of [
    '/activities',
    '/activities/new',
    '/activities/bad-id',
    href + '/edit/other',
    href + '/other',
    href + '?query=1'
  ])
    assert.equal(activityReadPath(path, true), null);
});

test('mobile week keeps adjacent year dates together and shifts by seven days', () => {
  const current = weekWindow('2026-12-27', '2027-01-02');
  assert.equal(current.week[0], '2026-12-27');
  assert.equal(current.week[6], '2027-01-02');
  assert.equal(current.keys.length, 42);
  assert.equal(weekWindow('2026-12-27', '2026-12-26').week[0], '2026-12-20');
  assert.equal(weekWindow('2026-12-27', '2027-01-03').week[0], '2027-01-03');
});
test('automatic agenda skips canceled and ended events and keeps the next day carousel together', () => {
  const day = '2026-12-27';
  const now = Date.parse(day + 'T12:00+08:00');
  const past = event(day + 'T09:00', 60);
  const canceled = { ...event(day + 'T14:00', 60), canceled: true };
  const first = event('2026-12-30T15:00', 60);
  const second = event('2026-12-30T23:00', 120);
  const last = event('2027-01-03T20:00', 90);
  const items = calendarItems(weekWindow(day, day).keys, [last, second, first, canceled, past]);
  const result = mobileAgenda(items, day, now, true);
  assert.deepEqual(result.cards, [first, second]);
  assert.deepEqual(result.later, [last]);
  assert.deepEqual(result.history, [canceled, past]);
  assert.deepEqual(mobileAgenda(items, day, now, false).cards, [past, canceled]);
  assert.deepEqual(mobileAgenda(items, '2026-12-28', now, false).cards, []);
  assert.deepEqual(mobileAgenda(items, day, now - 3 * 3600000, true).cards, [past]);
  assert.deepEqual(mobileAgenda(new Map(), day, now, true).cards, []);
});
