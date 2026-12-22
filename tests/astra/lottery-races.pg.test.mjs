import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { eligibilityKey, lock, transaction } from '@artzoo/db/astra';
import { beijingDateKey } from '@artzoo/domain';
import { conflict } from '../../apps/web/server/astra/contract.ts';
import { endpoints } from '../../apps/web/server/astra/routes.ts';
import { dataOf, member, request } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import { activityTime } from '../fixtures/astra-activities.mjs';
import {
  base,
  day,
  lotteryDraft,
  createLottery,
  join,
  leave,
  cancel,
  sign,
  mine,
  getAt
} from '../fixtures/astra-lotteries.mjs';

let isolated, db, creator;
before(async () => {
  isolated = await createAstraDatabase();
  db = isolated.db;
  creator = await member(db);
});
after(async () => isolated?.close());

const due = base + day;
const signup = 'lotteries/join',
  quit = 'lotteries/leave',
  stop = 'lotteries/cancel',
  publish = 'lotteries/create',
  checkin = 'checkins/sign';
const regular = () => createLottery(creator, lotteryDraft(due));
const receipt = (body) => db.requestReceipt.count({ where: { requestId: body.requestId } });
const byId = (event) => db.lottery.findUniqueOrThrow({ where: { id: event.id } });
const entries = (event) => db.lotteryEntry.findMany({ where: { lotteryId: event.id } });
const alerts = (event) =>
  db.notification.findMany({ where: { subjectId: event.id, source: 'lottery-canceled' } });
const send = (actor, path, body, registry) => request(path, { cookie: actor.cookie, body, registry });
const payload = (actor, body) => ({ ...body, requestId: randomUUID(), expectedViewer: actor.account.id });
const command = (actor, event, entryVersion = 0) => payload(actor, { ...event, entryVersion });

// 标记执行请求所在的 PG 连接，直到数据库确认它的阻塞者就是测试持锁事务。
async function blockedBy(holder, pid, attempt) {
  const waiting = await Promise.race([pid.promise, attempt.then(() => null)]);
  if (!waiting) return false;
  const deadline = Date.now() + 4000;
  do {
    const [row] =
      await holder.$queryRaw`SELECT pg_backend_pid() = ANY(pg_blocking_pids(${waiting}::integer)) AS blocked`;
    if (row.blocked) return true;
    await delay(10);
  } while (Date.now() < deadline);
  return false;
}
function queued(actor, path, body, time) {
  const endpoint = endpoints[path];
  const pid = Promise.withResolvers();
  const outcome = send(actor, path, body, {
    [path]: {
      ...endpoint,
      async run(tx, ctx) {
        ctx.clock = () => new Date(time());
        ctx.now = ctx.clock();
        const [row] = await tx.$queryRaw`SELECT pg_backend_pid() AS pid`;
        pid.resolve(row.pid);
        return endpoint.run(tx, ctx);
      }
    }
  });
  return { outcome, blocked: (tx) => blockedBy(tx, pid, outcome) };
}
async function crossBoundary(actor, path, body, status) {
  let at = due - 1,
    blocked,
    task;
  try {
    await transaction(async (tx) => {
      if (path === checkin) await lock(tx, eligibilityKey);
      await lock(tx, 'lottery-catalog');
      task = queued(actor, path, body, () => at);
      blocked = await task.blocked(tx);
      at = due;
    });
  } finally {
    if (task) await task.outcome;
  }
  assert.ok(blocked, '未观察到请求等待业务锁 ' + path);
  await dataOf(await task.outcome, status);
  assert.equal(await receipt(body), 0);
}

