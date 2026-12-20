import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { conflict } from '../../apps/web/server/astra/contract.ts';
import { dataOf, login, member, request } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import { activityTime } from '../fixtures/astra-activities.mjs';
import { accountId, current, snapshot } from '../fixtures/astra-draw.mjs';
import {
  now,
  issue,
  ownWin,
  ticket,
  reveal,
  revealPath,
  revealed,
  display,
  save,
  savePath,
  slots,
  collection,
  statusOf
} from '../fixtures/astra-reveal.mjs';

let isolated, db, owner, creator;
before(async () => {
  isolated = await createAstraDatabase();
  db = isolated.db;
  creator = await member(db);
  owner = await member(db, { role: 'SUPER_ADMIN' });
});
after(async () => isolated?.close());
const control = 'lotteries/moderate';
const receipts = (body) => db.requestReceipt.count({ where: { requestId: body.requestId } });
const input = (actor, path, body) => ({
  actor,
  path,
  body: { expectedViewer: accountId(actor), requestId: randomUUID(), ...body }
});
const open = (actor, event) => input(actor, revealPath, { id: event.id });
const select = (actor, version, selected) => input(actor, savePath, { version, selected });
async function takedown(event) {
  const { id, revision } = await current(db, event);
  return input(owner, control, { id, revision, confirmed: true, reason: '下架确认' });
}
function send({ actor, path, body }, at, wrap) {
  const registry = activityTime(path, at);
  const endpoint = registry[path];
  if (wrap) registry[path] = { ...endpoint, run: (tx, ctx) => wrap(tx, () => endpoint.run(tx, ctx)) };
  return request(path, { cookie: actor.cookie, body, registry });
}
async function rollback(operation, at, read) {
  let staged;
  const result = await send(operation, at, async (tx, run) => {
    await run();
    staged = await read(tx);
    conflict('模拟提交前失败');
  });
  await dataOf(result, 409);
  assert.ok(staged);
  assert.equal(await receipts(operation.body), 0);
  return staged;
}

test('两个设备同时揭晓含同号重发，数据库只记录一次。已封存的结果和匿名券号不变', async () => {
  const actor = await member(db),
    device = { ...actor, cookie: await login(actor) };
  const {
    event,
    rows: [row]
  } = await issue(db, creator, [actor]);
  const sealed = await snapshot(db, event);
  const requestId = randomUUID();
  const results = await Promise.all([
    reveal(actor, event, now, { requestId }),
    reveal(device, event, now + 1, { requestId }),
    reveal(actor, event, now + 2),
    reveal(device, event, now + 3)
  ]);
  for (const other of results) assert.deepEqual(other, results[0]);
  assert.equal(results[0].prizeId, row.prizeId);
  const stored = await revealed(db, row);
  assert.equal(stored.seenAt.getTime(), results[0].seen);
  assert.ok(results[0].seen >= now && results[0].seen <= now + 3);
  assert.equal((await statusOf(device, now + 4)).pending, 0);
  assert.equal((await collection(actor, now + 4)).available, 1);
  assert.deepEqual(await snapshot(db, event), sealed);
  assert.equal(await receipts({ requestId }), 0);
});

