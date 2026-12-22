import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { calendarKey, lock, transaction } from '@artzoo/db/astra';
import { toBeijingPicker } from '@artzoo/domain';
import { conflict } from '../../apps/web/server/astra/contract.ts';
import { endpoints } from '../../apps/web/server/astra/routes.ts';
import { dataOf, member, request } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import {
  activityConfirmation as confirm,
  activityDraft,
  activityEffect as effect,
  activityTime,
  registerActivity,
  scheduleOf
} from '../fixtures/astra-activities.mjs';
import { confirmSeries, publishSeries } from '../fixtures/astra-series.mjs';
import {
  base,
  minute,
  hour,
  game,
  fullGame,
  finishAction,
  scores,
  records,
  writeAt
} from '../fixtures/astra-scores.mjs';

let isolated, db;
before(async () => {
  isolated = await createAstraDatabase();
  db = isolated.db;
});
after(async () => isolated?.close());
const balance = (actor, at) => scores(actor, at).then((x) => x.points);
const events = (activityId) => db.scoreEvent.findMany({ where: { activityId } });
const points = async (actor, event, action, at) => (await effect(actor, event.id, action, { at })).points;
const preview = (actor, event, action, at) => effect(actor, event.id, action, { at });
const action = (actor, command, body, at, status = 200) =>
  writeAt(actor, 'activities/' + command, body, at, status);
const registration = (id) => db.registration.findUniqueOrThrow({ where: { id } });
const state = (id) => db.activity.findUniqueOrThrow({ where: { id } });

test('迟退以开场前两小时为界，精确到毫秒。变化后拒绝旧预估，同号重复仅产生一笔', async () => {
  const host = await member(db),
    person = await member(db, { membership: 'FRIEND' });
  const {
    event,
    registrations: [entry]
  } = await fullGame(host, [person], base);
  const boundary = base - 2 * hour;
  const early = await preview(person, event, 'withdraw', boundary);
  assert.equal(early.points, 0);
  assert.equal(await points(person, event, 'withdraw', boundary - 1), 0);
  assert.equal(await points(person, event, 'withdraw', boundary + 1), 1);
  const changed = boundary + 1;
  const stale = confirm(early, 'withdraw');
  await action(person, 'withdraw', stale, changed, 409);
  await action(person, 'withdraw', { ...stale, expectedPoints: null }, changed, 409);
  await action(person, 'withdraw', { ...stale, expectedPoints: undefined }, changed, 400);
  assert.equal((await registration(entry.id)).endedAt, null);
  assert.equal((await events(event.id)).length, 0);
  const current = await preview(person, event, 'withdraw', changed);
  const body = { ...confirm(current, 'withdraw'), requestId: randomUUID() };
  await action(person, 'withdraw', { ...body, expectedViewer: host.account.id }, changed, 409);
  await action(person, 'withdraw', { ...body, actorId: host.account.id }, changed, 400);
  const successful = await action(person, 'withdraw', body, changed);
  assert.deepEqual(await action(person, 'withdraw', body, base + 1), successful);
  const rows = await events(event.id);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].accountId, person.account.id);
  assert.equal(rows[0].kind, 'WITHDRAW');
  assert.equal(rows[0].registrationId, entry.id);
  assert.equal(rows[0].delta, 1);
  assert.equal(rows[0].occurredAt.getTime(), changed);
  assert.equal(rows[0].revokedAt, null);
  assert.equal(await balance(person, changed), 1);
  assert.equal(await balance(host, changed), 0);
  const mine = await records(person, changed);
  assert.equal(mine.items.length, 1);
  assert.equal(mine.items[0].id, rows[0].id);
  assert.equal(mine.items[0].kind, 'WITHDRAW');
  assert.equal(mine.items[0].version, rows[0].version);
  assert.equal(mine.items[0].revoked, false);
  assert.equal((await records(host, changed)).items.length, 0);
  const other = await member(db);
  const next = await fullGame(host, [other], base + hour);
  await finishAction(other, next.event.id, 'withdraw', next.start - 2 * hour);
  assert.equal((await events(next.event.id)).length, 0);
  assert.equal(await balance(other, next.start), 0);
});