test('请求在预定时刻前一毫秒进入，等待目录锁跨过开奖后发布、参加、退出和取消均须重新检查时间', async () => {
  const actor = await member(db);
  const open = await regular(),
    entered = await regular();
  await join(actor, entered, base + 1);
  const before = await db.lottery.count();
  await crossBoundary(creator, publish, payload(creator, { draft: lotteryDraft(due) }), 400);
  await crossBoundary(actor, signup, command(actor, open), 409);
  await crossBoundary(actor, quit, command(actor, entered, 1), 409);
  await crossBoundary(creator, stop, payload(creator, { ...entered, confirmed: true }), 409);
  assert.equal(await db.lottery.count(), before);
  assert.deepEqual(await entries(open), []);
  assert.equal((await entries(entered))[0].leftAt, null);
  assert.equal((await byId(entered)).state, 'OPEN');
  assert.deepEqual(await alerts(entered), []);
});

test('等锁期间跨过北京零点，旧签到页不能补签上一天，也不能擅自签到第二天', async () => {
  const actor = await member(db);
  const body = payload(actor, { today: beijingDateKey(due - 1) });
  await crossBoundary(actor, checkin, body, 409);
  assert.equal(await db.checkin.count({ where: { accountId: actor.account.id } }), 0);
  const fresh = await sign(actor, due);
  assert.equal(fresh.day, beijingDateKey(due));
  assert.equal(fresh.at, due);
});

test('同一报名版本并发只能有一个新请求成功，同号并行退出回放原回执。重新加入后迟到的旧回执不再次退出', async () => {
  const actor = await member(db);
  const event = await regular();
  const commands = [command(actor, event), command(actor, event)];
  const attempts = await Promise.all(
    commands.map((body) => send(actor, signup, body, activityTime(signup, base + 1)))
  );
  assert.deepEqual(attempts.map((x) => x.status).sort(), [200, 409]);
  const won = attempts.findIndex((x) => x.status === 200);
  assert.equal(await receipt(commands[won]), 1);
  assert.equal(await receipt(commands[1 - won]), 0);
  assert.equal((await entries(event)).length, 1);
  const body = command(actor, event, 1);
  const perform = async (at) => dataOf(await send(actor, quit, body, activityTime(quit, at)));
  const [first, second] = await Promise.all([perform(base + 2), perform(base + 2)]);
  assert.deepEqual(first, second);
  assert.equal(first.entryVersion, 2);
  assert.equal(await receipt(body), 1);
  await join(actor, event, base + 3, 2);
  assert.deepEqual(await perform(base + 4), first);
  const current = await mine(actor, event, base + 4);
  assert.equal(current.mine.state, 'ACTIVE');
  assert.equal(current.entryVersion, 3);
  assert.equal((await entries(event))[0].leftAt, null);
});

test('两名不同账号同时参加同场不会互相覆盖，也不增加公共版本', async () => {
  const event = await regular();
  const people = [await member(db), await member(db)];
  const results = await Promise.all(people.map((actor) => join(actor, event, base + 1)));
  assert.ok(results.every((row) => row.entryVersion === 1 && row.state === 'ACTIVE' && row.revision === 1));
  assert.equal((await byId(event)).revision, 1);
  assert.deepEqual(
    (await entries(event)).map((row) => row.accountId).sort(),
    people.map((x) => x.account.id).sort()
  );
  await Promise.all(people.map((actor) => leave(actor, event, base + 2)));
  assert.ok((await entries(event)).every((x) => x.version === 2 && x.leftAt.getTime() === base + 2));
});

async function ordered(first, second) {
  const api = activityTime(first.path, base + 1)[first.path];
  let task, blocked;
  try {
    const result = await send(first.actor, first.path, first.body, {
      [first.path]: {
        ...api,
        async run(tx, ctx) {
          const output = await api.run(tx, ctx);
          task = queued(second.actor, second.path, second.body, () => base + 2);
          blocked = await task.blocked(tx);
          return output;
        }
      }
    });
    await dataOf(result);
  } finally {
    if (task) await task.outcome;
  }
  assert.ok(blocked);
  await dataOf(await task.outcome, second.status);
  assert.equal(await receipt(first.body), 1);
  assert.equal(await receipt(second.body), second.status === 200 ? 1 : 0);
}

