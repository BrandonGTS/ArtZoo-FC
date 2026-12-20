import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { toBeijingPicker } from '@artzoo/domain';
import { maintenance, runMaintenance } from '../../apps/worker/src/maintenance.ts';
import { member } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import {
  activityDraft,
  registrationOf,
  scheduleOf,
  registerActivity
} from '../fixtures/astra-activities.mjs';
import { seriesDraft } from '../fixtures/astra-series.mjs';
import {
  base,
  minute,
  hour,
  day,
  week,
  decay,
  settle,
  mark,
  finishAction,
  getAt,
  writeAt,
  lateCancel,
  lateWithdraw,
  scores,
  records
} from '../fixtures/astra-scores.mjs';

let isolated, db, host;
before(async () => {
  isolated = await createAstraDatabase();
  db = isolated.db;
  host = await member(db);
});
after(async () => isolated?.close());
const stamp = (n) => new Date(n).toISOString();
const standing = (actor) => db.standing.findUniqueOrThrow({ where: { accountId: actor.account.id } });
const changes = (actor) =>
  db.scoreChange.findMany({ where: { accountId: actor.account.id }, orderBy: { version: 'asc' } });
const alerts = (actor) =>
  db.notification.findMany({
    where: { recipientId: actor.account.id, source: 'score-change' },
    orderBy: { seq: 'asc' }
  });
const sweep = (now, source = db, report) =>
  runMaintenance(source, new AbortController().signal, new Date(now), { decay: maintenance.decay }, report);
const enrollTime = base - 3 * day;
const createAt = (actor, start, patch = {}, at = enrollTime, status = 200) =>
  writeAt(
    actor,
    'activities/create',
    {
      draft: activityDraft({ duration: 60, capacity: 1, ...patch, startsAt: toBeijingPicker(start) })
    },
    at,
    status
  );
async function prebook(actor, start, patch = {}) {
  const event = await createAt(host, start, patch);
  const view = await getAt(actor, 'activities/detail', { id: event.id }, enrollTime + 1);
  const { registration } = await registerActivity(actor, view, 1, undefined, { at: enrollTime + 1 });
  return { event, view, registration };
}
// 先在不受限时安排好后续活动，再以迟取消 +2 和迟退 +1 在 base 恰好触发限制。
async function restrict(actor) {
  const entry = await prebook(actor, base + hour);
  await lateCancel(actor, base - hour);
  await finishAction(actor, entry.event.id, 'withdraw', base);
  const summary = await scores(actor, base);
  assert.equal(summary.points, 3);
  assert.equal(summary.restricted, true);
  assert.equal(summary.restrictedSince, stamp(base));
  assert.equal(summary.nextDecayAt, stamp(base + week));
  assert.equal(summary.releaseAt, stamp(base + week));
}
function released(summary, points) {
  assert.equal(summary.points, points);
  assert.equal(summary.restricted, false);
  for (const key of ['restrictedSince', 'nextDecayAt', 'releaseAt']) assert.ok(!Object.hasOwn(summary, key));
}

test('一至两点不会自然减少，未登录者不得查看记点记录或余额', async () => {
  const one = await member(db),
    two = await member(db);
  await getAt(null, 'scores', {}, base, 401);
  await getAt(null, 'scores/records', {}, base, 401);
  await lateWithdraw(host, one, base);
  await lateCancel(two, base);
  for (const [actor, value] of [
    [one, 1],
    [two, 2]
  ]) {
    const before = await standing(actor);
    assert.equal(before.points, value);
    assert.equal(before.nextDecayAt, null);
    await decay(actor.account.id, base + 10 * week);
    const current = await scores(actor, base + 10 * week);
    released(current, value);
    assert.equal(current.total, value);
    assert.equal(current.adjustment, 0);
    assert.deepEqual(await standing(actor), before);
    assert.equal((await changes(actor)).length, 1);
  }
});

