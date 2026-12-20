import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { toBeijingPicker } from '@artzoo/domain';
import { maintenance, runMaintenance } from '../../apps/worker/src/maintenance.ts';
import { dataOf, member, request } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import {
  activityConfirmation as confirm,
  activityDetail as detail,
  activityDraft as draft,
  activityEffect as effect,
  activityPost as post,
  activityWrite as write,
  publishActivity as create,
  registerActivity as register,
  scheduleOf
} from '../fixtures/astra-activities.mjs';

const minute = 60000;
const start = (Math.floor(Date.now() / minute) + 3 * 24 * 60) * minute;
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
const event = (patch = {}, at = start) => create(host, { startsAt: toBeijingPicker(at), ...patch });
const row = (id) => db.activity.findUniqueOrThrow({ where: { id } });
const registered = (id) => db.registration.findUniqueOrThrow({ where: { id } });
const records = (activityId) => db.registration.findMany({ where: { activityId } });
const notes = (subjectId, source) =>
  db.notification.findMany({ where: { subjectId, source }, orderBy: { seq: 'asc' } });
const notice = async (actor, id, status = 200) =>
  dataOf(await request('inbox/notice', { cookie: actor.cookie, query: { id } }), status);
const approval = (activity) => ({ ...scheduleOf(activity), rosterVersion: activity.rosterVersion });
const cancelPlan = async (actor, id) => confirm(await effect(actor, id, 'cancel'), 'cancel');
const withdraw = async (actor, id) =>
  write(actor, 'withdraw', confirm(await effect(actor, id, 'withdraw'), 'withdraw'));
const sweep = (now, source = db, report, signal = new AbortController().signal) =>
  runMaintenance(source, signal, new Date(now), { activity: maintenance.activity }, report);

test('开场前一毫秒不处理，恰到开场并发巡检只自动取消缺员且未继续的游戏，发起者自报不重复触达', async () => {
  const short = await event({ capacity: 3 });
  const full = await event({ kind: 'duty' });
  const kept = await event({ capacity: 2 });
  const offline = await event({ kind: 'offline', capacity: 10 });
  const future = await event({}, start + 24 * 60 * minute);
  const canceled = await event();
  await register(host, short, 1);
  await register(friend, short, 2);
  const leave = await register(two, short, 3);
  await withdraw(two, short.id);
  for (const [actor, n, job] of [
    [host, 1, '骑士'],
    [one, 2, '贤者'],
    [two, 3, '武士'],
    [friend, 4, '龙骑士']
  ])
    await register(actor, full, n, job);
  const joined = await register(one, kept, 1);
  await write(host, 'continue', approval(joined), { at: start - 30 * minute });
  await register(one, offline);
  await write(host, 'cancel', await cancelPlan(host, canceled.id));
  const originalCanceled = await row(canceled.id);
  assert.deepEqual(await sweep(start - 1), []);
  assert.equal((await row(short.id)).checkedAt, null);
  assert.deepEqual(await Promise.all([sweep(start), sweep(start)]), [[], []]);
  const result = await row(short.id);
  assert.equal(result.cancelCause, 'AUTOMATIC');
  assert.equal(result.canceledAt.getTime(), start);
  assert.equal(result.checkedAt.getTime(), start);
  const entries = await records(short.id);
  assert.equal(entries.filter((x) => x.exit === 'CANCELED' && x.endedAt.getTime() === start).length, 2);
  assert.equal((await registered(leave.registration.id)).exit, 'WITHDRAWN');
  const automatic = await notes(short.id, 'activity-auto');
  assert.deepEqual(automatic.map((n) => n.recipientId).sort(), [host.account.id, friend.account.id].sort());
  for (const actor of [host, friend]) {
    const item = automatic.find((n) => n.recipientId === actor.account.id);
    assert.equal(item.type, actor === host ? '我的招募' : '我的报名');
    const shown = await notice(actor, item.id);
    assert.equal(shown.target, 'activity');
    assert.equal(shown.subjectId, short.id);
    await notice(two, item.id, 404);
  }
  assert.equal((await detail(null, short.id)).registeredCount, 0);
  assert.ok((await detail(one, short.id)).canceled);
  await effect(host, short.id, 'cancel', { status: 409 });
  await effect(friend, short.id, 'withdraw', { status: 409 });
  for (const item of [full, kept, offline]) {
    const saved = await row(item.id);
    assert.equal(saved.canceledAt, null);
    assert.equal(saved.checkedAt.getTime(), start);
    assert.equal((await notes(item.id, 'activity-auto')).length, 0);
  }
  assert.equal((await detail(null, full.id)).registeredCount, 4);
  assert.ok((await detail(null, kept.id)).continued);
  assert.equal((await row(future.id)).checkedAt, null);
  assert.deepEqual(await row(canceled.id), originalCanceled);
  assert.deepEqual(await sweep(start + 1), []);
  assert.deepEqual(await row(short.id), result);
  assert.equal((await notes(short.id, 'activity-auto')).length, 2);
});