test('参加先拿到锁则取消通知新参与者，取消先提交则排队的参加请求不留下未通知的记录', async () => {
  const actor = await member(db);
  for (const joinFirst of [true, false]) {
    const event = await regular();
    const enter = { actor, path: signup, body: command(actor, event), status: 409 };
    const close = {
      actor: creator,
      path: stop,
      body: payload(creator, { ...event, confirmed: true }),
      status: 200
    };
    if (joinFirst) await ordered(enter, close);
    else await ordered(close, enter);
    const saved = await byId(event);
    assert.equal(saved.state, 'CANCELLED');
    assert.equal(saved.revision, 2);
    assert.equal((await entries(event)).length, joinFirst ? 1 : 0);
    assert.deepEqual(
      (await alerts(event)).map((x) => x.recipientId),
      joinFirst ? [actor.account.id] : []
    );
  }
});

async function abortAfterWrite(actor, path, body, readBack, at = base + 1) {
  const endpoint = activityTime(path, at)[path];
  let staged;
  const outcome = await send(actor, path, body, {
    [path]: {
      ...endpoint,
      async run(tx, ctx) {
        const result = await endpoint.run(tx, ctx);
        staged = await readBack(tx, result);
        conflict('模拟事务提交前故障');
      }
    }
  });
  await dataOf(outcome, 409);
  assert.equal(await receipt(body), 0);
  return staged;
}

test('发布和参加在最终写入后故障，场次、奖项、报名和回执全部回滚，同号仍可成功重试', async () => {
  const actor = await member(db);
  const draft = lotteryDraft(due, {
    prizes: [
      { name: '甲', quantity: 2 },
      { name: '乙', quantity: 1 }
    ]
  });
  const body = payload(creator, { draft });
  const saved = await abortAfterWrite(creator, publish, body, async (tx, result) => ({
    id: result.id,
    prizes: await tx.lotteryPrize.count({ where: { lotteryId: result.id } })
  }));
  assert.equal(saved.prizes, 2);
  assert.equal(await db.lottery.count({ where: { id: saved.id } }), 0);
  assert.equal(await db.lotteryPrize.count({ where: { lotteryId: saved.id } }), 0);
  await getAt(creator, 'lotteries/publication', { requestId: body.requestId }, base + 1, 404);
  const event = await createLottery(creator, draft, base + 2, { requestId: body.requestId });
  assert.equal(await db.lotteryPrize.count({ where: { lotteryId: event.id } }), 2);
  const input = command(actor, event);
  const pending = await abortAfterWrite(
    actor,
    signup,
    input,
    (tx) => tx.lotteryEntry.count({ where: { lotteryId: event.id } }),
    base + 2
  );
  assert.equal(pending, 1);
  assert.deepEqual(await entries(event), []);
  await dataOf(await send(actor, signup, input, activityTime(signup, base + 3)));
  assert.equal((await entries(event)).length, 1);
  assert.equal(await receipt(input), 1);
});

test('取消和通知必须一起提交，模拟通知已写但事务未提交，重试恰好产生一份有效提醒', async () => {
  const actor = await member(db);
  const event = await regular();
  await join(actor, event, base);
  const body = payload(creator, { ...event, confirmed: true });
  const staged = await abortAfterWrite(creator, stop, body, async (tx) => ({
    state: (await tx.lottery.findUniqueOrThrow({ where: { id: event.id } })).state,
    recipients: await tx.notification.count({ where: { subjectId: event.id, source: 'lottery-canceled' } })
  }));
  assert.deepEqual(staged, { state: 'CANCELLED', recipients: 1 });
  assert.equal((await byId(event)).state, 'OPEN');
  assert.deepEqual(await alerts(event), []);
  const result = await cancel(creator, event, base + 2, { requestId: body.requestId });
  assert.equal(result.revision, 2);
  assert.equal((await alerts(event)).length, 1);
  assert.equal(await receipt(body), 1);
});

