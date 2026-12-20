import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { beijingMonthKey, toBeijingParts } from '@artzoo/domain';
import { member } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import { preview, apply, restore, updatePath } from '../fixtures/astra-lifecycle.mjs';
import {
  base,
  hour,
  day,
  monthlyDraft,
  createLottery,
  mine,
  join,
  leave,
  cancel,
  moderate,
  sign,
  getAt,
  writeAt
} from '../fixtures/astra-lotteries.mjs';
let isolated, db, owner, creator;
before(async () => {
  isolated = await createAstraDatabase();
  db = isolated.db;
  owner = await member(db, { role: 'SUPER_ADMIN' });
  creator = await member(db);
});
after(async () => isolated?.close());
const year = toBeijingParts(base).year;
const start = (month) => Date.parse(year + '-' + String(month).padStart(2, '0') + '-01T00:00:00+08:00');
const monthly = (month, minDays, drawAt, at, patch) =>
  createLottery(creator, monthlyDraft(beijingMonthKey(month), minDays, drawAt, patch), at);
const calendar = (actor, at, month = beijingMonthKey(at)) => getAt(actor, 'checkins', { month }, at);
const entry = (actor, event) =>
  db.lotteryEntry.findUnique({
    where: { lotteryId_accountId: { accountId: actor.account.id, lotteryId: event.id } }
  });
const change = (actor, version, membership, at) =>
  writeAt(
    owner,
    updatePath,
    {
      id: actor.account.id,
      disabled: false,
      role: actor.account.role,
      reason: '调整正式参与资格',
      version,
      membership
    },
    at
  );

test('同场可计入发布前签到，达标自动参加。签到日历、多场资格和本人详情随单次签到同步变化', async () => {
  const actor = await member(db);
  await sign(actor, base + 1);
  await sign(actor, base + day + 1);
  const published = base + day + hour;
  const due = base + 5 * day;
  const first = await monthly(base, 2, due, published);
  const second = await monthly(base, 3, due, published);
  const automatic = await mine(actor, first, published);
  assert.equal(automatic.mine.state, 'ACTIVE');
  assert.equal(automatic.mine.count, 2);
  assert.equal(automatic.mine.source, 'AUTO');
  assert.ok(automatic.mine.joinedAt);
  assert.equal(automatic.entryVersion, 0);
  const waiting = await mine(actor, second, published);
  assert.equal(waiting.mine.state, 'NONE');
  assert.equal(waiting.mine.count, 2);
  assert.equal(waiting.mine.joinedAt, null);
  assert.equal((await calendar(actor, published)).joined, 1);
  await join(actor, first, published, 0, 409);
  await join(actor, second, published, 0, 409);
  await leave(actor, second, published, 0, 409);
  const qualified = base + 2 * day;
  await sign(actor, qualified);
  const both = await getAt(actor, 'lotteries/mine', { ids: first.id + ',' + second.id }, qualified);
  assert.equal(both.items.length, 2);
  for (const row of both.items) {
    assert.equal(row.mine.state, 'ACTIVE');
    assert.equal(row.mine.source, 'AUTO');
    assert.equal(row.mine.count, 3);
    assert.equal(row.mine.prize, null);
  }
  assert.equal(await entry(actor, first), null);
  assert.equal((await calendar(actor, qualified)).joined, 2);
  await moderate(owner, second, qualified + 1);
  assert.equal((await calendar(actor, qualified + 1)).joined, 1);
  await cancel(creator, first, qualified + 2);
  assert.equal((await calendar(actor, qualified + 2)).joined, 0);
});

test('提前开奖按预定时刻严格截断，北京零点当日签到不计入已截止场，仍计入同月稍后开奖场', async () => {
  const actor = await member(db),
    begin = start(2),
    due = begin + 2 * day;
  const early = await monthly(begin, 2, due, base);
  const later = await monthly(begin, 2, due + day, base);
  await sign(actor, begin + day);
  await sign(actor, due);
  const missed = await mine(actor, early, due);
  assert.equal(missed.mine.count, 1);
  assert.equal(missed.mine.state, 'NONE');
  const included = await mine(actor, later, due);
  assert.equal(included.mine.count, 2);
  assert.equal(included.mine.state, 'ACTIVE');
  const today = await calendar(actor, due);
  assert.equal(today.joined, 1);
  assert.deepEqual(today.days, [begin + day, due]);
  assert.equal((await calendar(actor, due + day)).joined, 0);
  await leave(actor, later, due + day, 0, 409);
});