test('限制只阻止新建和新报名游戏，含系列。旧活动仍可改期、换位与退出，线下照常，满七天立即恢复', async () => {
  const actor = await member(db, { role: 'SUPER_ADMIN' });
  const existing = await prebook(actor, base + 10 * day, { capacity: 2 });
  const hosted = await createAt(actor, base + 12 * day);
  const upcoming = await createAt(host, base + 14 * day);
  const series = seriesDraft({ startsAt: toBeijingPicker(base + 15 * day), capacity: 1 });
  const ongoing = await createAt(host, base + 15 * day, series);
  await restrict(actor);
  const now = base + 1;
  await createAt(actor, base + 14 * day, {}, now, 403);
  await createAt(actor, base + 15 * day, series, now, 403);
  for (const event of [upcoming, ongoing]) {
    await registerActivity(actor, event, 1, undefined, { at: now, status: 403 });
    assert.equal(await db.registration.count({ where: { activityId: event.id } }), 0);
  }
  const changed = await writeAt(
    actor,
    'activities/edit',
    {
      ...scheduleOf(hosted),
      draft: activityDraft({
        startsAt: toBeijingPicker(base + 13 * day),
        capacity: 1,
        title: '受限前发起的活动'
      })
    },
    now
  );
  assert.equal(changed.scheduleVersion, 2);
  const moved = await writeAt(
    actor,
    'activities/move',
    {
      ...scheduleOf(existing.event),
      ...registrationOf(existing.registration),
      seatId: existing.view.registrationSeats[1].id
    },
    now
  );
  assert.equal(moved.registration.seatNumber, 2);
  await finishAction(actor, existing.event.id, 'withdraw', now + 1);
  const offline = await createAt(actor, base + 2 * day, { kind: 'offline' }, now);
  const result = await registerActivity(actor, offline, undefined, undefined, { at: now });
  assert.equal(result.registration.scene, 'OFFLINE');
  await finishAction(actor, offline.id, 'withdraw', now + 1);
  assert.equal((await scores(actor, now + 2)).points, 3);
  await registerActivity(actor, upcoming, 1, undefined, { at: base + week - 1, status: 403 });
  const due = base + week;
  const projected = await scores(actor, due);
  released(projected, 2);
  assert.equal(projected.adjustment, 1);
  await registerActivity(actor, upcoming, 1, undefined, { at: due });
  await registerActivity(actor, ongoing, 1, undefined, { at: due });
  await createAt(actor, base + 15 * day, series, due);
  const summary = await scores(actor, due + 1);
  assert.equal(summary.adjustment, 1);
  assert.equal(summary.total, 3);
});

test('三点限制在第七天恰好减至两点，两次并行结算与迟到重试不多扣，系统消息不带私密目标', async () => {
  const person = await member(db);
  await restrict(person);
  const accountId = person.account.id,
    due = base + week;
  const old = await standing(person);
  assert.equal(old.nextDecayAt.getTime(), due);
  await decay(accountId, due - 1);
  assert.deepEqual(await standing(person), old);
  assert.equal((await scores(person, due - 1)).points, 3);
  await Promise.all([decay(accountId, due), decay(accountId, due)]);
  const next = await standing(person);
  assert.equal(next.points, 2);
  assert.equal(next.version, old.version + 1);
  assert.equal(next.restrictedSince, null);
  assert.equal(next.nextDecayAt, null);
  const ledger = await changes(person);
  assert.deepEqual(
    ledger.map((item) => [item.before, item.after]),
    [
      [0, 2],
      [2, 3],
      [3, 2]
    ]
  );
  assert.equal(ledger[2].effectiveAt.getTime(), due);
  const notices = await alerts(person);
  assert.equal(notices.length, 3);
  const restricted = await getAt(person, 'inbox/notice', { id: notices[1].id }, due);
  const unblocked = await getAt(person, 'inbox/notice', { id: notices[2].id }, due);
  assert.match(restricted.text, /限制/);
  assert.match(unblocked.text, /解除/);
  for (const message of [restricted, unblocked]) {
    assert.equal(message.type, '系统');
    assert.ok(!message.target && !message.subjectId);
  }
  await getAt(host, 'inbox/notice', { id: notices[2].id }, due, 404);
  await decay(accountId, due + 8 * week);
  assert.deepEqual(await standing(person), next);
  assert.equal((await alerts(person)).length, 3);
  released(await scores(person, due + 8 * week), 2);
});

test('新罚不重置原周期，后台漏跑多周按应到时刻逐次补减，降至两点即停', async () => {
  const person = await member(db);
  const old = await prebook(person, base + day + hour);
  await restrict(person);
  await finishAction(person, old.event.id, 'withdraw', base + day);
  const current = await scores(person, base + day);
  assert.equal(current.points, 4);
  assert.equal(current.total, 4);
  assert.equal(current.restrictedSince, stamp(base));
  assert.equal(current.nextDecayAt, stamp(base + week));
  assert.equal(current.releaseAt, stamp(base + 2 * week));
  const first = await scores(person, base + week);
  assert.equal(first.points, 3);
  assert.equal(first.restrictedSince, stamp(base));
  assert.equal(first.nextDecayAt, stamp(base + 2 * week));
  const late = base + 5 * week + 7;
  await Promise.all([decay(person.account.id, late), decay(person.account.id, late)]);
  const view = await scores(person, late);
  released(view, 2);
  assert.equal(view.adjustment, 2);
  const history = await changes(person);
  assert.deepEqual(
    history.slice(-2).map((x) => [x.before, x.after, x.effectiveAt.getTime(), x.recordedAt.getTime()]),
    [
      [4, 3, base + week, late],
      [3, 2, base + 2 * week, late]
    ]
  );
});

