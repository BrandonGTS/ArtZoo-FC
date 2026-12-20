import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { eligibilityKey, lock, transaction } from '@artzoo/db/astra';
import { toBeijingPicker } from '@artzoo/domain';
import { conflict } from '../../apps/web/server/astra/contract.ts';
import { endpoints } from '../../apps/web/server/astra/routes.ts';
import { dataOf, login, member, request } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import {
  activityDraft,
  activityTime,
  registerActivity,
  registrationOf,
  scheduleOf
} from '../fixtures/astra-activities.mjs';
import {
  base,
  minute,
  hour,
  game,
  fullGame,
  getAt,
  writeAt,
  mark,
  finishAction
} from '../fixtures/astra-scores.mjs';
import {
  preview,
  confirmation,
  apply,
  changeStatus,
  history,
  withoutFingerprint,
  statusPath,
  activityRow,
  bookingRow,
  affectedNotices
} from '../fixtures/astra-lifecycle.mjs';

let isolated, db, owner, otherOwner, host;
before(async () => {
  isolated = await createAstraDatabase();
  db = isolated.db;
  owner = await member(db, { role: 'SUPER_ADMIN' });
  otherOwner = await member(db, { role: 'SUPER_ADMIN' });
  host = await member(db);
});
after(async () => isolated?.close());
const book = 'activities/register';
const action = (actor, path, body, registry) => request(path, { cookie: actor.cookie, body, registry });
const receipt = (body) => db.requestReceipt.count({ where: { requestId: body.requestId } });
const detail = (actor, event, at = base) => getAt(actor, 'activities/detail', { id: event.id }, at);
const signup = (row, index = 0) => ({
  ...scheduleOf(row),
  seatId: row.registrationSeats[index].id,
  requestId: randomUUID()
});
const accountState = (client, accountId) =>
  client.account.findUniqueOrThrow({
    where: { id: accountId },
    select: { id: true, authVersion: true, version: true, disabledAt: true }
  });

test('预览绑定超管、活动版本、席位和通知接收者。人数相同甚至名单完全一样也不能沿用旧确认', async () => {
  const target = await member(db),
    guest = await member(db);
  const start = base + 4 * hour;
  const event = await game(target, start, { capacity: 2 });
  const view = await detail(guest, event);
  const { registration } = await registerActivity(guest, view, 1, undefined, { at: base });
  const original = await preview(owner, target);
  assert.deepEqual(await preview(owner, target, base + 1), original);
  const other = await preview(otherOwner, target);
  assert.deepEqual(withoutFingerprint(other), withoutFingerprint(original));
  assert.ok(other.fingerprint !== original.fingerprint);
  await changeStatus(otherOwner, confirmation(original), base, 409);
  const moved = await writeAt(
    guest,
    'activities/move',
    {
      ...scheduleOf(view),
      ...registrationOf(registration),
      seatId: view.registrationSeats[1].id
    },
    base + 1
  );
  assert.equal(moved.registration.seatNumber, 2);
  const seats = await preview(owner, target, base + 1);
  assert.deepEqual(withoutFingerprint(seats), withoutFingerprint(original));
  assert.ok(seats.fingerprint !== original.fingerprint);
  await changeStatus(owner, confirmation(original), base + 1, 409);
  await finishAction(guest, event.id, 'withdraw', base + 2);
  const replacement = await registerActivity(guest, view, 2, undefined, { at: base + 3 });
  assert.notEqual(replacement.registration.id, registration.id);
  const roster = await preview(owner, target, base + 3);
  assert.deepEqual(withoutFingerprint(roster), withoutFingerprint(seats));
  await changeStatus(owner, confirmation(seats), base + 3, 409);
  await writeAt(
    target,
    'activities/edit',
    {
      ...scheduleOf(event),
      draft: activityDraft({
        duration: 60,
        capacity: 2,
        startsAt: toBeijingPicker(start),
        requirements: '提前就位'
      })
    },
    base + 4
  );
  const edited = await preview(owner, target, base + 4);
  assert.deepEqual(withoutFingerprint(edited), withoutFingerprint(roster));
  await changeStatus(owner, confirmation(roster), base + 4, 409);
  await db.account.update({ where: { id: guest.account.id }, data: { name: '改名后的报名者' } });
  const renamed = await preview(owner, target, base + 5);
  assert.equal(renamed.hosted[0].people[0].name, '改名后的报名者');
  await changeStatus(owner, confirmation(edited), base + 5, 409);
  assert.equal((await activityRow(db, event.id)).canceledAt, null);
  assert.deepEqual(await history(owner, target), []);
  await apply(owner, renamed, base + 5);
  assert.equal((await bookingRow(db, registration.id)).exit, 'WITHDRAWN');
  assert.equal((await bookingRow(db, replacement.registration.id)).exit, 'CANCELED');
  assert.equal((await affectedNotices(db, [event.id])).length, 1);
});