test('后台逐场提交，单场中断回滚不影响同批其他场，重试仅补失败项，已中止的任务不执行', async () => {
  const now = start + 60 * minute;
  const failed = await event({ capacity: 2 }, now - minute);
  const normal = await event({ capacity: 2 }, now);
  const joined = await register(friend, failed, 1);
  const errors = [];
  let first = true,
    staged = false;
  const inject = {
    activity: db.activity,
    $transaction(work) {
      return db.$transaction(async (tx) => {
        const value = await work(tx);
        if (first) {
          first = false;
          const item = await tx.activity.findUniqueOrThrow({ where: { id: failed.id } });
          const updated = await tx.registration.findUniqueOrThrow({ where: { id: joined.registration.id } });
          const messages = await tx.notification.count({
            where: { subjectId: failed.id, source: 'activity-auto' }
          });
          staged = item.cancelCause === 'AUTOMATIC' && updated.exit === 'CANCELED' && messages === 2;
          throw new Error('测试中断');
        }
        return value;
      });
    }
  };
  assert.deepEqual(await sweep(now, db, undefined, AbortSignal.abort()), []);
  assert.equal((await row(failed.id)).checkedAt, null);
  assert.deepEqual(await sweep(now, inject, (issue) => errors.push(issue)), ['activity']);
  assert.ok(staged);
  assert.equal(errors.length, 1);
  assert.equal(errors[0].id, failed.id);
  assert.equal(errors[0].step, 'activity');
  assert.ok(!JSON.stringify(errors).includes('测试中断'));
  assert.equal((await row(failed.id)).canceledAt, null);
  assert.equal((await registered(joined.registration.id)).endedAt, null);
  assert.equal((await notes(failed.id, 'activity-auto')).length, 0);
  const saved = await row(normal.id);
  assert.equal(saved.cancelCause, 'AUTOMATIC');
  assert.equal((await notes(normal.id, 'activity-auto')).length, 1);
  assert.deepEqual(await sweep(now + 1), []);
  assert.equal((await row(failed.id)).cancelCause, 'AUTOMATIC');
  assert.equal((await notes(failed.id, 'activity-auto')).length, 2);
  assert.deepEqual(await row(normal.id), saved);
});

test('限量巡检首批只取 100 场，下一轮继续，线下不会误取消', async () => {
  const now = start + 2 * 60 * minute;
  const rows = Array.from({ length: 103 }, (_, i) => ({
    id: randomUUID(),
    kind: 'offline',
    creatorId: host.account.id,
    title: '批量开场' + i,
    address: '集合点',
    agenda: [{ minutesAfterStart: 0, description: '开场' }],
    requirements: '请到场',
    startsAt: new Date(now),
    endsAt: new Date(now + minute),
    registrationClosesAt: new Date(now)
  }));
  await db.activity.createMany({ data: rows });
  const range = { id: { in: rows.map((x) => x.id) } };
  assert.deepEqual(await sweep(now), []);
  assert.equal(await db.activity.count({ where: { ...range, checkedAt: null } }), 3);
  assert.deepEqual(await sweep(now + 1), []);
  assert.equal(
    await db.activity.count({ where: { ...range, checkedAt: { not: null }, canceledAt: null } }),
    103
  );
});