test('到期同一毫秒发生新罚，先减旧周期再重新计算受限起点', async () => {
  const actor = await member(db);
  const due = base + week;
  const old = await prebook(actor, due + hour);
  await restrict(actor);
  await finishAction(actor, old.event.id, 'withdraw', due);
  const snapshot = await scores(actor, due);
  assert.equal(snapshot.points, 3);
  assert.equal(snapshot.total, 4);
  assert.equal(snapshot.adjustment, 1);
  assert.equal(snapshot.restrictedSince, stamp(due));
  assert.equal(snapshot.nextDecayAt, stamp(due + week));
  assert.equal(snapshot.releaseAt, stamp(due + week));
  assert.deepEqual(
    (await changes(actor)).slice(-2).map((change) => [change.before, change.after]),
    [
      [3, 2],
      [2, 3]
    ]
  );
  assert.equal((await standing(actor)).restrictedSince.getTime(), due);
});

test('正常完成使三点立即降为两点并解限，不再沿用旧周期继续扣减', async () => {
  const actor = await member(db);
  const start = base + 2 * hour,
    end = start + hour;
  const session = await prebook(actor, start);
  await restrict(actor);
  await mark(host, session.event, session.registration, 'PRESENT', start);
  assert.equal((await scores(actor, end - 1)).points, 3);
  await settle(session.event.id, end);
  const summary = await scores(actor, end);
  released(summary, 2);
  assert.equal(summary.completed, 1);
  assert.equal(summary.adjustment, 0);
  await createAt(actor, base + day, {}, end);
  assert.deepEqual(
    (await records(actor, end)).items.map((row) => row.kind),
    ['WITHDRAW', 'CANCEL']
  );
  const stable = await standing(actor);
  await decay(actor.account.id, base + week);
  assert.deepEqual(await standing(actor), stable);
  assert.equal(stable.nextDecayAt, null);
  assert.equal(stable.restrictedSince, null);
  assert.equal((await changes(actor)).length, 3);
});

test('登记缺席后立即受限，更正到场后立即恢复，保留已撤销记录，正常完成可以减至零', async () => {
  const actor = await member(db);
  const start = base + 2 * hour;
  const { event, registration } = await prebook(actor, start);
  await lateWithdraw(host, actor, base);
  await mark(host, event, registration, 'ABSENT', start);
  const restricted = await scores(actor, start);
  assert.equal(restricted.points, 3);
  assert.equal(restricted.restrictedSince, stamp(start));
  await createAt(actor, base + day, {}, start, 403);
  await mark(host, event, registration, 'PRESENT', start + 1, 1);
  const corrected = await scores(actor, start + 1);
  released(corrected, 1);
  assert.equal(corrected.total, 3);
  assert.equal(corrected.revoked, 2);
  await createAt(actor, base + day, {}, start + 1);
  const end = start + hour;
  await settle(event.id, end);
  const done = await scores(actor, end);
  released(done, 0);
  assert.equal(done.completed, 1);
  const history = await records(actor, end);
  assert.deepEqual(
    history.items.map((item) => [item.kind, item.revoked]),
    [
      ['ABSENT', true],
      ['WITHDRAW', false]
    ]
  );
  assert.equal(history.items[0].canAppeal, false);
  assert.equal(history.items[0].status, '已撤销');
  assert.deepEqual(
    (await changes(actor)).map((row) => row.after),
    [1, 3, 1, 0]
  );
});

test('延迟完成按预定结束时间重放，零分时的完成不能抵扣较晚发生的迟取消', async () => {
  const actor = await member(db);
  const start = base + hour;
  const { event, registration } = await prebook(actor, start);
  await mark(host, event, registration, 'PRESENT', start);
  await lateCancel(actor, base + 3 * hour);
  const actual = base + 4 * hour;
  await settle(event.id, actual);
  const view = await scores(actor, actual);
  released(view, 2);
  assert.equal(view.total, 2);
  assert.equal(view.completed, 1);
  assert.equal(view.adjustment, 0);
  const completion = await db.scoreEvent.findFirstOrThrow({
    where: { activityId: event.id, kind: 'COMPLETE' }
  });
  assert.equal(completion.delta, -1);
  assert.equal(completion.occurredAt.getTime(), start + hour);
  assert.equal(completion.recordedAt.getTime(), actual);
  assert.equal((await standing(actor)).points, 2);
  assert.equal((await alerts(actor)).length, 1);
});

