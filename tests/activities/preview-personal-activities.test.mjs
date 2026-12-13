import assert from 'node:assert/strict';
import test from 'node:test';
import { personalActivityPage } from '../../apps/web/app/preview/my-activities/activity-list.ts';
import { editedActivities } from '../../apps/web/app/preview/activities/preview-activity-draft.ts';
import { previewActivities } from '../../apps/web/app/preview/activities/activities-preview-data.ts';
import {
  getPreviewPage,
  getStandalonePage,
  myActivitiesPath,
  previewPages
} from '../../apps/web/app/preview/preview-pages.ts';

const joined = { scene: 'GAME', seatNumber: 4 };
const item = (id, owned, registration, status = 'OPEN') => ({
  activity: { id, owned },
  registeredCount: registration ? 1 : 0,
  registration,
  wasRegistered: Boolean(registration),
  withdrawn: false,
  status
});
const ids = (view) => view.rows.map(({ activity }) => activity.id);
const page = (items, category = '全部', history = false, requested = 1, open) =>
  personalActivityPage(items, category, history, requested, open);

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

test('owners can also register, without duplicating an event or including an unrelated one', () => {
  const items = [
    item('both', true, joined),
    item('other', false),
    item('mine', true),
    item('joined', false, { scene: 'OFFLINE' }, 'REGISTRATION_CLOSED'),
    item('started', false, joined, 'IN_PROGRESS')
  ];
  assert.deepEqual(ids(page(items)), ['both', 'mine', 'joined', 'started']);
  assert.deepEqual(ids(page(items, '我报名的')), ['both', 'joined', 'started']);
  assert.deepEqual(ids(page(items, '我发起的')), ['both', 'mine']);
  assert.deepEqual(ids(page(items, '全部', true)), []);
});

test('history is newest first and excludes waiting and fully registered activities', () => {
  const items = [
    item('end', false, joined, 'TIME_ENDED'),
    item('full', true, joined, 'FULL'),
    item('cancel', true, undefined, 'CANCELLED'),
    item('series', true, undefined, 'SERIES_CANCELED'),
    item('waiting', true, undefined, 'SERIES_WAITING')
  ];
  assert.deepEqual(ids(page(items, '全部', true)), ['series', 'cancel', 'end']);
  assert.deepEqual(ids(page(items, '我报名的', true)), ['end']);
  assert.deepEqual(ids(page(items)), ['full', 'waiting']);
  assert.equal(page(items, '我发起的', true).total, 2);
});

test('cancelled sign-ups remain in history without granting an active seat', () => {
  const member = { ...item('member', false, undefined, 'CANCELLED'), wasRegistered: true };
  const both = { ...item('both', true, undefined, 'SERIES_CANCELED'), wasRegistered: true };
  const items = [
    member,
    both,
    item('owner', true, undefined, 'CANCELLED'),
    item('unrelated', false, undefined, 'CANCELLED')
  ];
  assert.deepEqual(ids(page(items, '全部', true)), ['owner', 'both', 'member']);
  assert.deepEqual(ids(page(items, '我报名的', true)), ['both', 'member']);
  assert.deepEqual(ids(page(items, '我发起的', true)), ['owner', 'both']);
  assert.deepEqual(ids(page(items, '我报名的')), []);
});

test('a withdrawal is historical only when the activity is cancelled or over', () => {
  const left = { ...item('left', false), wasRegistered: true, withdrawn: true };
  assert.deepEqual(ids(page([left], '我报名的')), []);
  assert.deepEqual(ids(page([left], '我报名的', true)), []);
  for (const status of ['CANCELLED', 'TIME_ENDED']) {
    const [row] = page([{ ...left, status }], '我报名的', true).rows;
    assert.equal(row.withdrawn, true);
    assert.equal(row.registration, undefined);
  }
});

test('a withdrawn or cancelled event stays mounted only until its open detail closes', () => {
  const items = [item('left', false), item('cancel', true, undefined, 'CANCELLED')];
  assert.deepEqual(ids(page(items, '我报名的', false, 1, 'left')), ['left']);
  assert.deepEqual(ids(page(items, '我发起的', false, 1, 'cancel')), ['cancel']);
  assert.deepEqual(ids(page(items)), []);
  assert.deepEqual(ids(page(items, '我发起的', true)), ['cancel']);
});

test('filtering and losing the last event on a page clamp the page without an empty trailing page', () => {
  const items = Array.from({ length: 11 }, (_, index) =>
    item(String(index), true, index % 2 ? joined : undefined)
  );
  assert.deepEqual(ids(page(items, '全部', false, 2)), ['10']);
  const filtered = page(items, '我报名的', false, 2);
  assert.equal(filtered.total, 5);
  assert.equal(filtered.page, 1);
  assert.equal(page(items.slice(0, 10), '全部', false, 2).rows.length, 10);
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
