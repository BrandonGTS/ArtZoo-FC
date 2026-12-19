import assert from 'node:assert/strict';
import test from 'node:test';
import { activityLifecycleExamples } from '../../apps/web/app/preview/activities/activities-preview-data.ts';
import {
  attendanceFor,
  decide,
  includeExamples,
  initialReviews,
  latest,
  requestAttendance,
  requestPenalty,
  resultsFor,
  reviewActivity,
  reviewNotice,
  reviewOutcome,
  reviewQueue,
  standingFor
} from '../../apps/web/app/preview/activity-penalties/reviews.ts';
import {
  setStatus,
  visibleNotices,
  inboxPage,
  initialView
} from '../../apps/web/app/preview/messages/inbox.ts';

const now = Date.parse('2026-12-18T07:00:00Z');
const resolve = (list, review, yes = true, message = '核对完成', admin = true) =>
  decide(list, review.id, admin, '处理人', yes, message, now);
const standing = (list, member = 'guest', state = 'normal') => standingFor(list, member, state);
const trip = activityLifecycleExamples.find((item) => item.id === 'preview-attendance-correction');

test('a member opening penalties does not add appeals, and only staff can see the shared queue', () => {
  let cases = initialReviews(true);
  const pending = (list, scenarios = {}) =>
    reviewQueue(list, true, scenarios).filter((r) => r.appeal.status === 'PENDING');
  const original = pending(cases);
  assert.deepEqual(reviewQueue(cases, false, {}), []);
  assert.equal(original.length, 4);
  const available = standing(cases).items.find((r) => r.canAppeal);
  assert.ok(available);
  assert.deepEqual(pending(cases), original);
  const switched = includeExamples(cases, 'owner', 'restricted');
  assert.equal(pending(switched, { owner: 'restricted' }).length, 4);
  assert.deepEqual(pending(switched), original);
  cases = requestPenalty(cases, 'guest', available, '这是刚提交的申诉');
  assert.equal(pending(cases).length, 5);
  for (const entry of pending(cases)) {
    assert.ok(['owner', 'guest', 'friend'].includes(entry.member));
    cases = resolve(cases, entry, false);
    assert.equal(resultsFor(cases, entry.member).filter((r) => r.id === entry.id).length, 1);
  }
  assert.deepEqual(pending(cases), []);
  assert.equal(reviewQueue(cases, true, {}).length, original.length + 2);
});

test('a decision belongs to one member and one scenario; an invalid, repeated or unauthorized action cannot alter a balance', () => {
  const examples = initialReviews(false);
  const [record, , settled, expired] = standing(examples).items;
  assert.equal(requestPenalty(examples, 'guest', expired, '已经过期'), examples);
  assert.equal(requestPenalty(examples, 'guest', settled, '已处理'), examples);
  const sent = requestPenalty(examples, 'guest', record, ' 请核对集合时间。 ');
  const first = latest(sent, 'guest', record.id);
  assert.equal(first.appeal.reason, '请核对集合时间。');
  assert.equal(reviewOutcome(first), '待处理');
  assert.equal(first.notifiedAt, undefined);
  assert.equal(requestPenalty(sent, 'guest', record, '重复提交'), sent);
  assert.equal(resolve(sent, first, true, '未授权', false), sent);
  for (const reason of [' ', 'x'.repeat(1001), '理由\u0000', '\u200b'])
    assert.equal(resolve(sent, first, false, reason), sent);
  const done = resolve(sent, first, true, ' 核实通过 ');
  assert.equal(standing(done).points, 1);
  assert.equal(standing(done).items[0].status, '已撤销');
  assert.equal(standing(done, 'owner').points, 2);
  assert.equal(standing(done, 'guest', 'restricted').points, 4);
  assert.equal(standing(done, 'guest', 'empty').items.length, 0);
  assert.equal(resolve(done, first, false), done);
  assert.equal(requestPenalty(done, 'guest', record, '原会话重复提交'), done);
  assert.equal(first.appeal.status, 'PENDING');
  const result = latest(done, 'guest', record.id);
  assert.equal(result.appeal.decisionReason, '核实通过');
  assert.equal(result.notifiedAt, now);
});

test('retry needs new information, keeps all previous decisions and releases a 4-point restriction only on approval', () => {
  const base = includeExamples([], 'guest', 'restricted');
  const current = (list) => standing(list, 'guest', 'restricted');
  const original = current(base).items[2];
  assert.equal(requestPenalty(base, 'guest', original, ' ' + original.appeal.reason), base);
  const sent = requestPenalty(base, 'guest', original, '新增维护公告');
  assert.equal(current(sent).restricted, true);
  const denied = resolve(sent, sent[0], false, '需要核对当天记录');
  const record = current(denied).items[2];
  assert.equal(record.canAppeal, true);
  assert.equal(requestPenalty(denied, 'guest', record, '新增维护公告'), denied);
  const again = requestPenalty(denied, 'guest', record, '当天记录已补交');
  assert.equal(requestPenalty(again, 'guest', record, '补交两次'), again);
  assert.equal(current(again).points, 4);
  const approved = resolve(again, again[0]);
  assert.equal(current(approved).points, 2);
  assert.equal(current(approved).restricted, false);
  assert.equal(current(approved).items[2].activity.canceled, true);
  const history = approved.filter((r) => r.member === 'guest' && r.record.id === original.id);
  assert.equal(new Set(history.map((r) => r.id)).size, 3);
  assert.deepEqual(history.map(reviewOutcome), ['已撤销', '已驳回', '已驳回']);
  assert.equal(history[1].appeal.decisionReason, '需要核对当天记录');
  assert.equal(includeExamples(approved, 'guest', 'restricted'), approved);
});

