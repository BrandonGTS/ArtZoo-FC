import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { drawLottery, deliverLottery } from '@artzoo/db/astra';
import { beijingDateKey, beijingMonthKey } from '@artzoo/domain';
import { dataOf, member, request } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import { activityTime } from '../fixtures/astra-activities.mjs';
import { updatePath } from '../fixtures/astra-lifecycle.mjs';
import { base, day, monthlyDraft, createLottery } from '../fixtures/astra-lotteries.mjs';
import {
  accountId,
  openDraw,
  draw,
  current,
  tickets,
  summary,
  deliveries,
  notices
} from '../fixtures/astra-draw.mjs';

let isolated, db, owner, creator;
before(async () => {
  isolated = await createAstraDatabase();
  db = isolated.db;
  owner = await member(db, { role: 'SUPER_ADMIN' });
  creator = await member(db);
});
after(async () => isolated?.close());

const due = base + day;
async function blocking(holder, ready, job) {
  const pid = await Promise.race([ready.promise, job.then(() => null)]);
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

// 先让用户的真实操作写完但暂不提交，在独立 PG 连接启动后台任务。
// 确认请求持有的事务锁正在阻塞后台后再返回，使后者只能从提交后的状态计算。
async function behind(actor, path, body, at, work) {
  const endpoint = activityTime(path, at)[path];
  let task, waiting;
  const registry = {
    [path]: {
      ...endpoint,
      async run(tx, ctx) {
        const value = await endpoint.run(tx, ctx);
        const ready = Promise.withResolvers();
        task = db.$transaction(async (connection) => {
          const [row] = await connection.$queryRaw`SELECT pg_backend_pid() AS pid`;
          ready.resolve(row.pid);
          return work(connection);
        });
        waiting = await blocking(tx, ready, task);
        return value;
      }
    }
  };
  try {
    await dataOf(
      await request(path, {
        cookie: actor.cookie,
        body: { ...body, expectedViewer: accountId(actor) },
        registry
      })
    );
  } finally {
    if (task) await task;
  }
  assert.ok(waiting, '后台操作必须在数据库中等待前一个请求释放锁');
  return task;
}
const drawing = (event) => (tx) => drawLottery(tx, event.id, new Date(due + 1));

test('计划时刻的身份降级尚未提交，开奖必须等待资格时间线锁并按降级后的身份排除', async () => {
  const actor = await member(db);
  const event = await openDraw(creator, [actor], due, { audience: 'MEMBER' });
  const result = await behind(
    owner,
    updatePath,
    {
      id: accountId(actor),
      version: actor.account.version,
      disabled: false,
      membership: '其他亲友',
      role: 'NONE',
      reason: '调整参与范围'
    },
    due,
    drawing(event)
  );
  assert.equal(result.participants, 0);
  assert.equal(result.unassigned, 1);
  assert.deepEqual(await tickets(db, event), []);
  assert.deepEqual(await deliveries(db, event), []);
});

test('最后一毫秒的月签尚未提交，开奖等待后包含这一天并只生成一张资格券', async () => {
  const actor = await member(db);
  const event = await createLottery(creator, monthlyDraft(beijingMonthKey(base), 1, due));
  const result = await behind(
    actor,
    'checkins/sign',
    { today: beijingDateKey(due - 1) },
    due - 1,
    drawing(event)
  );
  assert.equal(result.participants, 1);
  const [ticket] = await tickets(db, event);
  assert.equal(ticket.accountId, accountId(actor));
  assert.equal(ticket.joinedAt.getTime(), due - 1);
  assert.equal(ticket.count, 1);
});

test('最后一毫秒手动参加、退出分别先持有目录锁，开奖必须看到刚提交的有效报名或退出', async () => {
  const actor = await member(db);
  const entering = await openDraw(creator, [], due),
    leaving = await openDraw(creator, [actor], due);
  const result = await behind(
    actor,
    'lotteries/join',
    { ...entering, entryVersion: 0 },
    due - 1,
    drawing(entering)
  );
  assert.equal(result.participants, 1);
  assert.equal((await tickets(db, entering))[0].joinedAt.getTime(), due - 1);
  const withdrawn = await behind(
    actor,
    'lotteries/leave',
    { ...leaving, entryVersion: 1 },
    due - 1,
    drawing(leaving)
  );
  assert.equal(withdrawn.participants, 0);
  assert.deepEqual(await tickets(db, leaving), []);
});

test('治理先持有目录锁，排队中的开奖或投递都要重验下架状态，已封存的结果保持不变', async () => {
  const actor = await member(db);
  const opened = await openDraw(creator, [actor], due),
    sealed = await openDraw(creator, [actor], due);
  const command = ({ id, revision }) => ({ id, revision, confirmed: true, reason: '治理测试' });
  const stopped = await behind(owner, 'lotteries/moderate', command(opened), due, drawing(opened));
  assert.equal(stopped, null);
  assert.equal(await summary(db, opened), null);
  assert.deepEqual(await deliveries(db, opened), []);
  await draw(db, sealed, due + 1);
  const before = await tickets(db, sealed);
  await behind(owner, 'lotteries/moderate', command(await current(db, sealed)), due + 2, (tx) =>
    deliverLottery(tx, sealed.id, new Date(due + 3))
  );
  assert.deepEqual(await notices(db, sealed), []);
  assert.deepEqual(await tickets(db, sealed), before);
});
