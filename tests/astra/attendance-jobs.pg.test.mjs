import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { settleActivity, transaction } from '@artzoo/db/astra';
import { endpoints } from '../../apps/web/server/astra/routes.ts';
import { maintenance, runMaintenance } from '../../apps/worker/src/maintenance.ts';
import { dataOf, member, request } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import { activityTime, scheduleOf } from '../fixtures/astra-activities.mjs';
import { base, hour, day, fullGame, getAt, mark, scores, settle } from '../fixtures/astra-scores.mjs';

let isolated, db, host;
before(async () => {
  isolated = await createAstraDatabase();
  db = isolated.db;
  host = await member(db);
});
after(async () => isolated?.close());
const path = 'activities/attendance';
const sweep = (at, source = db, report) =>
  runMaintenance(
    source,
    new AbortController().signal,
    new Date(at),
    { settlements: maintenance.settlements },
    report
  );
const events = (registrationId) => db.scoreEvent.findMany({ where: { registrationId } });
const saved = (registrationId) => db.attendance.findUnique({ where: { registrationId } });
const notifications = (actor) =>
  db.notification.count({ where: { recipientId: actor.account.id, source: 'score-change' } });
const row = (id) => db.activity.findUniqueOrThrow({ where: { id } });
const command = (event, entry) => ({
  ...scheduleOf(event),
  registrationId: entry.id,
  status: 'PRESENT',
  version: 0,
  requestId: randomUUID()
});

test('后台独立结算到期场次，提前一毫秒不处理。整场失败回滚，后续场次不受影响，并发重试只补一次', async () => {
  const people = [await member(db), await member(db)];
  const first = await fullGame(host, people, base);
  const second = await fullGame(host, [await member(db)], base + hour);
  const [present, missing] = first.registrations;
  await mark(host, first.event, present, 'PRESENT', first.start);
  assert.deepEqual(await sweep(first.end - 1), []);
  assert.equal((await saved(present.id)).settledAt, null);
  assert.equal(await saved(missing.id), null);
  const at = second.end;
  let interrupted = false,
    observed = false;
  const wrapped = {
    activity: db.activity,
    $transaction(work) {
      return db.$transaction(async (tx) => {
        const result = await work(tx);
        if (!interrupted) {
          interrupted = true;
          const activity = await tx.activity.findUniqueOrThrow({ where: { id: first.event.id } });
          const marks = await tx.attendance.count({
            where: { registrationId: { in: [present.id, missing.id] }, settledAt: { not: null } }
          });
          const entries = await tx.scoreEvent.count({ where: { activityId: first.event.id } });
          const balance = await tx.standing.findUniqueOrThrow({ where: { accountId: people[1].account.id } });
          observed = !!activity.settledAt && marks === 2 && entries === 2 && balance.points === 2;
          throw Error('模拟结算中断');
        }
        return result;
      });
    }
  };
  const issues = [];
  assert.deepEqual(await sweep(at, wrapped, (x) => issues.push(x)), ['settlements']);
  assert.ok(observed);
  assert.deepEqual(
    issues.map((issue) => issue.id),
    [first.event.id]
  );
  assert.equal((await row(first.event.id)).settledAt, null);
  assert.equal((await saved(present.id)).settledAt, null);
  assert.equal(await saved(missing.id), null);
  assert.equal((await events(present.id)).length, 0);
  assert.equal((await events(missing.id)).length, 0);
  assert.equal(await notifications(people[1]), 0);
  assert.equal((await row(second.event.id)).settledAt.getTime(), at);
  assert.equal((await events(second.registrations[0].id)).length, 1);
  assert.deepEqual(await Promise.all([sweep(at + 1), sweep(at + 1)]), [[], []]);
  for (const entry of [present, missing]) {
    assert.equal((await events(entry.id)).length, 1);
    assert.equal((await saved(entry.id)).settledAt.getTime(), at + 1);
  }
  assert.equal((await events(present.id))[0].kind, 'COMPLETE');
  assert.equal((await events(missing.id))[0].kind, 'ABSENT');
  assert.equal((await scores(people[1], at + 1)).points, 2);
  assert.equal(await notifications(people[1]), 1);
  assert.deepEqual(await sweep(at + day), []);
  assert.equal((await row(second.event.id)).settledAt.getTime(), at);
});

