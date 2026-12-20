import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { makeAccount, member } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import { restore } from '../fixtures/astra-lifecycle.mjs';
import { base, day, hour, mine, join, leave } from '../fixtures/astra-lotteries.mjs';
import {
  accountId,
  draw,
  openDraw,
  disable,
  membership,
  tickets,
  summary,
  current,
  deliveries,
  notices
} from '../fixtures/astra-draw.mjs';

const due = base + 2 * day;
const later = due + 5 * day;
let isolated, db, owner, creator;
before(async () => {
  isolated = await createAstraDatabase();
  db = isolated.db;
  owner = await member(db, { role: 'SUPER_ADMIN' });
  creator = await member(db);
});
after(async () => isolated?.close());
const membersOnly = { audience: 'MEMBER' };
const ready = (actors) => openDraw(creator, actors, due, membersOnly);
const facts = (actor) =>
  db.accountTransition.findMany({
    where: { accountId: accountId(actor) },
    orderBy: [{ at: 'asc' }, { seq: 'asc' }]
  });
const origin = (actor) => db.accountOrigin.findUniqueOrThrow({ where: { accountId: accountId(actor) } });
const versions = (actor) =>
  db.account.findUniqueOrThrow({
    where: { id: accountId(actor) },
    select: { version: true, membership: true, eligibilityUpdates: true }
  });
async function verify(event, actors) {
  const saved = await tickets(db, event);
  assert.deepEqual(saved.map((x) => x.accountId).sort(), actors.map(accountId).sort());
  assert.equal((await summary(db, event)).participants, actors.length);
  assert.equal((await deliveries(db, event)).length, actors.length);
  return saved;
}
async function incomplete(event) {
  await assert.rejects(draw(db, event, later), (error) => error.message === 'LOTTERY_ELIGIBILITY_INCOMPLETE');
  assert.equal((await current(db, event)).state, 'OPEN');
  assert.equal(await summary(db, event), null);
  assert.deepEqual(await tickets(db, event), []);
  assert.deepEqual(await deliveries(db, event), []);
  assert.deepEqual(await notices(db, event), []);
}

test('创建基线包含初始身份与启用状态，登记后迟到的处理按计划时刻身份筛选，后续降级不能使当时有效的报名失效', async () => {
  const late = await member(db),
    early = await member(db),
    same = await member(db);
  const event = await ready([late, early, same]);
  const start = await origin(late);
  assert.equal(start.createdAt.getTime(), late.account.createdAt.getTime());
  assert.equal(start.membership, 'MEMBER');
  assert.equal(start.disabled, false);
  await membership(owner, early, 'FRIEND', due - 1);
  await membership(owner, same, 'FRIEND', due);
  await membership(owner, late, 'FRIEND', due + 1);
  await membership(owner, early, 'MEMBER', due + 1);
  await membership(owner, same, 'MEMBER', due + 1);
  await draw(db, event, later);
  const [ticket] = await verify(event, [late]);
  assert.equal(ticket.membership, 'MEMBER');
  assert.equal(ticket.joinedAt.getTime(), due - day + 1);
  assert.equal(ticket.count, null);
  const snapshot = await mine(late, event, later);
  assert.equal(snapshot.mine.membership, 'MEMBER');
  assert.equal(snapshot.mine.eligible, true);
  assert.equal(snapshot.mine.state, 'ACTIVE');
  for (const actor of [early, same]) {
    assert.notEqual((await mine(actor, event, later)).mine.state, 'ACTIVE');
    assert.equal((await mine(actor, event, later)).mine.prize, null);
  }
});

test('身份变化恰在计划毫秒时按序号处理，纯角色变动带来的跳版不造成历史缺口', async () => {
  const included = await member(db),
    excluded = await member(db);
  const event = await ready([included, excluded]);
  const first = included.account.version;
  await membership(owner, included, 'MEMBER', due - 3, 'ADMIN');
  await membership(owner, included, 'FRIEND', due, 'ADMIN');
  await membership(owner, included, 'FRIEND', due, 'NONE');
  await membership(owner, included, 'MEMBER', due, 'NONE');
  const rows = await facts(included);
  assert.deepEqual(
    rows.map((x) => [x.at.getTime(), x.version, x.beforeMembership, x.membership]),
    [
      [due, first + 2, 'MEMBER', 'FRIEND'],
      [due, first + 4, 'FRIEND', 'MEMBER']
    ]
  );
  assert.ok(rows[0].seq < rows[1].seq);
  assert.equal(Number((await versions(included)).eligibilityUpdates), 2);
  await membership(owner, excluded, 'FRIEND', due);
  await membership(owner, excluded, 'MEMBER', due);
  await membership(owner, excluded, 'FRIEND', due);
  await membership(owner, excluded, 'MEMBER', due + 1);
  await draw(db, event, later);
  await verify(event, [included]);
});