test('迟取消严格不足四小时才计两点，含零报名。到截止未满且未选继续则免罚，旧预估不得继续扣点', async () => {
  const host = await member(db);
  const event = await game(host, base);
  const boundary = base - 4 * hour,
    close = base - 30 * minute;
  assert.equal(await points(host, event, 'cancel', boundary - 1), 0);
  const exact = await preview(host, event, 'cancel', boundary);
  assert.equal(exact.points, 0);
  assert.equal(await points(host, event, 'cancel', boundary + 1), 2);
  await action(host, 'cancel', confirm(exact, 'cancel'), boundary + 1, 409);
  const late = await preview(host, event, 'cancel', close - 1);
  assert.equal(late.points, 2);
  assert.equal(await points(host, event, 'cancel', close), 0);
  assert.equal(await points(host, event, 'cancel', base - 1), 0);
  await action(host, 'cancel', confirm(late, 'cancel'), close, 409);
  assert.equal((await state(event.id)).canceledAt, null);
  await finishAction(host, event.id, 'cancel', close);
  assert.equal(await balance(host, close), 0);
  assert.equal((await events(event.id)).length, 0);
  const second = await game(host, base + 6 * hour);
  await finishAction(host, second.id, 'cancel', base + 2 * hour);
  assert.equal((await events(second.id)).length, 0);
  const third = await game(host, base + 12 * hour);
  const at = base + 8 * hour + 1;
  const input = { ...confirm(await preview(host, third, 'cancel', at), 'cancel'), requestId: randomUUID() };
  const [a, b] = await Promise.all([action(host, 'cancel', input, at), action(host, 'cancel', input, at)]);
  assert.deepEqual(a, b);
  const entries = await events(third.id);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].kind, 'CANCEL');
  assert.equal(entries[0].registrationId, null);
  assert.equal(entries[0].accountId, host.account.id);
  assert.equal(entries[0].delta, 2);
  assert.equal(entries[0].occurredAt.getTime(), at);
  assert.equal(await balance(host, at), 2);
});

test('满员或已经选择继续，截止后取消仍记发起者两点，先前报名者的独立迟退保留', async () => {
  const host = await member(db),
    participant = await member(db);
  const first = await fullGame(host, [participant], base);
  const close = base - 30 * minute;
  assert.equal(await points(host, first.event, 'cancel', close), 2);
  await finishAction(host, first.event.id, 'cancel', close);
  assert.equal(await balance(host, close), 2);
  assert.equal(await balance(participant, close), 0);
  const second = await fullGame(host, [participant], base + 8 * hour);
  const deadline = second.start - 30 * minute;
  const prior = await preview(host, second.event, 'cancel', deadline);
  await finishAction(participant, second.event.id, 'withdraw', deadline + 1);
  await action(host, 'cancel', confirm(prior, 'cancel'), deadline + 2, 409);
  assert.equal(await points(host, second.event, 'cancel', deadline + 2), 0);
  const current = await state(second.event.id);
  const kept = await action(
    host,
    'continue',
    { ...scheduleOf(current), rosterVersion: current.rosterVersion },
    deadline + 3
  );
  assert.equal(await points(host, kept, 'cancel', deadline + 4), 2);
  await finishAction(host, kept.id, 'cancel', deadline + 4);
  assert.equal(await balance(host, deadline + 4), 4);
  assert.equal(await balance(participant, deadline + 4), 1);
  const rows = await events(second.event.id);
  assert.equal(rows.length, 2);
  assert.ok(
    rows.some((x) => x.kind === 'WITHDRAW' && x.accountId === participant.account.id && !x.revokedAt)
  );
  assert.ok(rows.some((x) => x.kind === 'CANCEL' && x.accountId === host.account.id && !x.revokedAt));
});

test('改期免罚仅覆盖原有报名。退出、重报后须重算，旧记录免罚不传递', async () => {
  const host = await member(db),
    old = await member(db),
    late = await member(db);
  const {
    event,
    registrations: [initial]
  } = await fullGame(host, [old], base, { capacity: 2 });
  const editAt = base - 4 * hour;
  const revised = await action(
    host,
    'edit',
    {
      ...scheduleOf(event),
      draft: activityDraft({
        startsAt: toBeijingPicker(editAt + hour),
        capacity: 2,
        duration: 60
      })
    },
    editAt
  );
  assert.ok((await registration(initial.id)).freeWithdrawal);
  assert.equal(await points(old, revised, 'withdraw', editAt + 1), 0);
  await finishAction(old, event.id, 'withdraw', editAt + 1);
  const again = await registerActivity(old, revised, 1, undefined, { at: editAt + 2 });
  await registerActivity(late, revised, 2, undefined, { at: editAt + 2 });
  assert.notEqual(again.registration.id, initial.id);
  assert.equal((await registration(again.registration.id)).freeWithdrawal, false);
  for (const actor of [old, late]) {
    assert.equal(await points(actor, revised, 'withdraw', editAt + 3), 1);
    await finishAction(actor, event.id, 'withdraw', editAt + 3);
    assert.equal(await balance(actor, editAt + 3), 1);
  }
  assert.equal((await events(event.id)).length, 2);
});

