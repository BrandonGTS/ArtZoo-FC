import assert from 'node:assert/strict';
import test from 'node:test';
import { ownsActivity } from '../../apps/web/app/preview/activities/activities-preview-data.ts';
import {
  categories,
  personalActivityPath,
  personalActivityFocus,
  personalActivityPage
} from '../../apps/web/app/preview/my-activities/activity-list.ts';
import { editedActivities } from '../../apps/web/app/preview/activities/preview-activity-draft.ts';
import { previewActivities } from '../fixtures/activities/activities-preview-data.ts';
import {
  getPreviewPage,
  getStandalonePage,
  myActivitiesPath,
  previewPages
} from '../../apps/web/app/preview/preview-pages.ts';

const now = Date.parse('2026-12-02T13:00:00+08:00');
const joined = { id: 'registration', version: 1, scene: 'GAME', seatNumber: 4 };
const item = (id, fields = {}) => ({
  id,
  mode: 'SINGLE',
  scene: 'GAME',
  startsAt: '2026-12-02T21:00:00+08:00',
  durationMinutes: 60,
  capacity: 4,
  registeredCount: 3,
  registrationClosesAt: '2026-12-02T20:30:00+08:00',
  ...fields
});
const ids = (view) => view.rows.map(({ activity }) => activity.id);
const page = (items, total = items.length, number = 1) => ({
  items,
  total,
  page: number,
  totalPages: Math.max(1, Math.ceil(total / 10)),
  now
});

test('personal activities are standalone and do not join the wheel navigation order', () => {
  assert.equal(getStandalonePage(myActivitiesPath).label, '我的活动');
  assert.equal(getPreviewPage(myActivitiesPath), undefined);
  assert.equal(getStandalonePage('/preview/my-activities-extra'), undefined);
  assert.deepEqual(
    previewPages.map(({ id }) => id),
    ['home', 'daily', 'activities', 'album', 'wishes', 'lotteries']
  );
  for (const { href } of previewPages) assert.equal(getStandalonePage(href), undefined);
});

test('each of the six filters requests its own server page in Chinese', () => {
  assert.deepEqual(
    categories.map(({ key }) => key),
    ['全部', '我报名的', '我发起的']
  );
  for (const past of [false, true])
    for (const { key } of categories) {
      const url = new URL(personalActivityPath(past, key, 7), 'https://test.invalid/');
      assert.equal(url.pathname, '/activities/mine');
      assert.deepEqual(Object.fromEntries(url.searchParams), {
        period: past ? 'history' : 'current',
        category: key,
        page: '7'
      });
    }
});

test('an owner with a seat counts once, even when no longer eligible to manage', () => {
  const both = item('both', { creatorId: 'me', owned: false, registration: joined });
  const result = personalActivityPage(page([both], 31, 4));
  assert.deepEqual(ids(result), ['both']);
  assert.equal(result.total, 31);
  assert.equal(result.totalPages, 4);
  assert.equal(result.page, 4);
  const [row] = result.rows;
  assert.equal(row.registration, joined);
  assert.equal(row.registeredCount, 3);
  assert.equal(row.status, 'OPEN');
  assert.equal(ownsActivity(row.activity, 'me'), true);
  assert.equal(row.activity.owned, false);
  assert.equal(ownsActivity(row.activity, 'visitor'), false);
});

test('server order and time distinguish full and waiting events before the start', () => {
  const full = item('full', { registeredCount: 4 });
  const waiting = item('waiting', { mode: 'SERIES', period: { number: 2 } });
  const result = personalActivityPage(page([waiting, full]));
  assert.deepEqual(ids(result), ['waiting', 'full']);
  assert.deepEqual(
    result.rows.map(({ status }) => status),
    ['SERIES_WAITING', 'FULL']
  );
});

test('newest-first history keeps cancelled and withdrawn records without granting an active seat', () => {
  const series = item('series', { mode: 'SERIES', seriesCanceled: true, wasRegistered: true });
  const cancel = item('cancel', { canceled: true, wasRegistered: true });
  const ended = item('end', { startsAt: '2026-12-02T08:00:00+08:00', wasRegistered: true, withdrawn: true });
  const result = personalActivityPage(page([series, cancel, ended]));
  assert.deepEqual(ids(result), ['series', 'cancel', 'end']);
  assert.deepEqual(
    result.rows.map(({ status }) => status),
    ['SERIES_CANCELED', 'CANCELLED', 'TIME_ENDED']
  );
  assert.deepEqual(
    result.rows.map(({ withdrawn }) => withdrawn),
    [false, false, true]
  );
  for (const row of result.rows) {
    assert.equal(row.wasRegistered, true);
    assert.equal(row.registration, undefined);
  }
});

test('a refreshed activity remains unique and shows the latest registration', () => {
  const original = page([item('same')]);
  const fresh = page([item('same', { registration: joined })]);
  const result = personalActivityPage(fresh, { id: 'same', original });
  assert.deepEqual(ids(result), ['same']);
  assert.equal(result.rows[0].registration, joined);
});

test('a withdrawal or cancellation on the last page is pinned only until close, then clamps to the server page', () => {
  const fresh = page(Array.from({ length: 10 }, (_, index) => item(String(index))));
  for (const id of ['withdrawn', 'cancelled']) {
    const original = page([item(id, { registration: joined })], 11, 2);
    const pinned = personalActivityPage(fresh, { id, original });
    assert.deepEqual(ids(pinned), [id]);
    assert.equal(pinned.page, 2);
    const closed = personalActivityPage(fresh);
    assert.equal(closed.page, 1);
    assert.equal(closed.totalPages, 1);
    assert.equal(closed.total, 10);
    assert.deepEqual(
      ids(closed),
      fresh.items.map(({ id }) => id)
    );
  }
});

test('focus follows the same activity after reordering, then the nearest row after removal', () => {
  const buttons = ['a', 'b', 'c'].map((id) => ({ dataset: { personalActivity: id } }));
  assert.equal(personalActivityFocus(buttons, 'b', 0), buttons[1]);
  assert.equal(personalActivityFocus(buttons, 'gone', 1), buttons[1]);
  assert.equal(personalActivityFocus(buttons, 'gone', 3), buttons[2]);
  assert.equal(personalActivityFocus([], 'gone', 0), undefined);
});

test('series editing shares the description but never overwrites another date or an excluded period', () => {
  const [first, second, third] = previewActivities.filter((activity) => activity.mode === 'SERIES');
  const cancelled = { ...third, id: 'cancelled', canceled: true };
  const other = { ...third, id: 'other', period: { ...third.period, seriesId: 'other' } };
  const all = [first, second, third, cancelled, other];
  const now = Date.parse(first.startsAt);
  const rescheduled = { ...second, startsAt: '2026-12-02T21:00:00+08:00' };
  assert.deepEqual(editedActivities(all, second, rescheduled, now), [rescheduled]);
  const updated = { ...rescheduled, requirements: '提前十分钟集合' };
  assert.deepEqual(editedActivities(all, second, updated, now), [
    updated,
    { ...third, requirements: updated.requirements }
  ]);
  const single = previewActivities.find((activity) => activity.mode === 'SINGLE');
  assert.deepEqual(editedActivities(all, single, single, now), [single]);
});