test('次月开奖只统计目标月，包含月末最后一毫秒。跨月签到既不补上月，也不丢上月有效参加', async () => {
  const actor = await member(db),
    begin = start(3),
    until = start(4);
  const yes = await monthly(begin, 1, until + day, base);
  const no = await monthly(begin, 2, until + day, base);
  await sign(actor, begin - 1);
  await sign(actor, until - 1);
  await sign(actor, until);
  assert.equal((await mine(actor, yes, until)).mine.state, 'ACTIVE');
  const missed = await mine(actor, no, until);
  assert.equal(missed.mine.count, 1);
  assert.equal(missed.mine.state, 'NONE');
  assert.equal((await calendar(actor, until)).joined, 0);
  const prior = await calendar(actor, until, beijingMonthKey(begin));
  assert.deepEqual(prior.days, [until - 1]);
  assert.equal(prior.joined, 1);
  assert.equal((await calendar(actor, until + day, beijingMonthKey(begin))).joined, 0);
});

test('正式成员场的亲友管理员可签到但不能自动入场，身份恢复重新纳入。自愿退出后永久放弃且不影响其他场', async () => {
  const actor = await member(db, { role: 'ADMIN', membership: 'FRIEND' });
  const begin = start(5),
    due = begin + 7 * day;
  const strict = await monthly(begin, 1, due, base, { audience: 'MEMBER' });
  const open = await monthly(begin, 1, due, base);
  await sign(actor, begin);
  const before = await mine(actor, strict, begin);
  assert.equal(before.mine.state, 'NONE');
  assert.equal(before.mine.eligible, false);
  assert.equal((await calendar(actor, begin)).joined, 1);
  const first = await change(actor, actor.account.version, '正式成员', begin + 1);
  assert.equal((await calendar(actor, begin + 1)).joined, 2);
  assert.equal((await mine(actor, strict, begin + 1)).mine.state, 'ACTIVE');
  const demoted = await change(actor, first.version, '其他亲友', begin + 2);
  assert.equal((await calendar(actor, begin + 2)).joined, 1);
  const restored = await change(actor, demoted.version, '正式成员', begin + 3);
  assert.equal((await calendar(actor, begin + 3)).joined, 2);
  const withdrew = await leave(actor, strict, begin + 4, 0);
  assert.deepEqual(withdrew, { ...strict, state: 'WITHDRAWN', entryVersion: 1 });
  const record = await entry(actor, strict);
  assert.equal(record.leftAt.getTime(), begin + 4);
  await leave(actor, strict, begin + 5, 1, 409);
  await join(actor, strict, begin + 5, 1, 409);
  const again = await change(actor, restored.version, '其他亲友', begin + 6);
  await change(actor, again.version, '正式成员', begin + 7);
  await sign(actor, begin + day);
  assert.equal((await mine(actor, strict, begin + day)).mine.state, 'WITHDRAWN');
  assert.equal((await mine(actor, open, begin + day)).mine.state, 'ACTIVE');
  assert.equal((await calendar(actor, begin + day)).joined, 1);
  assert.deepEqual(await entry(actor, strict), record);
});

test('月签取消只通知已达标且当时有效的参与者，不要求物理加入记录，已主动退出、未达标和停用者排除', async () => {
  const active = await member(db),
    removed = await member(db),
    disabled = await member(db),
    returned = await member(db),
    missed = await member(db);
  const begin = start(6),
    due = begin + 5 * day;
  const event = await monthly(begin, 2, due, base);
  for (const actor of [active, removed, disabled, returned, missed]) await sign(actor, begin);
  const at = begin + day;
  for (const actor of [active, removed, disabled, returned]) await sign(actor, at);
  await leave(removed, event, at + 1, 0);
  for (const actor of [disabled, returned]) await apply(owner, await preview(owner, actor, at + 1), at + 1);
  const fresh = await restore(owner, returned, at + 2);
  assert.equal((await mine(fresh, event, at + 2)).mine.state, 'ACTIVE');
  assert.equal(await entry(active, event), null);
  await cancel(creator, event, at + 3);
  const notifications = await db.notification.findMany({
    where: { subjectId: event.id, source: 'lottery-canceled' }
  });
  assert.deepEqual(
    notifications.map((row) => row.recipientId).sort(),
    [active.account.id, returned.account.id].sort()
  );
});