test('报名截止、开场、到场登记及缺席修订逐次作废旧预览，新确认才能冲回最新缺席', async () => {
  const target = await member(db),
    person = await member(db);
  const {
    event,
    registrations: [record]
  } = await fullGame(target, [person], base);
  const boundary = base - 30 * minute;
  const before = await preview(owner, target, boundary - 1);
  const closed = await preview(owner, target, boundary);
  assert.deepEqual(withoutFingerprint(closed), withoutFingerprint(before));
  await changeStatus(owner, confirmation(before), boundary, 409);
  const begun = await preview(owner, target, base);
  assert.equal(begun.hosted[0].started, true);
  await changeStatus(owner, confirmation(closed), base, 409);
  await mark(target, event, record, 'PRESENT', base + 1);
  const marked = await preview(owner, target, base + 1);
  assert.deepEqual(withoutFingerprint(marked), withoutFingerprint(begun));
  await changeStatus(owner, confirmation(begun), base + 1, 409);
  await mark(target, event, record, 'ABSENT', base + 2, 1);
  const corrected = await preview(owner, target, base + 2);
  assert.equal(corrected.hosted[0].reversed, 2);
  await changeStatus(owner, confirmation(marked), base + 2, 409);
  assert.equal(await db.scoreEvent.count({ where: { registrationId: record.id, revokedAt: null } }), 1);
  await apply(owner, corrected, base + 2);
  assert.equal(await db.scoreEvent.count({ where: { registrationId: record.id, revokedAt: null } }), 0);
});

test('两位超管分别确认同一版本，只有一次停用和一份影响历史', async () => {
  const target = await member(db);
  const { event } = await fullGame(target, [host], base + hour);
  const actors = [owner, otherOwner];
  const commands = await Promise.all(actors.map(async (actor) => confirmation(await preview(actor, target))));
  const answers = await Promise.all(
    actors.map((actor, i) => action(actor, statusPath, commands[i], activityTime(statusPath, base)))
  );
  assert.deepEqual(answers.map((x) => x.status).sort(), [200, 409]);
  const index = answers.findIndex((x) => x.status === 200);
  const audit = await history(owner, target);
  assert.equal(audit.length, 1);
  assert.equal(audit[0].actor.id, actors[index].account.id);
  assert.equal(await receipt(commands[index]), 1);
  assert.equal(await receipt(commands[1 - index]), 0);
  assert.equal((await affectedNotices(db, [event.id])).length, 1);
  assert.equal(await db.accountTransition.count({ where: { accountId: target.account.id } }), 1);
});

// 只在测试事务里控制先后顺序。由 PG 确认另一个连接确实在等本事务持有的锁。
function waitingRequest(actor, path, body, time = () => base) {
  const ready = Promise.withResolvers();
  const endpoint = endpoints[path];
  const outcome = action(actor, path, body, {
    [path]: {
      ...endpoint,
      async run(tx, ctx) {
        ctx.clock = () => new Date(time());
        ctx.now = ctx.clock();
        const [row] = await tx.$queryRaw`SELECT pg_backend_pid() AS pid`;
        ready.resolve(row.pid);
        return endpoint.run(tx, ctx);
      }
    }
  });
  return {
    outcome,
    async blockedBy(tx) {
      const pid = await Promise.race([ready.promise, outcome.then(() => null)]);
      if (!pid) return false;
      const limit = Date.now() + 4000;
      do {
        const [check] =
          await tx.$queryRaw`SELECT pg_backend_pid() = ANY(pg_blocking_pids(${pid}::integer)) AS waiting`;
        if (check.waiting) return true;
        await delay(10);
      } while (Date.now() < limit);
      return false;
    }
  };
}
async function queueBehind(first, second) {
  let waiting, follower;
  const { path, actor, body } = first;
  const endpoint = activityTime(path, base)[path];
  try {
    const response = await action(actor, path, body, {
      [path]: {
        ...endpoint,
        async run(tx, ctx) {
          const result = await endpoint.run(tx, ctx);
          follower = waitingRequest(second.actor, second.path, second.body);
          waiting = await follower.blockedBy(tx);
          return result;
        }
      }
    });
    await dataOf(response);
  } finally {
    if (follower) await follower.outcome;
  }
  assert.ok(waiting);
  await dataOf(await follower.outcome, 409);
  assert.equal(await receipt(first.body), 1);
  assert.equal(await receipt(second.body), 0);
}