test('线下、长期全程不记迟退或取消，成团后单期取消仍须同意', async () => {
  const host = await member(db),
    person = await member(db);
  const outing = await fullGame(host, [person], base, { kind: 'offline' });
  const late = base - 1;
  assert.equal(await points(person, outing.event, 'withdraw', late), 0);
  await finishAction(person, outing.event.id, 'withdraw', late);
  assert.equal(await points(host, outing.event, 'cancel', late), 0);
  await finishAction(host, outing.event.id, 'cancel', late);
  const series = await publishSeries(host, { startsAt: toBeijingPicker(base + hour), capacity: 1 });
  await registerActivity(person, series, 1, undefined, { at: base });
  assert.equal(await points(person, series, 'withdraw', base), 0);
  await finishAction(person, series.id, 'withdraw', base);
  await registerActivity(person, series, 1, undefined, { at: base + 1 });
  await confirmSeries(host, series, { at: base + 2 });
  const estimate = await preview(host, series, 'cancel', base + hour - 1);
  assert.equal(estimate.points, 0);
  const cancel = confirm(estimate, 'cancel');
  await action(host, 'cancel', cancel, base + hour - 1, 400);
  await action(host, 'cancel', { ...cancel, agreed: true }, base + hour - 1);
  for (const actor of [person, host]) assert.equal(await balance(actor, base + hour), 0);
  for (const id of [outing.event.id, ...series.ids]) assert.equal((await events(id)).length, 0);
});

test('退出请求进事务时恰好两小时，实际等待日历锁后只差一毫秒，旧确认必须重做', async () => {
  const host = await member(db),
    person = await member(db);
  const {
    event,
    registrations: [entry]
  } = await fullGame(host, [person], base);
  const threshold = base - 2 * hour;
  const stale = confirm(await preview(person, event, 'withdraw', threshold), 'withdraw');
  const path = 'activities/withdraw',
    api = endpoints[path];
  const ready = Promise.withResolvers();
  let at = threshold,
    blocked = false,
    response;
  const registry = {
    [path]: {
      ...api,
      async run(tx, ctx) {
        const [connection] = await tx.$queryRaw`SELECT pg_backend_pid() AS pid`;
        ctx.clock = () => new Date(at);
        ctx.now = ctx.clock();
        ready.resolve(connection.pid);
        return api.run(tx, ctx);
      }
    }
  };
  try {
    await transaction(async (holder) => {
      await lock(holder, calendarKey);
      response = request(path, { cookie: person.cookie, body: stale, registry });
      const pid = await Promise.race([ready.promise, response.then(() => null)]);
      assert.ok(pid);
      const end = Date.now() + 4000;
      do {
        const [row] =
          await holder.$queryRaw`SELECT pg_backend_pid() = ANY(pg_blocking_pids(${pid}::integer)) AS waiting`;
        if (row.waiting) {
          blocked = true;
          break;
        }
        await delay(10);
      } while (Date.now() < end);
      at = threshold + 1;
    });
  } finally {
    if (response) await response;
  }
  assert.ok(blocked);
  await dataOf(await response, 409);
  assert.equal((await registration(entry.id)).endedAt, null);
  assert.equal((await events(event.id)).length, 0);
  assert.equal(await points(person, event, 'withdraw', at), 1);
  await finishAction(person, event.id, 'withdraw', at);
  assert.equal(await balance(person, at), 1);
});

test('迟取消扣分、记录、通知和活动状态一并回滚，同号重试提交一次', async () => {
  const host = await member(db);
  const event = await game(host, base);
  const at = base - hour;
  const body = { ...confirm(await preview(host, event, 'cancel', at), 'cancel'), requestId: randomUUID() };
  const path = 'activities/cancel',
    api = activityTime(path, at)[path];
  const accountId = host.account.id;
  const notice = { recipientId: accountId, source: 'score-change' };
  let observed = false;
  const registry = {
    [path]: {
      ...api,
      async run(tx, ctx) {
        await api.run(tx, ctx);
        const snapshot = await tx.activity.findUniqueOrThrow({ where: { id: event.id } });
        const standing = await tx.standing.findUniqueOrThrow({ where: { accountId } });
        const penalty = await tx.scoreEvent.count({ where: { accountId, kind: 'CANCEL' } });
        const change = await tx.scoreChange.count({ where: { accountId } });
        const sent = await tx.notification.count({ where: notice });
        observed =
          !!snapshot.canceledAt && standing.points === 2 && penalty === 1 && change === 1 && sent === 1;
        conflict();
      }
    }
  };
  await dataOf(await request(path, { cookie: host.cookie, body, registry }), 409);
  assert.ok(observed);
  assert.equal((await state(event.id)).canceledAt, null);
  assert.equal((await events(event.id)).length, 0);
  assert.equal(await db.scoreChange.count({ where: { accountId } }), 0);
  assert.equal(await db.notification.count({ where: notice }), 0);
  assert.equal(await db.requestReceipt.count({ where: { requestId: body.requestId } }), 0);
  assert.equal(await balance(host, at), 0);
  const committed = await action(host, 'cancel', body, at + 1);
  assert.deepEqual(await action(host, 'cancel', body, at + 2), committed);
  assert.equal(await balance(host, at + 2), 2);
  assert.equal((await events(event.id)).length, 1);
  assert.equal(await db.notification.count({ where: notice }), 1);
});
