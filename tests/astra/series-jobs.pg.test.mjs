import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { toBeijingPicker } from '@artzoo/domain';
import { maintenance, runMaintenance } from '../../apps/worker/src/maintenance.ts';
import { conflict } from '../../apps/web/server/astra/contract.ts';
import { endpoints } from '../../apps/web/server/astra/routes.ts';
import { dataOf, member, request } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import {
  activityConfirmation as confirm,
  activityDetail as detail,
  activityEffect as effect,
  activityPost as post,
  activityRead as read,
  activityWrite as write,
  registerActivity as register
} from '../fixtures/astra-activities.mjs';
import {
  confirmationOf,
  confirmSeries,
  publishSeries as create,
  seriesEdit
} from '../fixtures/astra-series.mjs';

const minute = 60000,
  day = 86400000;
const base = (Math.floor(Date.now() / minute) + 4 * 24 * 60) * minute;
let isolated, db, host, one, two, friend, admin, owner;
before(async () => {
  isolated = await createAstraDatabase();
  db = isolated.db;
  host = await member(db);
  one = await member(db);
  two = await member(db);
  friend = await member(db, { membership: 'FRIEND' });
  admin = await member(db, { role: 'ADMIN' });
  owner = await member(db, { role: 'SUPER_ADMIN' });
});
after(async () => isolated?.close());

const series = (id) => db.activitySeries.findUniqueOrThrow({ where: { id } });
const periods = (event) =>
  db.activity.findMany({ where: { seriesId: event.seriesId }, orderBy: { periodNumber: 'asc' } });
const active = (activityId) =>
  db.registration.findMany({ where: { activityId, endedAt: null }, orderBy: { seatNumber: 'asc' } });
const notes = (event, source) =>
  db.notification.findMany({ where: { subjectId: { in: event.ids }, source } });
const notice = async (actor, id) =>
  dataOf(await request('inbox/notice', { cookie: actor.cookie, query: { id } }));
const sweep = (now, source = db, report) =>
  runMaintenance(
    source,
    new AbortController().signal,
    new Date(now),
    { activity: maintenance.activity },
    report
  );
const publish = (at, patch = {}) => create(host, { startsAt: toBeijingPicker(at), ...patch });
const book = async (event, people = [one, friend]) => {
  for (const [index, actor] of people.entries()) await register(actor, event, index + 1);
  return detail(host, event.id);
};
async function formed(at, patch = {}, people) {
  const event = await publish(at, patch);
  const filled = await book(event, people);
  await write(host, 'confirm', confirmationOf(filled));
  return event;
}
async function recipients(event, source, expected, subjectId = event.id) {
  const entries = await notes(event, source);
  assert.deepEqual(entries.map((x) => x.recipientId).sort(), expected.map((x) => x.account.id).sort());
  for (const person of expected) {
    const item = entries.find((x) => x.recipientId === person.account.id);
    assert.equal(item.subjectId, subjectId);
    const view = await notice(person, item.id);
    assert.equal(view.target, 'activity');
    assert.equal(view.subjectId, subjectId);
  }
}

test('首期截止前一毫秒不处理，截止瞬间未满整系撤销，重复巡检只给发起者和有效报名者各一条首期通知', async () => {
  const event = await publish(base, { capacity: 3 });
  await book(event);
  await write(one, 'withdraw', confirm(await effect(one, event.id, 'withdraw'), 'withdraw'));
  const close = base - 30 * minute;
  assert.deepEqual(await sweep(close - 1), []);
  assert.equal((await series(event.seriesId)).canceledAt, null);
  assert.deepEqual(await Promise.all([sweep(close), sweep(close)]), [[], []]);
  const state = await series(event.seriesId);
  assert.equal(state.canceledAt.getTime(), close);
  assert.equal(state.confirmedAt, null);
  assert.equal(state.remindedAt, null);
  const rows = await periods(event);
  for (const [index, row] of rows.entries()) {
    assert.equal(row.periodNumber, index + 1);
    assert.equal(row.canceledAt.getTime(), close);
    assert.equal(row.checkedAt.getTime(), close);
    assert.equal((await active(row.id)).length, 0);
    const guest = await detail(null, row.id);
    assert.ok(guest.canceled && guest.seriesCanceled && !guest.confirmed);
    assert.equal(guest.registeredCount, 0);
  }
  const records = await db.registration.findMany({ where: { activityId: event.id } });
  assert.equal(records.find((x) => x.accountId === one.account.id).exit, 'WITHDRAWN');
  assert.equal(records.find((x) => x.accountId === friend.account.id).exit, 'CANCELED');
  await recipients(event, 'activity-auto', [host, friend]);
  await recipients(event, 'activity-remind', []);
  await confirmSeries(host, event, { at: close + 1, status: 409 });
  assert.deepEqual(await sweep(base + 1), []);
  assert.deepEqual(await periods(event), rows);
  await recipients(event, 'activity-auto', [host, friend]);
});