test('揭晓、首次展示和替换展示在事务末尾失败后完整回滚，重试不消耗多余版本或新增收藏', async () => {
  const actor = await member(db);
  const {
    event,
    rows: [row]
  } = await issue(db, creator, [actor]);
  const command = open(actor, event);
  const staged = await rollback(command, now, (tx) => revealed(tx, row));
  assert.equal(staged.seenAt.getTime(), now);
  assert.equal(await revealed(db, row), null);
  assert.equal((await statusOf(actor)).pending, 1);
  assert.equal((await collection(actor)).available, 0);
  assert.deepEqual(await ticket(actor, event), { id: event.id, reviewable: true });
  const result = await dataOf(await send(command, now + 1));
  assert.equal(result.seen, now + 1);
  const first = select(actor, 0, [row.id]);
  const initial = await rollback(first, now + 2, (tx) => slots(tx, actor));
  assert.deepEqual(initial, [{ position: 1, ticketId: row.id }]);
  assert.equal((await display(actor, actor, now + 2)).version, 0);
  assert.deepEqual(await slots(db, actor), []);
  await dataOf(await send(first, now + 3));
  const next = await ownWin(db, creator, actor, '另一张', now + 4);
  const prior = await collection(actor, now + 5);
  const selected = [next.row.id, row.id];
  const changed = select(actor, 1, selected);
  const after = await rollback(changed, now + 5, (tx) => slots(tx, actor));
  assert.deepEqual(
    after.map((item) => item.ticketId),
    selected
  );
  assert.deepEqual(await collection(actor, now + 5), prior);
  const saved = await dataOf(await send(changed, now + 6));
  assert.deepEqual(saved, { selected, version: 2 });
  assert.deepEqual(await dataOf(await send(changed, now + 7)), saved);
  assert.equal((await collection(actor, now + 7)).available, 2);
  assert.equal(await receipts(changed.body), 1);
});

test('不同设备争用相同展示版本时只有一个请求生效，同号并发不能改写目标或重复递增版本', async () => {
  const actor = await member(db),
    device = { ...actor, cookie: await login(actor) };
  const first = await ownWin(db, creator, actor, '第一张'),
    next = await ownWin(db, creator, actor, '第二张');
  const one = first.row.id,
    two = next.row.id;
  const actions = [select(actor, 0, [one, two]), select(device, 0, [two, one])];
  const replies = await Promise.all(actions.map((action) => send(action, now + 1)));
  assert.deepEqual(replies.map((x) => x.status).sort(), [200, 409]);
  const index = replies.findIndex((x) => x.status === 200);
  const winner = actions[index].body;
  assert.equal(await receipts(winner), 1);
  assert.equal(await receipts(actions[1 - index].body), 0);
  assert.deepEqual((await collection(device, now + 2)).selected, winner.selected);
  assert.equal((await display(actor, actor, now + 2)).version, 1);
  const shared = select(actor, 1, [two]);
  const answers = await Promise.all([send(shared, now + 3), send({ ...shared, actor: device }, now + 3)]);
  for (const answer of answers) assert.deepEqual(await dataOf(answer), { version: 2, selected: [two] });
  await dataOf(await send({ ...shared, body: { ...shared.body, selected: [one] } }, now + 4), 409);
  assert.equal(await receipts(shared.body), 1);
  assert.deepEqual(await slots(db, actor), [{ position: 1, ticketId: two }]);
  assert.equal((await display(device, device, now + 4)).version, 2);
});

test('治理末尾故障回滚场次、两人展示位置、版本与审计，恢复后原请求只撤一次', async () => {
  const actors = [await member(db), await member(db)];
  const { event, forActor } = await issue(db, creator, actors, {
    prizes: [{ name: '两人纪念', quantity: 2 }]
  });
  for (const actor of actors) {
    await reveal(actor, event);
    await save(actor, 0, [forActor(actor).id], now + 1);
  }
  const before = await Promise.all(actors.map((actor) => collection(actor, now + 2)));
  const command = await takedown(event);
  const audit = (client) => client.audit.count({ where: { targetId: event.id, action: 'lottery.remove' } });
  const changes = await rollback(command, now + 2, async (tx) => ({
    row: await current(tx, event),
    audit: await audit(tx),
    left: await tx.lotterySlot.count({ where: { accountId: { in: actors.map(accountId) } } }),
    versions: await tx.lotteryGallery.findMany({
      where: { accountId: { in: actors.map(accountId) } },
      select: { version: true }
    })
  }));
  assert.equal(changes.row.removedAt.getTime(), now + 2);
  assert.equal(changes.audit, 1);
  assert.equal(changes.left, 0);
  assert.deepEqual(changes.versions, [{ version: 2 }, { version: 2 }]);
  assert.equal((await current(db, event)).removedAt, null);
  assert.equal(await audit(db), 0);
  assert.deepEqual(await Promise.all(actors.map((actor) => collection(actor, now + 2))), before);
  const result = await dataOf(await send(command, now + 3));
  assert.deepEqual(await dataOf(await send(command, now + 4)), result);
  assert.equal(await audit(db), 1);
  for (const actor of actors) {
    const book = await collection(actor, now + 4);
    assert.equal(book.version, 2);
    assert.equal(book.available, 0);
    assert.deepEqual(book.selected, []);
    assert.equal(book.items[0].archived, true);
  }
});