// 等数据库确认另一个会话确实在等待本事务，避免靠固定延迟推断先后。
async function blocked(holder, ready, operation) {
  const pid = await Promise.race([ready.promise, operation.then(() => null)]);
  if (!pid) return false;
  const deadline = Date.now() + 4000;
  do {
    const [state] =
      await holder.$queryRaw`SELECT pg_backend_pid() = ANY(pg_blocking_pids(${pid}::integer)) AS waiting`;
    if (state.waiting) return true;
    await delay(10);
  } while (Date.now() < deadline);
  return false;
}

test('发起者在结束前一毫秒先登记，自动结算等锁后保留到场且只记一笔完成', async () => {
  const person = await member(db);
  const {
    event,
    registrations: [entry],
    end
  } = await fullGame(host, [person], base + 3 * hour);
  const api = activityTime(path, end - 1)[path];
  let work, waiting;
  const registry = {
    [path]: {
      ...api,
      async run(tx, ctx) {
        const result = await api.run(tx, ctx);
        const ready = Promise.withResolvers();
        work = transaction(async (background) => {
          const [backend] = await background.$queryRaw`SELECT pg_backend_pid() AS pid`;
          ready.resolve(backend.pid);
          await settleActivity(background, event.id, new Date(end));
        });
        waiting = await blocked(tx, ready, work);
        return result;
      }
    }
  };
  try {
    const recorded = await dataOf(
      await request(path, { cookie: host.cookie, body: command(event, entry), registry })
    );
    assert.equal(recorded.status, 'PRESENT');
  } finally {
    if (work) await work;
  }
  assert.ok(waiting);
  const state = await saved(entry.id);
  assert.equal(state.status, 'PRESENT');
  assert.equal(state.source, 'HOST');
  assert.equal(state.recordedAt.getTime(), end - 1);
  assert.equal(state.settledAt.getTime(), end);
  const list = await events(entry.id);
  assert.equal(list.length, 1);
  assert.equal(list[0].kind, 'COMPLETE');
  assert.equal(list[0].delta, -1);
  assert.equal((await scores(person, end)).points, 0);
});

test('自动结算先提交，排队的登记等锁跨过结束时刻不得覆盖补记，时钟回拨也不能重开已结算场次', async () => {
  const person = await member(db);
  const {
    event,
    registrations: [entry],
    end
  } = await fullGame(host, [person], base + 5 * hour);
  const body = command(event, entry);
  const ready = Promise.withResolvers();
  const api = endpoints[path];
  let now = end - 1,
    pending,
    waiting;
  const registry = {
    [path]: {
      ...api,
      async run(tx, ctx) {
        const [backend] = await tx.$queryRaw`SELECT pg_backend_pid() AS pid`;
        ready.resolve(backend.pid);
        ctx.clock = () => new Date(now);
        ctx.now = ctx.clock();
        return api.run(tx, ctx);
      }
    }
  };
  try {
    await transaction(async (tx) => {
      await settleActivity(tx, event.id, new Date(end));
      pending = request(path, { cookie: host.cookie, body, registry });
      waiting = await blocked(tx, ready, pending);
      now = end;
    });
  } finally {
    if (pending) await pending;
  }
  assert.ok(waiting);
  await dataOf(await pending, 409);
  const entryAfter = await saved(entry.id);
  assert.equal(entryAfter.status, 'ABSENT');
  assert.equal(entryAfter.source, 'AUTO');
  assert.equal(entryAfter.recordedAt.getTime(), end);
  assert.equal(await db.requestReceipt.count({ where: { requestId: body.requestId } }), 0);
  await mark(host, event, entry, 'PRESENT', end - 1, entryAfter.version, 409);
  const page = await getAt(host, 'activities/detail', { id: event.id }, end - 1);
  assert.ok(!page.attendanceSlots?.[1]?.canMark);
  await settle(event.id, end + 1);
  assert.deepEqual(await saved(entry.id), entryAfter);
  assert.equal((await events(entry.id)).length, 1);
  assert.equal(await notifications(person), 1);
});
