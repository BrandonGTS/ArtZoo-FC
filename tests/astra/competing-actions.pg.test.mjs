import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { eligibilityKey, lock, transaction } from '@artzoo/db/astra';
import { beijingDateKey } from '@artzoo/domain';
import { endpoints } from '../../apps/web/server/astra/routes.ts';
import { dataOf, login, member, request } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import {
  activityDetail,
  activityPost,
  publishActivity,
  registerActivity,
  scheduleOf
} from '../fixtures/astra-activities.mjs';
import { base, day, getAt, sign } from '../fixtures/astra-lotteries.mjs';

let isolated, db;
before(async () => {
  isolated = await createAstraDatabase();
  db = isolated.db;
});
after(async () => isolated?.close());

const receipts = (requestId) => db.requestReceipt.count({ where: { requestId } });

test('四人副本已占三席，四个独立会话抢最后一席，仅胜者新增报名、通知与回执', async () => {
  const host = await member(db);
  const event = await publishActivity(host, { kind: 'duty', composition: 'LIGHT' });
  const open = await activityDetail(host, event.id);
  const jobs = ['骑士', '贤者', '武士'];
  for (const [i, job] of jobs.entries()) {
    await registerActivity(await member(db), open, i + 1, job);
  }
  const view = await activityDetail(host, event.id);
  assert.equal(view.registeredCount, 3);
  assert.deepEqual(
    view.registrationSeats.map((seat) => seat.occupied),
    [true, true, true, false]
  );
  const seatId = view.registrationSeats[3].id;
  const roster = () =>
    db.registration.findMany({ where: { activityId: event.id }, orderBy: { seatNumber: 'asc' } });
  const messages = () =>
    db.notification.findMany({ where: { subjectId: event.id }, orderBy: { seq: 'asc' } });
  const original = await roster();
  const earlier = await messages();
  assert.equal(original.length, 3);
  assert.equal(earlier.length, 3);

  const attempts = [];
  for (const membership of ['MEMBER', 'FRIEND', 'MEMBER', 'FRIEND']) {
    const person = await member(db, { membership });
    const body = {
      ...scheduleOf(view),
      seatId,
      job: '龙骑士',
      expectedViewer: person.account.id,
      requestId: randomUUID()
    };
    attempts.push({ person, body });
  }
  const send = ({ person, body }) => activityPost(person, 'register', body);
  const results = await Promise.all(attempts.map(send));
  assert.deepEqual(results.map((result) => result.status).sort(), [200, 409, 409, 409]);
  const winner = results.findIndex((result) => result.status === 200);
  const saved = await dataOf(results[winner]);
  assert.equal(saved.rosterVersion, view.rosterVersion + 1);
  const rows = await roster();
  assert.equal(rows.length, 4);
  assert.deepEqual(rows.slice(0, 3), original);
  assert.ok(rows.every((row) => !row.endedAt));
  assert.equal(rows[3].id, saved.registration.id);
  assert.equal(rows[3].accountId, attempts[winner].person.account.id);
  assert.equal(rows[3].seatId, seatId);
  assert.equal(rows[3].seatNumber, 4);
  const notes = await messages();
  assert.deepEqual(notes.slice(0, 3), earlier);
  assert.equal(notes.length, 4);
  assert.equal(notes[3].source, 'activity-joined');
  assert.equal(notes[3].recipientId, host.account.id);
  for (const [i, { person, body }] of attempts.entries()) {
    assert.equal(await receipts(body.requestId), Number(i === winner));
    if (i === winner) continue;
    assert.equal((await dataOf(results[i], 409)).code, 'CONFLICT');
    assert.ok(!rows.some((row) => row.accountId === person.account.id));
    assert.ok(!notes.some((note) => [note.actorId, note.recipientId].includes(person.account.id)));
    assert.ok(!(await activityDetail(person, event.id)).registration);
  }
  assert.deepEqual(await dataOf(await send(attempts[winner])), saved);
  assert.deepEqual(await roster(), rows);
  assert.deepEqual(await messages(), notes);
  const full = await activityDetail(host, event.id);
  assert.equal(full.registeredCount, 4);
  assert.equal(full.rosterVersion, saved.rosterVersion);
  assert.ok(full.registrationSeats.every((seat) => seat.occupied));
});