test('满员但未确认只提醒发起者一次，开场仍未确认整系自动取消，自报发起者只收到一次取消', async () => {
  const start = base + 2 * 60 * minute,
    close = start - 30 * minute;
  const event = await publish(start);
  const ready = await book(event, [host, friend]);
  assert.deepEqual(await Promise.all([sweep(close), sweep(close)]), [[], []]);
  assert.deepEqual(await sweep(start - 1), []);
  const pending = await series(event.seriesId);
  assert.equal(pending.remindedAt.getTime(), close);
  assert.equal(pending.canceledAt, null);
  await recipients(event, 'activity-remind', [host]);
  await recipients(event, 'activity-auto', []);
  assert.equal((await active(event.id)).length, 2);
  await write(host, 'confirm', confirmationOf(ready), { at: start, status: 409 });
  assert.deepEqual(await Promise.all([sweep(start), sweep(start)]), [[], []]);
  const canceled = await series(event.seriesId);
  assert.equal(canceled.canceledAt.getTime(), start);
  assert.equal(canceled.confirmedAt, null);
  assert.ok((await periods(event)).every((x) => x.checkedAt && x.canceledAt));
  await recipients(event, 'activity-auto', [host, friend]);
  await recipients(event, 'activity-remind', [host]);
  await recipients(event, 'activity-formed', []);
});

test('收到提醒后到首期开场前仍可确认。后台迟到巡检不重复提醒，也不会误取消任一期', async () => {
  const start = base + 4 * 60 * minute;
  const event = await publish(start);
  const ready = await book(event);
  assert.deepEqual(await sweep(start - 30 * minute), []);
  await recipients(event, 'activity-remind', [host]);
  await write(host, 'confirm', confirmationOf(ready), { at: start - 1 });
  const state = await series(event.seriesId);
  assert.equal(state.confirmedAt.getTime(), start - 1);
  assert.deepEqual(await sweep(start), []);
  const rows = await periods(event);
  assert.equal(rows[0].checkedAt.getTime(), start);
  assert.ok(rows.slice(1).every((row) => row.checkedAt === null));
  assert.deepEqual(await sweep(start + 15 * day), []);
  assert.ok((await periods(event)).every((row) => row.checkedAt && !row.canceledAt));
  for (const item of rows) assert.equal((await active(item.id)).length, 2);
  await recipients(event, 'activity-remind', [host]);
  await recipients(event, 'activity-formed', [one, friend]);
  await recipients(event, 'activity-auto', []);
});

test('后台整系取消中断时全部回滚，重试提交一次，首次迟至开场不补发确认提醒', async () => {
  const start = base + 6 * 60 * minute;
  const event = await publish(start);
  await book(event);
  const before = await periods(event);
  let observed = false;
  const inject = {
    activity: db.activity,
    $transaction(work) {
      return db.$transaction(async (tx) => {
        await work(tx);
        const count = await tx.activity.count({
          where: { seriesId: event.seriesId, canceledAt: { not: null } }
        });
        const notices = await tx.notification.count({
          where: { subjectId: event.id, source: 'activity-auto' }
        });
        observed = count === event.ids.length && notices === 3;
        throw Error('模拟提交中断');
      });
    }
  };
  const issues = [];
  assert.deepEqual(await sweep(start, inject, (issue) => issues.push(issue)), ['activity']);
  assert.ok(observed);
  assert.deepEqual(
    issues.map((x) => x.id),
    [event.id]
  );
  assert.equal((await series(event.seriesId)).canceledAt, null);
  assert.deepEqual(await periods(event), before);
  assert.equal((await active(event.id)).length, 2);
  await recipients(event, 'activity-auto', []);
  assert.deepEqual(await sweep(start + 1), []);
  await recipients(event, 'activity-auto', [host, one, friend]);
  await recipients(event, 'activity-remind', []);
});