test('只有正式发起人能继续举办，须在截止后且开场前未满员。每次决定去重且静默，改期清除决定', async () => {
  const closing = start - 30 * minute;
  const single = await event({ capacity: 2 });
  const first = await register(friend, single, 1);
  const plan = { ...approval(first), requestId: randomUUID() };
  const original = (await notes(single.id)).length;
  await write(null, 'continue', plan, { status: 401, at: closing });
  for (const actor of [one, friend, admin, owner])
    await write(actor, 'continue', plan, { status: 403, at: closing });
  await write(host, 'continue', plan, { status: 409, at: closing - 1 });
  await write(host, 'continue', plan, { status: 409, at: start });
  await write(host, 'continue', { ...plan, rosterVersion: 0 }, { status: 409, at: closing });
  const result = await write(host, 'continue', plan, { at: closing });
  assert.deepEqual(await write(host, 'continue', plan, { at: closing + 1 }), result);
  assert.equal(result.scheduleVersion, first.scheduleVersion + 1);
  assert.equal(result.rosterVersion, first.rosterVersion);
  await write(host, 'continue', approval(result), { at: closing + 1, status: 409 });
  assert.equal((await notes(single.id)).length, original);
  assert.equal((await row(single.id)).continuedAt.getTime(), closing);
  const full = await event({ capacity: 1 });
  const filled = await register(friend, full, 1);
  await write(host, 'continue', approval(filled), { at: closing, status: 409 });
  const offline = await event({ kind: 'offline', registrationLeadMinutes: 30 });
  await write(host, 'continue', { ...scheduleOf(offline), rosterVersion: 0 }, { at: closing, status: 409 });
  const empty = await event();
  const saved = await write(host, 'continue', { ...scheduleOf(empty), rosterVersion: 0 }, { at: start - 1 });
  const change = { ...scheduleOf(saved), draft: draft({ startsAt: toBeijingPicker(start + 240 * minute) }) };
  await write(host, 'edit', change, { at: start - 1 });
  assert.equal((await row(empty.id)).continuedAt, null);
  assert.equal((await detail(null, empty.id)).continued, false);
  const lowered = await member(db);
  const originalEvent = await create(lowered, { startsAt: toBeijingPicker(start) });
  await db.account.update({ where: { id: lowered.account.id }, data: { membership: 'FRIEND' } });
  for (const action of ['cancel', 'continue']) {
    await write(
      lowered,
      action,
      { ...scheduleOf(originalEvent), rosterVersion: 0, expectedPoints: null },
      { at: closing, status: 403 }
    );
  }
  await effect(lowered, originalEvent.id, 'cancel', { status: 403 });
});

test('取消确认绑定安排、名单和预估。新报名或改稿使旧确认失效，读取与写入都拒绝代管', async () => {
  const data = draft({ startsAt: toBeijingPicker(start), capacity: 4 });
  const activity = await create(host, data);
  const first = await effect(host, activity.id, 'cancel');
  assert.equal(first.points, null);
  assert.equal(first.rosterVersion, 0);
  assert.equal(first.id, activity.id);
  await register(one, activity, 1);
  await write(host, 'cancel', confirm(first, 'cancel'), { status: 409 });
  const previous = await cancelPlan(host, activity.id);
  const changed = await write(host, 'edit', {
    ...scheduleOf(activity),
    draft: { ...data, title: '改后标题' }
  });
  await write(host, 'cancel', previous, { status: 409 });
  await register(friend, changed, 2);
  await register(host, changed, 3);
  await register(two, changed, 4);
  await withdraw(two, activity.id);
  const current = await cancelPlan(host, activity.id);
  const body = { ...current, requestId: randomUUID() };
  for (const actor of [one, admin, owner, friend]) {
    await effect(actor, activity.id, 'cancel', { status: 403 });
    await write(actor, 'cancel', body, { status: 403 });
  }
  await write(null, 'cancel', body, { status: 401 });
  await write(host, 'cancel', { ...body, expectedPoints: undefined }, { status: 400 });
  await write(host, 'cancel', { ...body, expectedPoints: 1 }, { status: 409 });
  await write(host, 'cancel', body, { status: 409, at: start });
  assert.equal((await detail(host, activity.id)).registeredCount, 3);
  const [a, b] = await Promise.all([write(host, 'cancel', body), write(host, 'cancel', body)]);
  assert.deepEqual(a, b);
  assert.equal(a.scheduleVersion, changed.scheduleVersion + 1);
  assert.equal(a.rosterVersion, current.rosterVersion + 1);
  const saved = await row(activity.id);
  assert.equal(saved.cancelCause, 'HOST');
  assert.ok(saved.checkedAt && saved.canceledAt);
  const all = await records(activity.id);
  assert.equal(all.filter((r) => r.exit === 'CANCELED' && r.endedAt).length, 3);
  assert.equal(all.find((r) => r.accountId === two.account.id).exit, 'WITHDRAWN');
  const alerts = await notes(activity.id, 'activity-canceled');
  assert.deepEqual(alerts.map((x) => x.recipientId).sort(), [one.account.id, friend.account.id].sort());
  assert.ok(alerts.every((x) => x.type === '我的报名'));
  const entry = alerts.find((item) => item.recipientId === friend.account.id);
  const shown = await notice(friend, entry.id);
  assert.equal(shown.target, 'activity');
  assert.equal(shown.subjectId, activity.id);
  assert.match(shown.text, /改后标题/);
  await write(host, 'cancel', current, { status: 409 });
  await effect(one, activity.id, 'withdraw', { status: 409 });
  const detailAfter = await detail(one, activity.id);
  assert.ok(detailAfter.canceled && !detailAfter.registration);
  assert.equal(detailAfter.registeredCount, 0);
  assert.ok(detailAfter.registrationSeats.every((s) => !s.occupied));
});