test('报名已入事务尚未提交，排队的停用拿锁后必须重新给出影响清单，不能漏掉新报名', async () => {
  const target = await member(db),
    guest = await member(db);
  const event = await game(target, base + hour);
  const original = await preview(owner, target);
  assert.equal(original.affected, 0);
  const booking = signup(await detail(guest, event));
  await queueBehind(
    { actor: guest, path: book, body: booking },
    { actor: owner, path: statusPath, body: confirmation(original) }
  );
  const current = await preview(owner, target, base + 1);
  assert.equal(current.disabled, false);
  assert.equal(current.affected, 1);
  assert.equal(current.hosted[0].people[0].id, guest.account.id);
  assert.equal((await activityRow(db, event.id)).canceledAt, null);
  assert.deepEqual(await affectedNotices(db, [event.id]), []);
  await apply(owner, current, base + 1);
  assert.equal((await affectedNotices(db, [event.id]))[0].recipientId, guest.account.id);
});

test('停用先锁定活动，排队的新报名不能在已取消活动留下席位或站内消息', async () => {
  const target = await member(db),
    guest = await member(db);
  const event = await game(target, base + hour);
  const plan = await preview(owner, target);
  const body = signup(await detail(guest, event));
  await queueBehind(
    { actor: owner, path: statusPath, body: confirmation(plan) },
    { actor: guest, path: book, body }
  );
  assert.equal((await activityRow(db, event.id)).cancelCause, 'DISABLED');
  assert.equal(await db.registration.count({ where: { activityId: event.id } }), 0);
  assert.equal(await db.notification.count({ where: { subjectId: event.id } }), 0);
});

test('目标本人刚完成登入预检，实际写报名时账号已停用，原会话不得重入', async () => {
  const target = await member(db);
  const event = await game(host, base + hour);
  const body = signup(await detail(target, event));
  const plan = await preview(owner, target);
  const ready = Promise.withResolvers(),
    resume = Promise.withResolvers();
  const pending = action(target, book, body, {
    [book]: {
      ...activityTime(book, base)[book],
      async prepare() {
        ready.resolve(true);
        await resume.promise;
      }
    }
  });
  try {
    assert.ok(await Promise.race([ready.promise, pending.then(() => false)]));
    await apply(owner, plan);
  } finally {
    resume.resolve();
  }
  await dataOf(await pending, 401);
  assert.equal(await receipt(body), 0);
  assert.equal(await db.registration.count({ where: { activityId: event.id } }), 0);
  assert.equal((await activityRow(db, event.id)).canceledAt, null);
});

test('等待身份时间线锁期间跨过开场，锁后再取时间，过期确认不会留下任何停用副作用', async () => {
  const target = await member(db);
  const { event } = await fullGame(target, [host], base);
  const plan = await preview(owner, target, base - 1);
  const body = confirmation(plan);
  let at = base - 1,
    waiting,
    follower;
  try {
    await transaction(async (tx) => {
      await lock(tx, eligibilityKey);
      follower = waitingRequest(owner, statusPath, body, () => at);
      waiting = await follower.blockedBy(tx);
      at = base;
    });
  } finally {
    if (follower) await follower.outcome;
  }
  assert.ok(waiting);
  await dataOf(await follower.outcome, 409);
  assert.equal(await receipt(body), 0);
  assert.equal((await activityRow(db, event.id)).canceledAt, null);
  assert.equal((await accountState(db, target.account.id)).disabledAt, null);
  assert.deepEqual(await history(owner, target), []);
  const current = await preview(owner, target, base);
  assert.equal(current.hosted[0].started, true);
  await apply(owner, current);
});

