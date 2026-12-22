import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { calendarKey, lock, settleActivity, transaction } from '@artzoo/db/astra';
import { endpoints } from '../../apps/web/server/astra/routes.ts';
import { maintenance, runMaintenance } from '../../apps/worker/src/maintenance.ts';
import { dataOf, member, request } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import {
  activityConfirmation,
  activityEffect,
  activityTime,
  scheduleOf
} from '../fixtures/astra-activities.mjs';
import {
  base,
  hour,
  day,
  week,
  fullGame,
  game,
  getAt,
  lateCancel,
  mark,
  records,
  scores,
  settle
} from '../fixtures/astra-scores.mjs';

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

// 等到 PostgreSQL 确认后台事务已排队，再推进业务时钟。查询和写入仍走同一轮真实维护任务。
async function queuedSweep(holder, step, cutoff, processedAt) {
  const ready = Promise.withResolvers();
  let now = cutoff;
  const source = {
    activity: db.activity,
    standing: db.standing,
    $transaction(work) {
      return db.$transaction(async (tx) => {
        const [backend] = await tx.$queryRaw`SELECT pg_backend_pid() AS pid`;
        ready.resolve(backend.pid);
        return work(tx);
      });
    }
  };
  const work = runMaintenance(source, new AbortController().signal, () => new Date(now), {
    [step]: maintenance[step]
  });
  const waiting = await blocked(holder, ready, work);
  now = processedAt;
  return { work, waiting };
}

test('轮次开始后另一场迟取消先提交，自动缺席等锁后保留两笔记点，按实际登记时间开放申诉', async () => {
  const person = await member(db);
  const {
    event,
    registrations: [entry],
    end
  } = await fullGame(host, [person], base + 8 * hour);
  const cancelAt = end + 1;
  const processedAt = end + 2;
  const other = await game(person, end + 3 * hour);
  const effect = await activityEffect(person, other.id, 'cancel', { at: end - 1 });
  assert.equal(effect.points, 2);
  const action = 'activities/cancel';
  const api = activityTime(action, cancelAt)[action];
  let queued;
  const registry = {
    [action]: {
      ...api,
      async run(tx, ctx) {
        await lock(tx, calendarKey);
        queued = await queuedSweep(tx, 'settlements', end, processedAt);
        return api.run(tx, ctx);
      }
    }
  };
  try {
    await dataOf(
      await request(action, {
        cookie: person.cookie,
        body: activityConfirmation(effect, 'cancel'),
        registry
      })
    );
  } finally {
    if (queued) assert.deepEqual(await queued.work, []);
  }
  assert.ok(queued?.waiting);
  const accountId = person.account.id;
  const balance = await scores(person, processedAt);
  const stored = await db.standing.findUniqueOrThrow({ where: { accountId } });
  assert.equal(balance.points, 4);
  assert.equal(stored.points, balance.points);
  assert.equal(stored.restrictedSince.getTime(), cancelAt);
  assert.equal(stored.nextDecayAt.getTime(), cancelAt + week);
  const [absence] = await events(entry.id);
  assert.equal(absence.kind, 'ABSENT');
  assert.equal(absence.occurredAt.getTime(), end);
  assert.equal(absence.recordedAt.getTime(), processedAt);
  assert.equal((await saved(entry.id)).recordedAt.getTime(), processedAt);
  assert.equal((await row(event.id)).settledAt.getTime(), processedAt);
  const deadline = processedAt + week;
  const appeal = async (at) => (await records(person, at)).items.find((item) => item.id === absence.id);
  const last = await appeal(deadline - 1);
  assert.equal(Date.parse(last.deadline), deadline);
  assert.equal(last.canAppeal, true);
  assert.equal((await appeal(deadline)).canAppeal, false);
  assert.deepEqual(await sweep(processedAt + 1), []);
  assert.equal((await events(entry.id)).length, 1);
  assert.equal(await notifications(person), 2);
});

test('自然减分扫描发现首期到期，等锁跨过第二期，按两次应到时间补减且记录相同的实际处理时间', async () => {
  const person = await member(db);
  const accountId = person.account.id;
  await lateCancel(person, base - 1);
  await lateCancel(person, base);
  const due = base + week;
  const processedAt = due + week;
  const stored = () => db.standing.findUniqueOrThrow({ where: { accountId } });
  assert.equal((await stored()).nextDecayAt.getTime(), due);
  const queued = await transaction(async (tx) => {
    await lock(tx, calendarKey);
    return queuedSweep(tx, 'decay', processedAt - 1, processedAt);
  });
  assert.deepEqual(await queued.work, []);
  assert.ok(queued.waiting);
  const final = await stored();
  assert.equal(final.points, 2);
  assert.equal(final.points, (await scores(person, processedAt)).points);
  assert.equal(final.nextDecayAt, null);
  const history = await db.scoreChange.findMany({ where: { accountId }, orderBy: { version: 'asc' } });
  assert.deepEqual(
    history
      .slice(2)
      .map((item) => [item.before, item.after, item.effectiveAt.getTime(), item.recordedAt.getTime()]),
    [
      [4, 3, due, processedAt],
      [3, 2, processedAt, processedAt]
    ]
  );
  assert.equal(await notifications(person), 4);
});