test('成团后仅可在全员同意下改单期开场，距原开场不足四小时或新开场不足半小时仍可，时间冲突整次拒绝', async () => {
  const start = base + 8 * 60 * minute;
  const event = await formed(start);
  const before = await periods(event);
  const first = await detail(host, event.id);
  const at = start - 2 * minute;
  const startsAt = toBeijingPicker(start - minute);
  const agreed = { rescheduleAgreed: true };
  for (const actor of [one, admin, owner]) {
    await write(actor, 'edit', seriesEdit(first, { startsAt }, agreed), { at, status: 403 });
  }
  for (const patch of [
    { title: '换名字' },
    { duration: 120 },
    { capacity: 3 },
    { mode: 'SINGLE' },
    { kind: 'duty' },
    { periodCount: 4 },
    { artwork: '' },
    { weekdays: [1] }
  ])
    await write(host, 'edit', seriesEdit(first, patch), { at, status: 400 });
  await write(host, 'edit', seriesEdit(first, { startsAt }), { at, status: 400 });
  await write(host, 'edit', seriesEdit(first, { startsAt }, { rescheduleAgreed: false }), {
    at,
    status: 400
  });
  await write(host, 'edit', seriesEdit(first, { startsAt: toBeijingPicker(at) }, agreed), {
    at,
    status: 400
  });
  await write(
    host,
    'edit',
    seriesEdit(first, { startsAt: toBeijingPicker(start + 7 * day - 30 * minute) }, agreed),
    { at, status: 409 }
  );
  assert.deepEqual(await periods(event), before);
  const input = seriesEdit(first, { startsAt }, { ...agreed, requestId: randomUUID() });
  const result = await write(host, 'edit', input, { at });
  assert.deepEqual(await write(host, 'edit', input, { at }), result);
  assert.deepEqual(result.ids, [event.id]);
  const changed = await periods(event);
  assert.deepEqual(changed.slice(1), before.slice(1));
  assert.equal(changed[0].periodNumber, 1);
  assert.equal(changed[0].startsAt.getTime(), start - minute);
  assert.equal(changed[0].endsAt.getTime(), start + 89 * minute);
  assert.equal(changed[0].scheduleVersion, first.scheduleVersion + 1);
  await recipients(event, 'activity-updated', [one, friend]);
  await write(host, 'edit', inputWithNewId(input), { at, status: 409 });
  const live = await detail(host, event.id);
  await write(host, 'edit', seriesEdit(live, { requirements: '已经开始' }), {
    at: start - minute,
    status: 409
  });
  await effect(host, event.id, 'cancel', { at: start - minute, status: 409 });
});

const inputWithNewId = (input) => ({ ...input, requestId: randomUUID() });