async function blocked(tx, ready, pending) {
  const pid = await Promise.race([ready.promise, pending.then(() => null)]);
  if (!pid) return false;
  const deadline = Date.now() + 4000;
  do {
    const [row] =
      await tx.$queryRaw`SELECT pg_backend_pid() = ANY(pg_blocking_pids(${pid}::integer)) AS waiting`;
    if (row.waiting) return true;
    await delay(10);
  } while (Date.now() < deadline);
  return false;
}
// 操作一保留业务锁直至数据库确认操作二确实在排队，再提交并由第二个请求重新读取授权。
async function ordered(leader, follower, status) {
  const ready = Promise.withResolvers();
  let pending, waiting;
  try {
    const response = await send(leader, now + 1, async (tx, run) => {
      const output = await run();
      pending = send(follower, now + 2, async (connection, next) => {
        const [row] = await connection.$queryRaw`SELECT pg_backend_pid() AS pid`;
        ready.resolve(row.pid);
        return next();
      });
      waiting = await blocked(tx, ready, pending);
      return output;
    });
    await dataOf(response);
  } finally {
    if (pending) await pending;
  }
  assert.ok(waiting);
  await dataOf(await pending, status);
}

test('治理先于揭晓则不生成收藏，揭晓先于治理则仅保留日期存档，等待中的请求按最新状态处理', async () => {
  for (const revealFirst of [false, true]) {
    const actor = await member(db);
    const {
      event,
      rows: [row]
    } = await issue(db, creator, [actor]);
    const show = open(actor, event),
      hide = await takedown(event);
    if (revealFirst) await ordered(show, hide, 200);
    else await ordered(hide, show, 404);
    assert.equal(Boolean(await revealed(db, row)), revealFirst);
    const book = await collection(actor, now + 3);
    assert.equal(book.available, 0);
    assert.equal(book.items.length, revealFirst ? 1 : 0);
    if (revealFirst) assert.equal(book.items[0].archived, true);
    await reveal(actor, event, now + 4, { status: 404, requestId: show.body.requestId });
  }
});

test('治理先提交则旧展示排序冲突，排序先提交则随后下架自动压紧位置，两种顺序都不能留下失效封面', async () => {
  for (const saveFirst of [false, true]) {
    const actor = await member(db);
    const removed = await ownWin(db, creator, actor, '移除展示');
    const kept = await ownWin(db, creator, actor, '保留封面');
    await save(actor, 0, [kept.row.id, removed.row.id]);
    const reorder = select(actor, 1, [removed.row.id, kept.row.id]);
    const hide = await takedown(removed.event);
    if (saveFirst) await ordered(reorder, hide, 200);
    else await ordered(hide, reorder, 409);
    const own = await display(actor, actor, now + 3);
    assert.equal(own.version, saveFirst ? 3 : 2);
    assert.equal(own.archived, 1);
    assert.deepEqual(
      own.items.map((item) => item.id),
      [kept.row.id]
    );
    assert.deepEqual(await slots(db, actor), [{ position: 1, ticketId: kept.row.id }]);
    assert.equal(await receipts(reorder.body), saveFirst ? 1 : 0);
  }
});