test('停用事务末尾故障同时回滚账号、所有设备、影响历史、活动、报名、冲回和通知，同号重试只处理一次', async () => {
  const target = await member(db),
    participant = await member(db);
  const extra = await login(target);
  const accountId = target.account.id;
  const own = await fullGame(target, [participant], base - minute * 5);
  const joined = await fullGame(host, [target], base - minute * 5);
  const ids = [own.event.id, joined.event.id];
  await mark(target, own.event, own.registrations[0], 'ABSENT', base - 2);
  await mark(host, joined.event, joined.registrations[0], 'ABSENT', base - 1);
  const plan = await preview(owner, target);
  assert.equal(plan.sessions, 2);
  const body = confirmation(plan);
  const persons = [accountId, participant.account.id];
  const facts = async (client) => ({
    account: await accountState(client, accountId),
    sessions: await client.session.count({ where: { accountId, revokedAt: null } }),
    changes: await client.accountTransition.count({ where: { accountId } }),
    audits: await client.audit.count({ where: { targetId: accountId, action: 'MEMBER_DISABLED' } }),
    activities: await client.activity.findMany({
      where: { id: { in: ids } },
      orderBy: { id: 'asc' },
      select: { id: true, cancelCause: true, canceledAt: true, scheduleVersion: true, rosterVersion: true }
    }),
    registrations: await client.registration.findMany({
      where: { activityId: { in: ids } },
      orderBy: { id: 'asc' },
      select: { id: true, exit: true, endedAt: true, version: true }
    }),
    events: await client.scoreEvent.findMany({
      where: { activityId: { in: ids } },
      orderBy: { seq: 'asc' },
      select: { id: true, version: true, revokedAt: true }
    }),
    standings: await client.standing.findMany({
      where: { accountId: { in: persons } },
      orderBy: { accountId: 'asc' }
    }),
    adjustments: await client.scoreChange.count({ where: { accountId: { in: persons } } }),
    notices: await affectedNotices(client, ids),
    scoreNotices: await client.notification.count({
      where: { recipientId: { in: persons }, source: 'score-change' }
    })
  });
  const original = await facts(db);
  assert.equal(original.sessions, 2);
  assert.equal(original.adjustments, 2);
  assert.equal(original.notices.length, 0);
  assert.ok(original.standings.every((row) => row.points === 2));
  const api = activityTime(statusPath, base)[statusPath];
  let staged;
  const failed = await action(owner, statusPath, body, {
    [statusPath]: {
      ...api,
      async run(tx, ctx) {
        await api.run(tx, ctx);
        staged = await facts(tx);
        conflict('模拟停用写入完成后抛错');
      }
    }
  });
  await dataOf(failed, 409);
  assert.equal(staged.account.disabledAt.getTime(), base);
  assert.equal(staged.sessions, 0);
  assert.equal(staged.changes, 1);
  assert.equal(staged.audits, 1);
  assert.equal(staged.adjustments, 4);
  assert.equal(staged.notices.length, 2);
  assert.ok(staged.scoreNotices > original.scoreNotices);
  assert.ok(staged.events.length === 2 && staged.events.every((e) => e.revokedAt.getTime() === base));
  assert.ok(staged.standings.length === 2 && staged.standings.every((x) => x.points === 0));
  assert.deepEqual(staged.registrations.map((row) => row.exit).sort(), ['CANCELED', 'DISABLED']);
  assert.equal(staged.activities.find((row) => row.id === own.event.id).cancelCause, 'DISABLED');
  assert.deepEqual(await facts(db), original);
  assert.equal(await receipt(body), 0);
  assert.deepEqual(await preview(owner, target), plan);
  for (const cookie of [target.cookie, extra]) {
    const current = await dataOf(await request('session', { cookie }));
    assert.equal(current.user.id, accountId);
  }
  const result = await changeStatus(owner, body);
  const committed = await facts(db);
  assert.equal(committed.audits, 1);
  assert.equal(committed.changes, 1);
  assert.equal(committed.sessions, 0);
  assert.equal(committed.adjustments, 4);
  assert.equal(committed.notices.length, 2);
  assert.deepEqual(await changeStatus(owner, body, base + 1), result);
  assert.deepEqual(await facts(db), committed);
  assert.equal(await receipt(body), 1);
});