test('取消一期保留原编号与其余名单。改期并改说明只触达一次，已开场和已取消的期次不跟改', async () => {
  const start = base + 10 * 60 * minute;
  const event = await formed(start, { periodCount: 5 }, [host, friend]);
  const initial = await periods(event);
  const at = start + 5 * minute;
  const [, second, third, fourth] = initial;
  const proposal = await effect(host, second.id, 'cancel', { at });
  assert.equal(proposal.points, null);
  const body = confirm(proposal, 'cancel');
  await write(host, 'cancel', body, { at, status: 400 });
  await write(host, 'cancel', { ...body, agreed: false }, { at, status: 400 });
  const input = { ...body, agreed: true, requestId: randomUUID() };
  await write(admin, 'cancel', input, { at, status: 403 });
  await write(host, 'cancel', { ...input, rosterVersion: input.rosterVersion + 1 }, { at, status: 409 });
  const canceled = await write(host, 'cancel', input, { at });
  assert.deepEqual(await write(host, 'cancel', input, { at }), canceled);
  await write(host, 'cancel', inputWithNewId(input), { at, status: 409 });
  const current = await periods(event);
  assert.equal(current.length, 5);
  assert.deepEqual(
    current.map((x) => x.periodNumber),
    [1, 2, 3, 4, 5]
  );
  assert.equal((await series(event.seriesId)).canceledAt, null);
  for (const [i, row] of current.entries()) {
    const snapshot = await detail(friend, row.id);
    assert.equal(snapshot.period.total, 5);
    assert.equal(snapshot.period.number, i + 1);
    assert.ok(snapshot.confirmed && !snapshot.seriesCanceled);
    assert.equal(snapshot.canceled, i === 1);
    if (i === 1) {
      assert.equal((await active(row.id)).length, 0);
      assert.ok(!snapshot.registration);
      await write(host, 'edit', seriesEdit(snapshot, { requirements: '不可再编辑' }), { at, status: 409 });
    } else {
      assert.equal((await active(row.id)).length, 2);
      assert.deepEqual(row, initial[i]);
    }
  }
  await recipients(event, 'activity-canceled', [friend], second.id);

  const thirdView = await detail(host, third.id);
  const explanation = {
    startsAt: toBeijingPicker(second.startsAt),
    agenda: [
      { minutesAfterStart: 0, description: '集合' },
      { minutesAfterStart: 50, description: '新安排' }
    ],
    requirements: '新的说明'
  };
  const revise = seriesEdit(thirdView, explanation, { rescheduleAgreed: true, requestId: randomUUID() });
  const updated = await write(host, 'edit', revise, { at });
  assert.deepEqual(await write(host, 'edit', revise, { at }), updated);
  assert.deepEqual(updated.ids, [third.id]);
  const changed = await periods(event);
  assert.deepEqual(changed.slice(0, 2), current.slice(0, 2));
  assert.equal(changed[2].startsAt.getTime(), second.startsAt.getTime());
  assert.equal(changed[2].periodNumber, 3);
  for (const [i, row] of changed.entries()) {
    if (i < 2) continue;
    assert.deepEqual(row.agenda, explanation.agenda);
    assert.equal(row.requirements, explanation.requirements);
    assert.equal(row.scheduleVersion, current[i].scheduleVersion + 1);
    if (i !== 2) assert.equal(row.startsAt.getTime(), current[i].startsAt.getTime());
  }
  await recipients(event, 'activity-updated', [friend], third.id);
  await write(host, 'edit', seriesEdit(fourth, { requirements: '旧版本不能覆盖' }), { at, status: 409 });
  const visible = await read(friend, 'mine', { period: 'current', category: '我报名的' }, { at });
  assert.ok(!visible.items.some((item) => item.id === second.id));
  const history = await read(friend, 'mine', { period: 'history', category: '我报名的' }, { at });
  assert.ok(history.items.some((item) => item.id === second.id && item.canceled));
});

test('两个期次同时修改说明，一次成功覆盖所有未来场次，另一份旧草稿冲突不再触达', async () => {
  const start = base + 12 * 60 * minute;
  const event = await formed(start);
  const [a, b] = await Promise.all(event.ids.slice(0, 2).map((id) => detail(host, id)));
  const plans = [a, b].map((item, i) => seriesEdit(item, { requirements: '共同要求' + i }));
  const attempts = await Promise.all(plans.map((input) => post(host, 'edit', input)));
  assert.deepEqual(attempts.map((r) => r.status).sort(), [200, 409]);
  const i = attempts.findIndex((r) => r.status === 200);
  const result = await dataOf(attempts[i]);
  assert.deepEqual(result.ids, [plans[i].id]);
  for (const row of await periods(event)) {
    assert.equal(row.requirements, plans[i].draft.requirements);
    assert.equal(row.scheduleVersion, a.scheduleVersion + 1);
  }
  await recipients(event, 'activity-updated', [one, friend], plans[i].id);
});

test('说明联动写入失败时不留半份版本或通知，原请求重试可用', async () => {
  const creator = await member(db);
  const event = await create(creator, { periodCount: 4 });
  await book(event);
  await confirmSeries(creator, event);
  const before = await periods(event);
  const target = await detail(creator, event.ids[2]);
  const body = seriesEdit(target, { requirements: '重试后一起生效' }, { requestId: randomUUID() });
  const path = 'activities/edit',
    api = endpoints[path];
  let observed = false;
  const registry = {
    [path]: {
      ...api,
      async run(tx, ctx) {
        await api.run(tx, ctx);
        const rows = await tx.activity.count({
          where: { seriesId: event.seriesId, requirements: body.draft.requirements }
        });
        const messages = await tx.notification.count({
          where: { subjectId: target.id, source: 'activity-updated' }
        });
        observed = rows === 4 && messages === 2;
        conflict();
      }
    }
  };
  await write(creator, 'edit', body, { registry, status: 409 });
  assert.ok(observed);
  assert.deepEqual(await periods(event), before);
  await recipients(event, 'activity-updated', []);
  await write(creator, 'edit', body);
  assert.ok((await periods(event)).every((row) => row.requirements === body.draft.requirements));
  await recipients(event, 'activity-updated', [one, friend], target.id);
});