function queuedSign(person, today, clock) {
  const path = 'checkins/sign';
  const ready = Promise.withResolvers();
  const api = endpoints[path];
  const requestId = randomUUID();
  const response = request(path, {
    cookie: person.cookie,
    body: { requestId, expectedViewer: person.account.id, today },
    registry: {
      [path]: {
        ...api,
        async run(tx, ctx) {
          ctx.clock = () => new Date(clock());
          ctx.now = ctx.clock();
          const [row] = await tx.$queryRaw`SELECT pg_backend_pid() AS pid`;
          ready.resolve(row.pid);
          return api.run(tx, ctx);
        }
      }
    }
  });
  return {
    requestId,
    response,
    async waiting(holder) {
      const pid = await Promise.race([ready.promise, response.then(() => null)]);
      const until = performance.now() + 4000;
      while (pid && performance.now() < until) {
        const [row] =
          await holder.$queryRaw`SELECT pg_backend_pid() = ANY(pg_blocking_pids(${pid}::integer)) AS blocked`;
        if (row.blocked) return true;
        await delay(10);
      }
      return false;
    }
  };
}

test('同一账号两台设备在北京月末跨零点排队签到，过期请求不能代签或覆盖任一天的时间', async () => {
  const first = await member(db);
  const second = { account: first.account, cookie: await login(first) };
  assert.ok(first.cookie !== second.cookie);
  const midnight = base + 31 * day;
  const yesterday = beijingDateKey(midnight - 1);
  const today = beijingDateKey(midnight);
  const original = randomUUID();
  const prior = await sign(first, midnight - 2, { requestId: original });
  assert.deepEqual(prior, { day: yesterday, at: midnight - 2 });

  // 设备一用旧页面发起新请求，确定在等资格锁后跨日。设备二用当天日期入队。
  let now = midnight - 1;
  let oldPage, currentPage, oldWaiting, currentWaiting;
  try {
    await transaction(async (holder) => {
      await lock(holder, eligibilityKey);
      oldPage = queuedSign(first, yesterday, () => now);
      oldWaiting = await oldPage.waiting(holder);
      now = midnight;
      currentPage = queuedSign(second, today, () => now);
      currentWaiting = await currentPage.waiting(holder);
    });
  } finally {
    await Promise.all([oldPage?.response, currentPage?.response]);
  }
  assert.ok(oldWaiting && currentWaiting, '两台设备的签到请求都须在 PostgreSQL 等待本次资格锁');
  await dataOf(await oldPage.response, 409);
  const current = await dataOf(await currentPage.response);
  assert.deepEqual(current, { day: today, at: midnight });
  assert.equal(await receipts(oldPage.requestId), 0);
  assert.equal(await receipts(currentPage.requestId), 1);

  // 两份成功回执分别在另一会话回放，旧日期不应写进新月。
  assert.deepEqual(await sign(second, midnight + 1, { requestId: original, today: yesterday }), prior);
  assert.deepEqual(await sign(first, midnight + 2, { requestId: currentPage.requestId, today }), current);
  const rows = await db.checkin.findMany({
    where: { accountId: first.account.id },
    orderBy: { day: 'asc' },
    select: { day: true, at: true }
  });
  assert.deepEqual(rows, [
    { day: yesterday, at: new Date(midnight - 2) },
    { day: today, at: new Date(midnight) }
  ]);
  for (const person of [first, second]) {
    const view = await getAt(person, 'checkins', {}, midnight + 3);
    assert.equal(view.done, true);
    assert.deepEqual(view.days, [midnight]);
  }
});
