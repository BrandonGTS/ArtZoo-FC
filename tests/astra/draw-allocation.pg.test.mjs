import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { makeAccount, member } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import { base, day, leave, cancel, moderate } from '../fixtures/astra-lotteries.mjs';
import {
  accountId,
  draw,
  deliver,
  tickets,
  summary,
  deliveries,
  notices,
  current,
  snapshot,
  openDraw
} from '../fixtures/astra-draw.mjs';

let isolated, db, creator, owner;
before(async () => {
  isolated = await createAstraDatabase();
  db = isolated.db;
  creator = await member(db);
  owner = await member(db, { role: 'SUPER_ADMIN' });
});
after(async () => isolated?.close());
const due = base + day;
const prizes = (event) =>
  db.lotteryPrize.findMany({ where: { lotteryId: event.id }, orderBy: { position: 'asc' } });
const create = (people, units) =>
  openDraw(creator, people, due, { prizes: units.map((quantity) => ({ name: '同名奖品', quantity })) });
async function verify(event, ids, at) {
  const rows = await tickets(db, event);
  const rewards = await prizes(event);
  const available = new Map(rewards.map((p) => [p.id, p.quantity]));
  const supply = rewards.reduce((sum, p) => sum + p.quantity, 0);
  const awarded = Math.min(supply, ids.length);
  const result = await summary(db, event);
  assert.equal(result.drawnAt.getTime(), due);
  assert.equal(result.processedAt.getTime(), at);
  assert.equal(result.participants, ids.length);
  assert.equal(result.awarded, awarded);
  assert.equal(result.unassigned, supply - awarded);
  assert.equal(rows.length, ids.length);
  assert.deepEqual(rows.map((row) => row.accountId).sort(), [...ids].sort());
  assert.deepEqual(
    rows.map((row) => row.number),
    Array.from({ length: ids.length }, (_, i) => i + 1)
  );
  assert.equal(new Set(rows.map((row) => row.id)).size, ids.length);
  const taken = new Set();
  for (const row of rows) {
    assert.equal(row.count, null);
    assert.ok(row.joinedAt.getTime() < due);
    if (row.prizeId === null) {
      assert.equal(row.unit, null);
      continue;
    }
    assert.ok(available.has(row.prizeId));
    assert.ok(Number.isInteger(row.unit) && row.unit >= 1 && row.unit <= available.get(row.prizeId));
    taken.add(row.prizeId + '/' + row.unit);
  }
  assert.equal(taken.size, awarded);
  assert.equal(rows.filter((row) => row.prizeId !== null).length, awarded);
  const pending = await deliveries(db, event);
  assert.deepEqual(pending.map((row) => row.accountId).sort(), [...ids].sort());
  assert.ok(pending.every((row) => row.sentAt === null && row.skippedAt === null));
  assert.deepEqual(await notices(db, event), []);
  assert.equal((await current(db, event)).state, 'DRAWN');
  return result;
}

test('严格越过计划时刻才开，记录计划时刻和处理时刻。后续重试只能取回原结果及匿名序号', async () => {
  const person = await member(db);
  const event = await create([creator, person], [1]);
  const original = await snapshot(db, event);
  assert.equal(await draw(db, event, due - 1), null);
  assert.equal(await draw(db, event, due), null);
  assert.deepEqual(await snapshot(db, event), original);
  const actual = await draw(db, event, due + 1);
  const result = await verify(event, [accountId(creator), accountId(person)], due + 1);
  assert.deepEqual(actual, result);
  const sealed = await snapshot(db, event);
  assert.deepEqual(await draw(db, event, due + 5 * day), result);
  assert.deepEqual(await snapshot(db, event), sealed);
});

test('不存在、已取消、治理移除的场次不执行开奖或投递，场次原状不变', async () => {
  const canceled = await create([creator], [1]),
    removed = await create([creator], [1]);
  await cancel(creator, canceled, base + 2);
  await moderate(owner, removed, base + 2);
  for (const event of [canceled, removed, { id: randomUUID() }]) {
    assert.equal(await draw(db, event, due + 1), null);
    await deliver(db, event, due + 2);
    assert.equal(await summary(db, event), null);
    assert.deepEqual(await tickets(db, event), []);
    assert.deepEqual(await deliveries(db, event), []);
    assert.deepEqual(await notices(db, event), []);
  }
  assert.equal((await current(db, canceled)).state, 'CANCELLED');
  assert.equal((await current(db, removed)).removedAt.getTime(), base + 2);
});

test('无人报名、全员退出均产生零人唯一结果，所有份额未分配且不产生任何通知意图', async () => {
  const person = await member(db);
  const empty = await create([], [1, 2, 5]),
    left = await create([person], [1000]);
  await leave(person, left, due - 1);
  for (const event of [empty, left]) {
    const at = due + 3 * day;
    const first = await draw(db, event, at);
    assert.deepEqual(first, await verify(event, [], at));
    assert.deepEqual(await draw(db, event, at + 1), first);
    await deliver(db, event, at + 1);
    assert.deepEqual(await notices(db, event), []);
  }
});