test('取消和新报名竞争，先完成的决定生效，另一请求不能绕过名单确认', async () => {
  const activity = await event({ kind: 'offline', capacity: 2 });
  await register(friend, activity);
  const plan = await cancelPlan(host, activity.id);
  const pair = await Promise.all([post(host, 'cancel', plan), post(one, 'register', scheduleOf(activity))]);
  assert.deepEqual(pair.map((x) => x.status).sort(), [200, 409]);
  const saved = await row(activity.id);
  if (pair[0].status === 200) {
    assert.equal(saved.cancelCause, 'HOST');
    assert.equal((await records(activity.id)).length, 1);
    assert.equal((await notes(activity.id, 'activity-canceled')).length, 1);
  } else {
    assert.equal(saved.canceledAt, null);
    assert.equal((await detail(friend, activity.id)).registeredCount, 2);
    assert.equal((await notes(activity.id, 'activity-canceled')).length, 0);
  }
});

test('线下变更时间、仅截止、地点和集合说明都触达在册者，排除已退出与本人，通知按最新标题重读且无私密地址', async () => {
  let fields = draft({
    kind: 'offline',
    startsAt: toBeijingPicker(start),
    location: '线下地点一',
    meeting: '集合说明一',
    registrationLeadMinutes: 30
  });
  let current = await create(host, fields);
  const id = current.id;
  const participant = await register(friend, current);
  await register(host, current);
  await register(two, current);
  await withdraw(two, id);
  const enrolled = await notes(id, 'activity-enrolled');
  assert.equal(enrolled.length, 2);
  assert.ok(enrolled.every((item) => item.recipientId !== host.account.id));
  assert.equal((await notes(id, 'activity-joined')).length, 2);
  let count = 0;
  for (const patch of [
    { meeting: '集合说明二' },
    { location: '线下地点二' },
    { registrationLeadMinutes: 45 },
    { duration: 120 },
    { startsAt: toBeijingPicker(start + 90 * minute) }
  ]) {
    fields = { ...fields, ...patch };
    const input = { ...scheduleOf(current), draft: fields, requestId: randomUUID() };
    const options = { at: start - 60 * minute };
    current = await write(host, 'edit', input, options);
    assert.deepEqual(await write(host, 'edit', input, options), current);
    const changed = await notes(id, 'activity-updated');
    assert.equal(changed.length, ++count);
    assert.ok(changed.every((x) => x.recipientId === friend.account.id && x.type === '我的报名'));
  }
  assert.equal((await registered(participant.registration.id)).freeWithdrawal, false);
  await write(host, 'edit', {
    ...scheduleOf(current),
    draft: { ...fields, title: '最新线下聚会名称', requirements: '请留意更新' }
  });
  const changes = await notes(id, 'activity-updated');
  assert.equal(changes.length, count);
  const first = await notice(friend, changes[0].id);
  assert.equal(first.target, 'activity');
  assert.equal(first.subjectId, id);
  assert.match(first.text, /最新线下聚会名称/);
  const text = JSON.stringify(first);
  assert.ok(!text.includes(fields.location) && !text.includes(fields.meeting));
  assert.equal((await detail(friend, id)).location, fields.location);
  await notice(two, changes[0].id, 404);
});
