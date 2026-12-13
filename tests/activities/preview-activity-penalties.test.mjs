import assert from 'node:assert/strict';
import test from 'node:test';
import {
  filterRecords,
  penalties,
  previewScenario,
  reasonError,
  submitAppeal
} from '../../apps/web/app/preview/activity-penalties/penalties.ts';
import { previewActivities } from '../../apps/web/app/preview/activities/activities-preview-data.ts';
import {
  getPreviewPage,
  getStandalonePage,
  penaltiesPath,
  previewPages
} from '../../apps/web/app/preview/preview-pages.ts';

test('penalties use a standalone account route outside the six main pages', () => {
  assert.equal(getStandalonePage(penaltiesPath).label, '处罚与申诉');
  assert.equal(getStandalonePage(penaltiesPath + '-other'), undefined);
  assert.equal(getPreviewPage(penaltiesPath), undefined);
  assert.equal(previewPages.length, 6);
  for (const state of [null, 'anything', 'empty-list']) assert.equal(previewScenario(state), 'normal');
  for (const state of ['empty', 'restricted']) assert.equal(previewScenario(state), state);
});

test('past activities keep their own identity and never reuse an active calendar registration', () => {
  const { items } = penalties('normal', {});
  assert.equal(new Set(items.map((i) => i.activity.id)).size, 4);
  for (const { activity } of items) {
    assert.ok(!previewActivities.some((event) => event.id === activity.id));
    assert.equal(activity.initialRegistration, undefined);
    assert.equal(activity.initiallyWithdrawn, activity.canceled ? undefined : true);
    assert.ok(Date.parse(activity.startsAt) < Date.parse(activity.registrationPreviewTime));
  }
  assert.equal(previewActivities.find((event) => event.id === 'fishing').initialRegistration.seatNumber, 5);
  assert.ok(!previewActivities.find((event) => event.id === 'treasure-maps').canceled);
});

test('the balance subtracts completed games and approved reversals but keeps pending and rejected points', () => {
  const normal = penalties('normal', {});
  assert.deepEqual(
    normal.items.map((item) => item.points),
    [1, 1, 2, 1]
  );
  assert.deepEqual(
    [normal.total, normal.revoked, normal.completed, normal.points, normal.restricted],
    [5, 2, 1, 2, false]
  );
  const restricted = penalties('restricted', {});
  assert.deepEqual([restricted.revoked, restricted.points, restricted.restricted], [0, 4, true]);
  const empty = penalties('empty', {});
  assert.deepEqual([empty.items, empty.points, empty.restricted], [[], 0, false]);
});

test('filter by eligibility and prior appeals independently, including rejected appeals still within seven days', () => {
  const { items } = penalties('normal', {});
  const [open, pending, approved, expired] = items;
  assert.equal(open.deadline - open.createdAt, 7 * 86400000);
  assert.deepEqual(filterRecords(items, '全部'), items);
  assert.deepEqual(filterRecords(items, '可申诉'), [open]);
  assert.deepEqual(filterRecords(items, '已申诉'), [pending, approved]);
  for (const blocked of [pending, approved, expired]) {
    assert.equal(blocked.canAppeal, false);
    assert.deepEqual(submitAppeal({}, blocked, '核对时间'), {});
  }
  const restricted = penalties('restricted', {}).items;
  assert.deepEqual(filterRecords(restricted, '可申诉'), [restricted[0], restricted[2]]);
  assert.deepEqual(filterRecords(restricted, '已申诉'), [restricted[1], restricted[2]]);
});

test('only one valid submission can be recorded, without changing the balance or other demo states', () => {
  const original = penalties('normal', {});
  const open = original.items[0];
  for (const reason of ['', ' \n ', 'x'.repeat(1001), '理由\u0000', '理由\u200b']) {
    assert.ok(reasonError(open, reason));
    assert.deepEqual(submitAppeal({}, open, reason), {});
  }
  assert.equal(reasonError(open, '字'.repeat(1000)), undefined);
  const submitted = submitAppeal({}, open, '  已经联系发起人。\n请核实。  ');
  assert.equal(submitAppeal(submitted, open, '另一份理由'), submitted);
  const after = penalties('normal', submitted);
  assert.equal(after.points, original.points);
  assert.deepEqual(filterRecords(after.items, '可申诉'), []);
  assert.equal(filterRecords(after.items, '已申诉')[0].appeal.reason, '已经联系发起人。\n请核实。');
  assert.equal(after.items[0].status, '申诉中');
  assert.equal(penalties('normal', {}).items[0].canAppeal, true);
  assert.equal(penalties('restricted', submitted).items[0].canAppeal, true);
});

test('retry requires a different explanation and keeps the restriction pending review', () => {
  const item = penalties('restricted', {}).items[2];
  assert.equal(item.appeal.status, 'REJECTED');
  assert.deepEqual(submitAppeal({}, item, ' ' + item.appeal.reason + ' '), {});
  const after = penalties('restricted', submitAppeal({}, item, '当天已收到维护通知。'));
  assert.equal(after.items[2].appeal.status, 'PENDING');
  assert.equal(after.items[2].appeal.decisionReason, null);
  assert.equal(after.items[2].canAppeal, false);
  assert.equal(after.restricted, true);
});
