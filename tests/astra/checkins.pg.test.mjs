import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { beijingDateKey, beijingMonthKey, toBeijingParts } from '@artzoo/domain';
import { conflict } from '../../apps/web/server/astra/contract.ts';
import { dataOf, member, request } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import { activityTime } from '../fixtures/astra-activities.mjs';
import { base, day, getAt, writeAt, sign } from '../fixtures/astra-lotteries.mjs';

let isolated, db;
before(async () => {
  isolated = await createAstraDatabase();
  db = isolated.db;
});
after(async () => isolated?.close());

const path = 'checkins/sign';
const calendar = (actor, at, query = {}, status = 200) => getAt(actor, 'checkins', query, at, status);
const entries = (actor) =>
  db.checkin.findMany({
    where: { accountId: actor.account.id },
    orderBy: { day: 'asc' },
    select: { day: true, at: true }
  });
const jan = beijingMonthKey(base);
const febStart = base + 31 * day;

test('没有月签抽奖也可签到，游客和切换账号的旧页面不得读取或代写任何记录', async () => {
  const one = await member(db, { membership: 'FRIEND' }),
    two = await member(db);
  await calendar(null, base, {}, 401);
  await sign(null, base, { status: 401 });
  const expectedViewer = one.account.id;
  await calendar(two, base, { expectedViewer }, 409);
  await writeAt(two, path, { expectedViewer, today: beijingDateKey(base) }, base, 409);
  assert.deepEqual(await calendar(one, base, { expectedViewer }), {
    today: beijingDateKey(base),
    month: jan,
    earliest: jan,
    days: [],
    done: false,
    joined: 0,
    now: base
  });
  assert.deepEqual(await entries(one), []);
  assert.deepEqual(await entries(two), []);
  const saved = await writeAt(one, path, { expectedViewer }, base);
  assert.deepEqual(saved, { day: beijingDateKey(base), at: base });
  const state = await calendar(one, base + 1);
  assert.equal(state.done, true);
  assert.equal(state.joined, 0);
  assert.deepEqual(state.days, [base]);
  assert.deepEqual((await calendar(two, base + 1)).days, []);
});

test('北京月末最后一毫秒和下月零时属于两天，跨日旧日期拒绝，跨日同号重试回放原时间', async () => {
  const actor = await member(db);
  const prior = febStart - 1;
  const requestId = randomUUID();
  const result = await sign(actor, prior, { requestId });
  assert.deepEqual(result, { day: jan + '-31', at: prior });
  const current = await calendar(actor, febStart);
  assert.equal(current.today, beijingMonthKey(febStart) + '-01');
  assert.equal(current.done, false);
  assert.equal(current.earliest, jan);
  assert.deepEqual(current.days, []);
  await sign(actor, febStart, { today: result.day, status: 409 });
  assert.deepEqual(await sign(actor, febStart, { today: result.day, requestId }), result);
  assert.equal((await entries(actor)).length, 1);
  const next = await sign(actor, febStart);
  assert.deepEqual(next, { day: beijingDateKey(febStart), at: febStart });
  const last = await calendar(actor, febStart + 1, { month: jan });
  assert.equal(last.done, true);
  assert.deepEqual(last.days, [prior]);
  assert.deepEqual((await calendar(actor, febStart + 1)).days, [febStart]);
  assert.deepEqual(await entries(actor), [
    { day: result.day, at: new Date(prior) },
    { day: next.day, at: new Date(febStart) }
  ]);
});

test('同一天多请求并发含同号重复，只记第一笔。后续签到间断按真实时刻升序返回', async () => {
  const actor = await member(db, { role: 'ADMIN', membership: 'FRIEND' });
  const key = randomUUID();
  const commands = [key, key, ...Array.from({ length: 5 }, () => randomUUID())];
  const results = await Promise.all(
    commands.map((requestId, index) => sign(actor, base + index, { requestId }))
  );
  const [first] = results;
  assert.ok(results.every((item) => item.at === first.at && item.day === first.day));
  assert.ok(first.at >= base && first.at < base + commands.length);
  assert.equal((await entries(actor)).length, 1);
  assert.deepEqual(await sign(actor, base + day - 1), first);
  await sign(actor, base + 2 * day + 1);
  await sign(actor, base + 4 * day + 2);
  const view = await calendar(actor, base + 5 * day);
  assert.equal(view.done, false);
  assert.deepEqual(view.days, [first.at, base + 2 * day + 1, base + 4 * day + 2]);
  assert.equal(await db.requestReceipt.count({ where: { requestId: key } }), 1);
});

test('跨年和闰二月不漏最后一天。最早月份和当前月独立，不能查询未来月、非法月或补签', async () => {
  const actor = await member(db);
  const year = toBeijingParts(base).year;
  const leap = year + 4 - (year % 4);
  const yearStart = Date.parse(leap + '-01-01T00:00:00+08:00');
  const march = Date.parse(leap + '-03-01T00:00:00+08:00');
  for (const at of [yearStart - 1, yearStart, march - 1, march]) await sign(actor, at);
  const feb = await calendar(actor, march, { month: leap + '-02' });
  assert.deepEqual(feb.days, [march - 1]);
  assert.equal(feb.earliest, leap - 1 + '-12');
  assert.ok(feb.done);
  assert.deepEqual((await calendar(actor, march, { month: '2020-01' })).days, []);
  for (const month of ['2019-12', leap + '-04', leap + '-2', leap + '-00', leap + '-13', 'bad']) {
    await calendar(actor, march, { month }, 400);
  }
  await sign(actor, march, { today: leap + '-02-29', status: 409 });
  await sign(actor, march, { today: leap + '-03-02', status: 409 });
  assert.equal((await entries(actor)).length, 4);
});

test('签到写入后若整笔事务失败，不残留签到和回执，同号重试按实际成功时刻记入', async () => {
  const actor = await member(db);
  const requestId = randomUUID();
  const body = { requestId, expectedViewer: actor.account.id, today: beijingDateKey(base) };
  const endpoint = activityTime(path, base)[path];
  let staged;
  const registry = {
    [path]: {
      ...endpoint,
      async run(tx, ctx) {
        await endpoint.run(tx, ctx);
        staged = await tx.checkin.count({ where: { accountId: actor.account.id } });
        conflict('模拟签到提交前失败');
      }
    }
  };
  await dataOf(await request(path, { cookie: actor.cookie, body, registry }), 409);
  assert.equal(staged, 1);
  assert.equal(await db.requestReceipt.count({ where: { requestId } }), 0);
  assert.deepEqual(await entries(actor), []);
  const saved = await sign(actor, base + 1, { requestId });
  assert.equal(saved.at, base + 1);
  assert.deepEqual((await calendar(actor, base + 2)).days, [base + 1]);
});