test('启停边界按计划时刻判断，恰好恢复可入场，恰好停用被排除，之后恢复或停用不改资格', async () => {
  const off = await member(db),
    on = await member(db),
    late = await member(db),
    back = await member(db);
  const event = await ready([off, on, late, back]);
  await disable(owner, on, due - 1);
  await disable(owner, back, due - 1);
  await disable(owner, off, due);
  const enrolled = await restore(owner, on, due);
  await disable(owner, late, due + 1);
  const missed = await restore(owner, back, due + 1);
  await draw(db, event, later);
  await verify(event, [enrolled, late]);
  assert.equal((await mine(enrolled, event, later)).mine.state, 'ACTIVE');
  assert.notEqual((await mine(missed, event, later)).mine.state, 'ACTIVE');
  const reenabled = await restore(owner, late, later + 1);
  assert.equal((await mine(reenabled, event, later + 1)).mine.state, 'ACTIVE');
  const restored = await restore(owner, off, later + 2);
  assert.notEqual((await mine(restored, event, later + 2)).mine.state, 'ACTIVE');
  await verify(event, [enrolled, reenabled]);
});

test('初始为停用亲友的账号恢复后报名，计划时仍是亲友则按亲友资格留券，不用之后升级的值覆盖', async () => {
  const actor = await makeAccount(db, { membership: 'FRIEND', disabledAt: new Date(base) });
  const baseline = await origin(actor);
  assert.equal(baseline.disabled, true);
  assert.equal(baseline.membership, 'FRIEND');
  const event = await openDraw(creator, [], due);
  const recovered = await restore(owner, actor, due - 2 * hour);
  await join(recovered, event, due - hour);
  await membership(owner, recovered, 'MEMBER', due + 1);
  await draw(db, event, later);
  const [ticket] = await verify(event, [recovered]);
  assert.equal(ticket.membership, 'FRIEND');
  assert.equal((await mine(recovered, event, later)).mine.membership, 'FRIEND');
});

test('即使存在边界处的报名数据，账号和手动报名都必须严格早于计划时刻，退出严格早于计划时刻才排除', async () => {
  const first = await makeAccount(db, { createdAt: new Date(due - 1) });
  const exact = await makeAccount(db, { createdAt: new Date(due) });
  const after = await makeAccount(db, { createdAt: new Date(due + 1) });
  const atTime = await makeAccount(db),
    laterEntry = await makeAccount(db),
    left = await makeAccount(db),
    same = await makeAccount(db);
  const event = await openDraw(creator, [], due);
  // 正常入口会先拒绝截止时刻的写入。直接准备边界行以验证 worker 自身也严格筛选。
  await db.lotteryEntry.createMany({
    data: [
      [first, due - 1],
      [exact, due - 1],
      [after, due - 1],
      [atTime, due],
      [laterEntry, due + 1],
      [left, due - 2, due - 1],
      [same, due - 2, due]
    ].map(([actor, at, exit]) => ({
      lotteryId: event.id,
      accountId: accountId(actor),
      joinedAt: new Date(at),
      ...(exit ? { leftAt: new Date(exit), version: 2 } : {})
    }))
  });
  await draw(db, event, later);
  await verify(event, [first, same]);
});

test('只追加的创建基线不可改删，资格变化必须由数据库计数，即使身份往返后与原值相同也报历史缺口', async () => {
  const broken = await member(db),
    good = await member(db);
  const id = accountId(broken);
  const event = await ready([good, broken]);
  const other = await ready([good]);
  const original = await origin(broken);
  for (const query of [
    'UPDATE "AccountOrigin" SET disabled=NOT disabled WHERE "accountId"=$1',
    'DELETE FROM "AccountOrigin" WHERE "accountId"=$1'
  ])
    await assert.rejects(isolated.pool.query(query, [id]), (error) => error.code === '23514');
  assert.deepEqual(await origin(broken), original);
  for (const membership of ['FRIEND', 'MEMBER'])
    await db.account.updateMany({
      where: { id },
      data: { membership, version: { increment: 1 } }
    });
  assert.deepEqual(await facts(broken), []);
  const account = await versions(broken);
  assert.equal(account.eligibilityUpdates, 2);
  assert.equal(account.membership, original.membership);
  await incomplete(event);
  await incomplete(event);
  await draw(db, other, later);
  await verify(other, [good]);
});

test('已经退出的账号缺历史不阻塞其他候选人', async () => {
  const stale = await member(db),
    active = await member(db);
  const event = await ready([stale, active]);
  await leave(stale, event, due - 1);
  await db.account.updateMany({
    where: { id: accountId(stale) },
    data: { disabledAt: new Date(due), version: { increment: 1 } }
  });
  assert.equal((await versions(stale)).eligibilityUpdates, 1);
  assert.deepEqual(await facts(stale), []);
  await draw(db, event, later);
  await verify(event, [active]);
});