test('同名奖项按独立编号和份号分配，奖品不足、刚好和有余均限制每人最多一份', async () => {
  const people = [
    creator,
    owner,
    await member(db),
    await member(db),
    await member(db, { membership: 'FRIEND' })
  ];
  for (const supply of [
    [2, 1],
    [2, 3],
    [2, 3, 4]
  ]) {
    const event = await create(people, supply);
    await draw(db, event, due + 1);
    await verify(event, people.map(accountId), due + 1);
  }
});

test('一千份是奖品上限而非报名上限。1001 个不同账号应有一张未中奖券和一千个独立份号', async () => {
  const event = await create([], Array(20).fill(50));
  // 批量造数不生成可登录凭据，仍让数据库为每人自动写入创建基线。
  const people = Array.from({ length: 1001 }, (_, index) => ({
    id: randomUUID(),
    name: '抽奖测试' + index,
    region: '陆行鸟',
    world: '红玉海',
    membership: 'MEMBER',
    phoneHash: randomBytes(32).toString('hex'),
    phoneTail: '0000',
    phoneCipher: randomBytes(32).toString('hex'),
    passwordHash: randomBytes(32).toString('hex')
  }));
  await db.account.createMany({ data: people });
  const ids = people.map((person) => person.id);
  await db.lotteryEntry.createMany({
    data: ids.map((accountId) => ({ lotteryId: event.id, accountId, joinedAt: new Date(base + 1) }))
  });
  await draw(db, event, due + 1);
  const result = await verify(event, ids, due + 1);
  assert.equal(result.awarded, 1000);
  assert.equal(result.unassigned, 0);
});

async function forbiddenWrite(sql, values) {
  await assert.rejects(isolated.pool.query(sql, values), (error) => error.code === '23514');
}

test('奖品发布即封存，开奖后禁止增补报名和资格券、改删结果或变更奖品份数', async () => {
  const actor = await member(db),
    outsider = await makeAccount(db);
  const event = await create([actor], [1]);
  const key = [event.id];
  const items = await prizes(event);
  assert.ok(await db.lotterySeal.findUnique({ where: { lotteryId: event.id } }));
  await forbiddenWrite('DELETE FROM "LotterySeal" WHERE "lotteryId"=$1', key);
  await forbiddenWrite(
    'INSERT INTO "LotteryPrize" ("id","lotteryId","position","name","quantity") VALUES ($2,$1,2,$3,1)',
    [event.id, randomUUID(), '追加奖品']
  );
  await draw(db, event, due + 1);
  const before = await snapshot(db, event);
  for (const sql of [
    'UPDATE "LotteryDraw" SET "processedAt"="processedAt"+interval \'1 minute\' WHERE "lotteryId"=$1',
    'DELETE FROM "LotteryDraw" WHERE "lotteryId"=$1',
    'UPDATE "LotteryTicket" SET "prizeId"=NULL,unit=NULL WHERE "lotteryId"=$1',
    'DELETE FROM "LotteryTicket" WHERE "lotteryId"=$1',
    'UPDATE "LotteryEntry" SET "leftAt"="joinedAt" WHERE "lotteryId"=$1',
    'DELETE FROM "LotteryEntry" WHERE "lotteryId"=$1',
    'UPDATE "LotteryPrize" SET quantity=2 WHERE "lotteryId"=$1'
  ])
    await forbiddenWrite(sql, key);
  const values = [event.id, accountId(outsider), new Date(base + 1)];
  await forbiddenWrite(
    'INSERT INTO "LotteryEntry" ("lotteryId","accountId","joinedAt") VALUES ($1,$2,$3)',
    values
  );
  await forbiddenWrite(
    'INSERT INTO "LotteryTicket" ("id","lotteryId","accountId","membership","joinedAt","number") VALUES ($4,$1,$2,\'MEMBER\',$3,2)',
    [...values, randomUUID()]
  );
  assert.deepEqual(await snapshot(db, event), before);
  assert.deepEqual(await prizes(event), items);
});

test('数据库不能提交半份开奖结果或未写完整资格与通知意图的场次，失败后仍可按计划处理', async () => {
  const event = await create([creator], [1]);
  const original = await snapshot(db, event);
  await forbiddenWrite('UPDATE "Lottery" SET state=\'DRAWN\', revision=revision+1 WHERE id=$1', [event.id]);
  await forbiddenWrite(
    'INSERT INTO "LotteryDraw" ("lotteryId","drawnAt","processedAt","participants","awarded","unassigned") VALUES ($1,$2,$3,1,1,0)',
    [event.id, new Date(due), new Date(due + 1)]
  );
  assert.deepEqual(await snapshot(db, event), original);
  await draw(db, event, due + 2);
  await verify(event, [accountId(creator)], due + 2);
});