test('后台按账户隔离失败，事务中断时记点、变动历史和通知一起回滚，并行重试只减一次', async () => {
  const actor = await member(db),
    other = await member(db);
  await restrict(actor);
  await restrict(other);
  const accountId = actor.account.id;
  const original = await standing(actor);
  const due = base + week;
  const failures = [];
  const faulty = {
    standing: db.standing,
    $transaction(work) {
      return db.$transaction(async (tx) => {
        const result = await work(tx);
        const staged = await tx.standing.findUniqueOrThrow({ where: { accountId } });
        if (staged.points === 2) throw new Error('模拟自然减分事务中断');
        return result;
      });
    }
  };
  assert.deepEqual(await sweep(due, faulty, (issue) => failures.push(issue)), ['decay']);
  assert.deepEqual(
    failures.map((issue) => issue.id),
    [accountId]
  );
  assert.deepEqual(await standing(actor), original);
  assert.equal((await changes(actor)).length, 2);
  assert.equal((await alerts(actor)).length, 2);
  assert.equal((await standing(other)).points, 2);
  assert.deepEqual(await Promise.all([sweep(due + 1), sweep(due + 1)]), [[], []]);
  const restored = await standing(actor);
  assert.equal(restored.version, original.version + 1);
  assert.equal(restored.points, 2);
  assert.equal(restored.nextDecayAt, null);
  for (const person of [actor, other]) {
    assert.equal((await changes(person)).length, 3);
    assert.equal((await alerts(person)).length, 3);
  }
});

test('同一毫秒入账的 52 条正处罚分两页读取，无跨账号或报名名单泄露，保留已撤销项', async () => {
  const actor = await member(db),
    outsider = await member(db, { role: 'ADMIN' });
  const accountId = actor.account.id;
  const event = await lateCancel(actor, base);
  const template = await db.activity.findUniqueOrThrow({ where: { id: event.id } });
  const copies = Array.from({ length: 51 }, (_, index) => ({
    ...template,
    id: randomUUID(),
    title: '历史活动 ' + (index + 1)
  }));
  await db.activity.createMany({ data: copies });
  await db.scoreEvent.createMany({
    data: copies.map(({ id }, i) => ({
      id: randomUUID(),
      accountId,
      activityId: id,
      eventKey: 'history:' + id,
      kind: 'CANCEL',
      delta: 2,
      occurredAt: new Date(base),
      recordedAt: new Date(base),
      ...(i === 0 ? { revokedAt: new Date(base + minute), version: 2 } : {})
    }))
  });
  const at = base + minute + 1;
  assert.equal((await records(actor, base - 1)).items.length, 0);
  const first = await records(actor, at);
  assert.equal(first.items.length, 50);
  assert.equal(first.next, first.items.at(-1).id);
  const rest = await getAt(actor, 'scores/records', { cursor: first.next }, at);
  assert.equal(rest.items.length, 2);
  assert.equal(rest.next, undefined);
  const all = [...first.items, ...rest.items];
  const order = await db.scoreEvent.findMany({
    where: { accountId },
    orderBy: { seq: 'desc' },
    select: { id: true }
  });
  assert.deepEqual(
    all.map((item) => item.id),
    order.map((row) => row.id)
  );
  assert.equal(all.filter((item) => item.revoked).length, 1);
  for (const row of all) {
    assert.equal(row.kind, 'CANCEL');
    assert.equal(row.points, 2);
    assert.equal(row.createdAt, stamp(base));
    assert.equal(row.canAppeal, !row.revoked);
    for (const name of ['accountId', 'eventKey', 'registrationId', 'registration', 'seq'])
      assert.ok(!Object.hasOwn(row, name));
    for (const name of ['registrations', 'registrationSeats', 'participants', 'attendanceSlots', 'roster'])
      assert.ok(!Object.hasOwn(row.activity, name));
  }
  await getAt(actor, 'scores/records', { cursor: 'bad' }, at, 400);
  assert.deepEqual((await records(outsider, at)).items, []);
  assert.deepEqual((await getAt(outsider, 'scores/records', { cursor: first.next }, at)).items, []);
});
