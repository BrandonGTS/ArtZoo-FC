import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { beijingMonthKey, toBeijingParts } from '@artzoo/domain';
import { member } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import { restore } from '../fixtures/astra-lifecycle.mjs';
import {
  base,
  day,
  hour,
  monthlyDraft,
  createLottery,
  sign,
  mine,
  leave
} from '../fixtures/astra-lotteries.mjs';
import {
  accountId,
  draw,
  disable,
  membership,
  tickets,
  deliveries,
  summary
} from '../fixtures/astra-draw.mjs';

let isolated, db, creator, owner;
before(async () => {
  isolated = await createAstraDatabase();
  db = isolated.db;
  creator = await member(db);
  owner = await member(db, { role: 'SUPER_ADMIN' });
});
after(async () => isolated?.close());
const year = toBeijingParts(base).year;
const start = (month) => Date.parse(year + '-' + String(month).padStart(2, '0') + '-01T00:00:00+08:00');
const monthly = (begin, minimum, when, created = base, patch = {}) =>
  createLottery(creator, monthlyDraft(beijingMonthKey(begin), minimum, when, patch), created);
async function signDays(actor, ...times) {
  for (const at of times) await sign(actor, at);
}
async function expectOnly(event, actors) {
  const rows = await tickets(db, event);
  const selected = actors.map(accountId).sort();
  assert.deepEqual(rows.map((x) => x.accountId).sort(), selected);
  assert.deepEqual((await deliveries(db, event)).map((x) => x.accountId).sort(), selected);
  assert.equal((await summary(db, event)).participants, actors.length);
  return rows;
}

test('月签从目标月首日累计。发布前已达标从发布时间入场，后来达标按第 N 次签到时间，迟到时不加入 T 及以后的签到', async () => {
  const begin = start(1),
    published = begin + day + hour,
    due = begin + 4 * day;
  const early = await member(db),
    before = await member(db),
    exact = await member(db),
    late = await member(db);
  await signDays(early, begin, begin + day);
  const event = await monthly(begin, 2, due, published);
  await signDays(early, begin + 2 * day, due, due + day);
  await signDays(before, begin + 2 * day, due - 1);
  await signDays(exact, begin + day, due);
  await signDays(late, begin + day, due + 1);
  assert.equal(await db.lotteryEntry.count({ where: { lotteryId: event.id } }), 0);
  const now = due + 3 * day;
  await draw(db, event, now);
  const rows = await expectOnly(event, [early, before]);
  for (const [actor, at, count] of [
    [early, published, 3],
    [before, due - 1, 2]
  ]) {
    const ticket = rows.find((row) => row.accountId === accountId(actor));
    assert.equal(ticket.count, count);
    assert.equal(ticket.joinedAt.getTime(), at);
    const { mine: own } = await mine(actor, event, now);
    assert.equal(own.state, 'ACTIVE');
    assert.equal(own.source, 'AUTO');
    assert.equal(own.count, count);
    assert.equal(own.joinedAt, new Date(at).toISOString());
  }
  for (const actor of [exact, late]) assert.notEqual((await mine(actor, event, now)).mine.state, 'ACTIVE');
});

test('隔月开奖的月签排除前月和后月签到，仅保留目标月最后一毫秒及以前的有效天数', async () => {
  const begin = start(2),
    end = start(3),
    due = end + 3 * day;
  const enough = await member(db),
    missed = await member(db);
  const event = await monthly(begin, 2, due);
  await signDays(enough, begin - 1, begin, end - 1, end, due - 1);
  await signDays(missed, begin - 1, end - 1, end, end + day);
  await draw(db, event, due + 1);
  const [ticket] = await expectOnly(event, [enough]);
  assert.equal(ticket.count, 2);
  assert.equal(ticket.joinedAt.getTime(), end - 1);
  assert.equal((await mine(enough, event, due + 1)).mine.count, 2);
  assert.notEqual((await mine(missed, event, due + 1)).mine.state, 'ACTIVE');
});

test('正式场的月签资格按 T 复核，之后降级或停用不丢券，之后升级或恢复不补入。永久放弃不因身份往返复活', async () => {
  const begin = start(4),
    due = begin + 5 * day;
  const approved = await member(db, { membership: 'FRIEND' }),
    expired = await member(db);
  const optedOut = await member(db),
    late = await member(db),
    locked = await member(db);
  const event = await monthly(begin, 1, due, base, { audience: 'MEMBER' });
  for (const actor of [approved, expired, optedOut, late, locked]) await sign(actor, begin);
  await leave(optedOut, event, begin + 1, 0);
  await membership(owner, optedOut, 'FRIEND', begin + 2);
  await membership(owner, optedOut, 'MEMBER', begin + 3);
  await sign(optedOut, begin + day);
  await membership(owner, expired, 'FRIEND', due - 1);
  await membership(owner, approved, 'MEMBER', due);
  await disable(owner, locked, due);
  await membership(owner, approved, 'FRIEND', due + 1);
  await membership(owner, expired, 'MEMBER', due + 1);
  const returned = await restore(owner, locked, due + 1);
  await disable(owner, late, due + 1);
  const processed = due + day;
  await draw(db, event, processed);
  const rows = await expectOnly(event, [approved, late]);
  assert.ok(rows.every((x) => x.membership === 'MEMBER' && x.count === 1));
  const eligible = await mine(approved, event, processed);
  assert.ok(eligible.mine.eligible && eligible.mine.state === 'ACTIVE');
  assert.equal(eligible.mine.membership, 'MEMBER');
  for (const actor of [expired, returned, optedOut])
    assert.notEqual((await mine(actor, event, processed)).mine.state, 'ACTIVE');
  const fresh = await restore(owner, late, processed + 1);
  assert.equal((await mine(fresh, event, processed + 1)).mine.state, 'ACTIVE');
});

test('只校验已达标且未永久放弃的候选人，其他人的历史缺口不拖住同月抽奖', async () => {
  const begin = start(5),
    due = begin + 5 * day;
  const good = await member(db),
    missed = await member(db),
    left = await member(db);
  const event = await monthly(begin, 2, due);
  await signDays(good, begin, begin + day);
  await signDays(left, begin, begin + day);
  await sign(missed, begin);
  await leave(left, event, begin + day + 1, 0);
  await db.account.updateMany({
    where: { id: { in: [accountId(missed), accountId(left)] } },
    data: { membership: 'FRIEND', version: { increment: 1 } }
  });
  await draw(db, event, due + 1);
  await expectOnly(event, [good]);
  const affected = await monthly(begin, 1, due + day, due);
  await assert.rejects(
    draw(db, affected, due + day + 1),
    (error) => error.message === 'LOTTERY_ELIGIBILITY_INCOMPLETE'
  );
  assert.equal(await summary(db, affected), null);
  assert.deepEqual(await tickets(db, affected), []);
});