test('数据库拒绝修改已发布的标题、开奖时间、奖品与签到日期，也不能直接删除历史', async () => {
  const actor = await member(db);
  const event = await regular();
  await sign(actor, base);
  const check = async (text, id) => {
    await assert.rejects(isolated.pool.query(text, [id]), (error) => error.code === '23514');
  };
  await check(
    'UPDATE "Lottery" SET "title"="title" || chr(65), "revision"="revision"+1 WHERE id=$1',
    event.id
  );
  await check(
    'UPDATE "Lottery" SET "drawAt"="drawAt" + interval \'1 minute\', "revision"="revision"+1 WHERE id=$1',
    event.id
  );
  await check('DELETE FROM "Lottery" WHERE id=$1', event.id);
  await check('UPDATE "LotteryPrize" SET quantity=2 WHERE "lotteryId"=$1', event.id);
  await check('DELETE FROM "LotteryPrize" WHERE "lotteryId"=$1', event.id);
  await check(
    'UPDATE "Checkin" SET "at"="at" + interval \'1 minute\' WHERE "accountId"=$1',
    actor.account.id
  );
  await check('DELETE FROM "Checkin" WHERE "accountId"=$1', actor.account.id);
  assert.equal((await byId(event)).revision, 1);
  assert.equal((await byId(event)).drawAt.getTime(), due);
  assert.equal(await db.checkin.count({ where: { accountId: actor.account.id } }), 1);
});

test('通用回执过期后由签到和发布记录恢复原结果，不补签新日、不重复建场，换载荷不得冒用发布编号', async () => {
  const actor = await member(db);
  const signing = randomUUID(),
    publishing = randomUUID();
  const draft = lotteryDraft(base + day);
  const first = await sign(actor, base, { requestId: signing });
  const event = await createLottery(actor, draft, base, { requestId: publishing });
  const expire = await db.requestReceipt.updateMany({
    where: { requestId: { in: [signing, publishing] } },
    data: { createdAt: new Date(Date.now() - 2 * day), expiresAt: new Date(Date.now() - 1) }
  });
  assert.equal(expire.count, 2);
  const later = base + 2 * day;
  await createLottery(actor, { ...draft, title: '另一场' }, later, { requestId: publishing, status: 409 });
  assert.deepEqual(await createLottery(actor, draft, later, { requestId: publishing }), event);
  assert.deepEqual(await sign(actor, later, { requestId: signing, today: first.day }), first);
  assert.equal(await db.lottery.count({ where: { creatorId: actor.account.id } }), 1);
  assert.equal(await db.checkin.count({ where: { accountId: actor.account.id } }), 1);
  assert.equal((await getAt(actor, 'checkins', {}, later)).done, false);
});

test('提交者不能伪造他人的账号或发起者身份，读取他人签到与报名也会被拒绝', async () => {
  const actor = await member(db);
  const event = await regular();
  const spoof = { accountId: creator.account.id };
  await getAt(actor, 'lotteries/mine', { ids: event.id, ...spoof }, base, 400);
  await getAt(actor, 'checkins', spoof, base, 400);
  for (const [path, body] of [
    [signup, { ...command(actor, event), ...spoof }],
    [publish, { draft: lotteryDraft(due), creatorId: creator.account.id }],
    [checkin, { actorId: creator.account.id }]
  ]) {
    const input = payload(actor, body);
    await dataOf(await send(actor, path, input, activityTime(path, base)), 400);
    assert.equal(await receipt(input), 0);
  }
  assert.deepEqual(await entries(event), []);
  assert.equal(await db.lottery.count({ where: { creatorId: actor.account.id } }), 0);
  assert.equal(
    await db.checkin.count({ where: { accountId: { in: [creator.account.id, actor.account.id] } } }),
    0
  );
});