test('attendance changes require an ended activity, a valid seat and a single pending request; only approvals change points', () => {
  const ask = (list, from = 'ABSENT', reason = '当晚已到场', activity = trip, seat = 4) =>
    requestAttendance(list, 'owner', activity, seat, from, reason);
  const empty = [];
  const beforeStart = { ...trip, registrationPreviewTime: trip.startsAt };
  for (const activity of [
    beforeStart,
    { ...trip, canceled: true },
    { ...trip, registrationPreviewTime: 'invalid' },
    { ...trip, initialRegistration: undefined },
    { ...trip, registeredCount: 2 }
  ])
    assert.equal(ask(empty, 'ABSENT', '说明', activity), empty);
  for (const seat of [0, 1, 4.5, NaN, 5]) assert.equal(ask(empty, 'ABSENT', '说明', trip, seat), empty);
  assert.equal(ask(empty, 'PRESENT'), empty);
  assert.equal(ask(empty, 'ABSENT', '\n'), empty);
  const first = ask(empty);
  assert.equal(ask(first), first);
  assert.equal(first[0].record.requested, 'PRESENT');
  assert.equal(standing(first, 'owner').points, 2);
  const rejected = resolve(first, first[0], false);
  assert.equal(standing(rejected, 'owner').points, 2);
  const retry = ask(rejected);
  const done = resolve(retry, retry[0]);
  assert.equal(reviewOutcome(done[0]), '已更正');
  assert.equal(ask(done), done);
  assert.equal(attendanceFor(done, 'owner', trip.id, 4).status, 'PRESENT');
  assert.equal(standing(done, 'owner').points, 0);
  assert.equal(standing(done, 'guest').points, 2);
  const reverse = ask(done, 'PRESENT', '实际缺席');
  assert.equal(reverse[0].record.requested, 'ABSENT');
  assert.equal(standing(resolve(reverse, reverse[0]), 'owner').points, 2);
  assert.equal(trip.attendance[4], undefined);
});

test('a staff view keeps the applicant seat, status and original attendance without offering personal actions', () => {
  const pending = requestAttendance([], 'owner', trip, 4, 'ABSENT', '当晚已到场');
  const before = reviewActivity(pending[0], '白桃乌龙');
  assert.notEqual(before.id, trip.id);
  assert.equal(before.initialRegistration, undefined);
  assert.equal(before.owned, false);
  assert.equal(before.registeredCount, 4);
  assert.equal(before.registrationSeats[3].member.name, '白桃乌龙');
  assert.equal(before.attendance[4].status, 'ABSENT');
  const after = reviewActivity(resolve(pending, pending[0])[0], '白桃乌龙');
  assert.equal(after.attendance[4].status, 'PRESENT');
  assert.equal(trip.initialRegistration.seatNumber, 4);
  assert.equal(trip.registeredCount, 3);
  assert.equal(trip.attendance[4], undefined);
  const example = initialReviews(true).find((r) => 'seat' in r.record);
  assert.equal(reviewActivity(example, '申诉人').registeredCount, 8);
});

test('handled reviews produce independent system receipts with the normal read, filter and delete behavior', () => {
  const list = initialReviews(true);
  const first = list.find((r) => r.member === 'guest' && r.appeal.status === 'PENDING');
  assert.deepEqual(resultsFor(list, 'owner'), []);
  const rejected = resolve(list, first, false);
  const sent = requestPenalty(rejected, 'guest', standing(rejected).items[0], '已补交记录');
  const approved = resolve(sent, sent[0]);
  for (const id of [null, 'owner', 'friend']) assert.deepEqual(resultsFor(approved, id), []);
  const results = resultsFor(approved, 'guest');
  const messages = results.map((r) => reviewNotice(r, now));
  assert.deepEqual(
    messages.map((m) => [m.type, m.target, m.name, m.text, m.time, m.day]),
    [
      ['系统', 'appeal', '处罚申诉', '已撤销', '刚刚', 0],
      ['系统', 'appeal', '处罚申诉', '已驳回', '刚刚', 0]
    ]
  );
  assert.equal(reviewNotice(results[0], Date.parse('2026-12-19T00:00:00+08:00')).day, 1);
  assert.equal(reviewNotice(results[0], now + 172800000).day, 2);
  assert.equal(messages.length, 2);
  const view = { ...initialView, category: '系统', only: true };
  const marks = setStatus({}, [messages[0].id], 'read');
  const items = visibleNotices(messages, marks);
  assert.equal(inboxPage(items, view).unread.length, 1);
  assert.equal(inboxPage(items, view, messages[0].id).rows.length, 2);
  const deleted = setStatus(marks, [messages[1].id], 'deleted');
  assert.equal(visibleNotices(messages, setStatus(deleted, [messages[1].id], 'unread')).length, 1);
  assert.equal(standing(approved).items[0].status, '已撤销');
});