test('取消封存当时的月签参与者，之后的签到、升降级、恢复和重试均不改写参与', async () => {
  const [active, missed, friend, disabled, withdrawn] = await Promise.all([
    member(db),
    member(db),
    member(db, { membership: 'FRIEND' }),
    member(db),
    member(db)
  ]);
  const begin = start(8),
    at = begin + day,
    later = at + day;
  const event = await monthly(begin, 2, begin + 6 * day, base, { audience: 'MEMBER' });
  for (const person of [active, missed, friend, disabled, withdrawn, creator]) await sign(person, begin);
  for (const person of [active, friend, disabled, withdrawn, creator]) await sign(person, at);
  await leave(withdrawn, event, at + 1, 0);
  await apply(owner, await preview(owner, disabled, at + 2), at + 2);
  const requestId = crypto.randomUUID();
  const canceled = await cancel(creator, event, at + 3, { requestId });
  await sign(missed, later);
  await sign(active, later);
  await change(active, active.account.version, '其他亲友', later + 1);
  await change(friend, friend.account.version, '正式成员', later + 2);
  const restored = await restore(owner, disabled, later + 3);
  for (const person of [missed, friend, restored]) {
    const { mine: record } = await mine(person, event, later + 4);
    assert.equal(record.state, 'NONE');
    assert.equal(record.joinedAt, null);
    assert.equal(record.source, null);
    assert.equal(record.eligible, false);
    assert.equal(await entry(person, event), null);
  }
  assert.equal((await mine(missed, event, later + 4)).mine.count, 1);
  assert.equal((await mine(withdrawn, event, later + 4)).mine.state, 'WITHDRAWN');
  for (const person of [active, creator]) {
    const { mine: record } = await mine(person, event, later + 4);
    assert.equal(record.state, 'ACTIVE');
    assert.equal(record.joinedAt, new Date(at).toISOString());
    assert.equal(record.count, 2);
    assert.equal(record.source, 'AUTO');
    assert.equal(record.eligible, false);
  }
  assert.deepEqual(await cancel(creator, event, later + 5, { requestId }), canceled);
  const lotteryId = event.id;
  assert.equal(await db.lotteryEntry.count({ where: { lotteryId } }), 3);
  assert.equal(await db.lotteryTicket.count({ where: { lotteryId } }), 0);
  assert.deepEqual(
    await db.notification.findMany({
      where: { subjectId: lotteryId, source: 'lottery-canceled' },
      select: { recipientId: true }
    }),
    [{ recipientId: active.account.id }]
  );
});

test('取消时投递失败整笔回滚，发布前已达标者的历史参加时间不得早于发布', async () => {
  const person = await member(db),
    begin = start(9),
    published = begin + day;
  await sign(person, begin);
  const event = await monthly(begin, 1, begin + 5 * day, published);
  const lotteryId = event.id;
  const { pool } = isolated;
  await pool.query(
    "CREATE FUNCTION fail_cancel_notice() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'test'; END; $$"
  );
  await pool.query(
    'CREATE TRIGGER test_cancel BEFORE INSERT ON "Notification" FOR EACH ROW WHEN (NEW."source"=\'lottery-canceled\') EXECUTE FUNCTION fail_cancel_notice()'
  );
  try {
    await cancel(creator, event, published + 1, { status: 503 });
    assert.equal((await db.lottery.findUniqueOrThrow({ where: { id: lotteryId } })).state, 'OPEN');
    assert.equal(await db.lotteryEntry.count({ where: { lotteryId } }), 0);
    assert.equal(await db.notification.count({ where: { subjectId: lotteryId } }), 0);
  } finally {
    await pool.query('DROP TRIGGER test_cancel ON "Notification"');
  }
  await cancel(creator, event, published + 2);
  assert.equal((await entry(person, event))?.joinedAt.getTime(), published);
  assert.equal(await db.notification.count({ where: { subjectId: lotteryId } }), 1);
});
