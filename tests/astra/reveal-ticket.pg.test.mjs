import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { login, member } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import { day, getAt, writeAt, mine, drawDetail } from '../fixtures/astra-lotteries.mjs';
import { accountId, openDraw, deliver, snapshot, notices } from '../fixtures/astra-draw.mjs';
import {
  due,
  now,
  week,
  ticket,
  reveal,
  issue,
  statusOf,
  pendingPage,
  secret,
  prize,
  revealed,
  collection,
  remove
} from '../fixtures/astra-reveal.mjs';

let isolated, db, creator, owner;
before(async () => {
  isolated = await createAstraDatabase();
  db = isolated.db;
  creator = await member(db);
  owner = await member(db, { role: 'SUPER_ADMIN' });
});
after(async () => isolated?.close());

function hidden(view) {
  assert.equal(view.mine.prize, null);
  for (const key of ['prizeId', 'seen', 'claim', 'won', 'number', 'ticketId'])
    assert.ok(!Object.hasOwn(view, key));
  assert.ok(!JSON.stringify(view).includes(secret));
}
const inbox = (actor, id, at = now) => getAt(actor, 'inbox/notice', { id }, at);

test('未揭晓只回可操作性，未登录、无本人券、号码冒用或切号均不得取得他人结果', async () => {
  const actor = await member(db),
    other = await member(db);
  const {
    event,
    rows: [row]
  } = await issue(db, creator, [actor]);
  assert.deepEqual(await ticket(actor, event), { id: event.id, reviewable: true });
  hidden(await mine(actor, event, now));
  for (const viewer of [null, creator, other, owner]) {
    const status = viewer ? 404 : 401;
    await ticket(viewer, event, now, status);
    await reveal(viewer, event, now, { status });
  }
  for (const id of [randomUUID(), row.id]) {
    await ticket(actor, { id }, now, 404);
    await reveal(actor, { id }, now, { status: 404 });
  }
  const otherViewer = accountId(other);
  await ticket(actor, event, now, 409, { expectedViewer: otherViewer });
  await reveal(actor, event, now, { status: 409, expectedViewer: otherViewer });
  await ticket(other, event, now, 400, { accountId: accountId(actor) });
  await reveal(other, event, now, { status: 400, actorId: accountId(actor) });
  const pending = await openDraw(creator, [actor], now + day);
  await ticket(actor, pending, now, 404);
  await reveal(actor, pending, now, { status: 404 });
  assert.equal(await revealed(db, row), null);
  assert.equal((await statusOf(actor)).pending, 1);
  assert.deepEqual((await collection(actor)).items, []);
});

test('未刮券可以长期等待。中奖后本人跨设备反复打开和重试仅记录首次揭晓，领取说明不对发起人或管理人员公开', async () => {
  const actor = await member(db, { membership: 'FRIEND' });
  const device = { ...actor, cookie: await login(actor) };
  const {
    event,
    rows: [row]
  } = await issue(db, creator, [actor]);
  const sealed = await snapshot(db, event);
  const at = now + 40 * day;
  const requestId = randomUUID();
  assert.deepEqual(await ticket(device, event, at), { id: event.id, reviewable: true });
  hidden(await mine(device, event, at));
  const result = await reveal(actor, event, at, { requestId });
  assert.deepEqual(result, {
    id: event.id,
    reviewable: true,
    seen: at,
    prize,
    prizeId: row.prizeId,
    claim: secret
  });
  const later = at + 100 * day;
  assert.deepEqual(await reveal(actor, event, later, { requestId }), result);
  assert.deepEqual(await reveal(device, event, later), result);
  assert.deepEqual(await ticket(device, event, later), result);
  const saved = await revealed(db, row);
  assert.equal(saved.seenAt.getTime(), at);
  assert.equal((await statusOf(device, later)).pending, 0);
  const state = await mine(device, event, later);
  assert.equal(state.seen, at);
  assert.equal(state.prizeId, row.prizeId);
  assert.equal(state.mine.prize, prize);
  assert.equal(state.claim, secret);
  for (const viewer of [null, creator, owner, actor]) {
    const publicRow = await drawDetail(viewer, event, later);
    assert.ok(!JSON.stringify(publicRow).includes(secret));
    if (viewer && viewer !== actor) hidden(await mine(viewer, event, later));
  }
  assert.deepEqual(await snapshot(db, event), sealed);
  assert.equal((await collection(device, later)).available, 1);
  assert.equal(await db.requestReceipt.count({ where: { requestId } }), 0);
  for (const sql of [
    'UPDATE "LotteryReveal" SET "seenAt"="seenAt"+interval \'1 minute\' WHERE "ticketId"=$1',
    'DELETE FROM "LotteryReveal" WHERE "ticketId"=$1'
  ])
    await assert.rejects(isolated.pool.query(sql, [row.id]), (error) => error.code === '23514');
  assert.deepEqual(await revealed(db, row), saved);
});

test('未中奖从第一次揭晓而非开奖起计时，满七天精确失效。旧请求不能重新打开或把未中奖券放入收藏', async () => {
  const actors = [await member(db), await member(db)];
  const { event, forActor } = await issue(db, creator, actors);
  const actor = actors.find((person) => forActor(person).prizeId === null);
  const requestId = randomUUID();
  const at = now + 10 * day;
  const result = await reveal(actor, event, at, { requestId });
  assert.deepEqual(result, { id: event.id, seen: at, reviewable: true });
  assert.deepEqual(await ticket(actor, event, at + week - 1), result);
  assert.deepEqual(await reveal(actor, event, at + week - 1), result);
  for (const instant of [at + week, at + week + 1]) {
    const expired = { id: event.id, seen: at, reviewable: false };
    assert.deepEqual(await ticket(actor, event, instant), expired);
    assert.deepEqual(await reveal(actor, event, instant, { requestId }), expired);
    assert.deepEqual(await reveal(actor, event, instant), expired);
    const state = await mine(actor, event, instant);
    assert.equal(state.seen, at);
    assert.equal(state.mine.prize, null);
    assert.ok(!Object.hasOwn(state, 'claim') && !Object.hasOwn(state, 'prizeId'));
    assert.deepEqual((await pendingPage(actor, instant, { pinned: event.id })).items, []);
  }
  assert.equal((await revealed(db, forActor(actor))).seenAt.getTime(), at);
  assert.equal((await collection(actor, at + week)).available, 0);
  assert.deepEqual((await collection(actor, at + week)).items, []);
});

test('先读提醒后揭晓不丢资格，中奖与未中的消息均不透露结果，删除消息不删除本人券', async () => {
  const people = [await member(db), await member(db)];
  const { event, forActor } = await issue(db, creator, people);
  await deliver(db, event, now);
  const messages = await notices(db, event);
  assert.equal(messages.length, 2);
  const copies = new Set();
  for (const person of people) {
    const message = messages.find((x) => x.recipientId === accountId(person));
    const before = await inbox(person, message.id);
    assert.equal(before.target, 'lottery');
    assert.equal(before.subjectId, event.id);
    await writeAt(person, 'inbox/mark', { id: message.id, status: 'read' }, now + 1);
    assert.equal((await inbox(person, message.id, now + 1)).fresh, false);
    assert.equal((await statusOf(person, now + 1)).pending, 1);
    const result = await reveal(person, event, now + 2);
    assert.equal(result.prizeId ?? null, forActor(person).prizeId);
    const after = await inbox(person, message.id, now + 3);
    assert.equal(after.target, 'lottery');
    assert.equal(after.subjectId, event.id);
    assert.doesNotMatch(after.text, /中奖|未中|领取/);
    assert.ok(!JSON.stringify(after).includes(secret) && !JSON.stringify(after).includes(prize));
    copies.add(after.text);
    await writeAt(person, 'inbox/mark', { id: message.id, status: 'deleted' }, now + 4);
    assert.deepEqual(await ticket(person, event, now + 5), result);
    assert.equal((await statusOf(person, now + 5)).pending, 0);
  }
  assert.equal(copies.size, 1);
});

test('同场下架后，未揭晓票与已中奖收藏都不能通过直达、历史、原请求重放或通知恢复原文', async () => {
  const one = await member(db),
    two = await member(db);
  const { event, forActor } = await issue(db, creator, [one, two], {
    prizes: [{ name: prize, quantity: 2 }]
  });
  const requestId = randomUUID();
  await deliver(db, event, now);
  const sent = await notices(db, event);
  await reveal(one, event, now + 1, { requestId });
  await remove(db, owner, event, now + 2);
  await reveal(one, event, now + 3, { requestId, status: 404 });
  for (const person of [one, two]) {
    await ticket(person, event, now + 3, 404);
    await reveal(person, event, now + 3, { status: 404 });
    assert.equal(await mine(person, event, now + 3), undefined);
    assert.equal((await statusOf(person, now + 3)).pending, 0);
    const message = await inbox(
      person,
      sent.find((item) => item.recipientId === accountId(person)).id,
      now + 3
    );
    assert.ok(!message.target && !message.subjectId);
    assert.ok(!JSON.stringify(message).includes(secret));
  }
  assert.equal((await revealed(db, forActor(one))).seenAt.getTime(), now + 1);
  assert.equal(await revealed(db, forActor(two)), null);
  assert.deepEqual((await collection(two, now + 3)).items, []);
});

test('已揭晓场次仅依本人 pinned 临时保留，target 在原顺序定位，跨账号无效，未中奖到期即自动消失', async () => {
  const actor = await member(db),
    other = await member(db);
  const list = [];
  for (let i = 0; i < 7; i++) {
    const { event } = await issue(db, creator, [actor], { title: '揭晓顺序' + i }, due + i * 60000);
    list.unshift(event);
  }
  const foreign = await issue(db, creator, [other]);
  await reveal(other, foreign.event, now);
  const pinned = [list[0].id, list[4].id, foreign.event.id].join(',');
  for (const event of [list[0], list[4]]) await reveal(actor, event, now + 1);
  const plain = await pendingPage(actor, now + 2);
  assert.equal(plain.total, 5);
  assert.equal((await statusOf(actor, now + 2)).pending, 5);
  const first = await pendingPage(actor, now + 2, { pinned });
  const last = await pendingPage(actor, now + 2, { pinned, target: list.at(-1).id });
  assert.deepEqual([first.total, first.totalPages, last.page], [7, 2, 2]);
  assert.deepEqual(
    [...first.items, ...last.items].map((x) => x.id),
    list.map((x) => x.id)
  );
  assert.equal((await pendingPage(other, now + 2, { pinned: list[0].id })).total, 0);
  const expectedViewer = accountId(other);
  await pendingPage(actor, now + 2, { pinned, expectedViewer }, 409);
  const long = Array.from({ length: 200 }, () => randomUUID());
  assert.equal((await pendingPage(actor, now + 2, { pinned: long.join(',') })).total, 5);
  await pendingPage(actor, now + 2, { pinned: [...long, randomUUID()].join(',') }, 400);
  const people = [await member(db), await member(db)];
  const loss = await issue(db, creator, people);
  const unawarded = people.find((person) => !loss.forActor(person).prizeId);
  await reveal(unawarded, loss.event, now);
  assert.equal((await pendingPage(unawarded, now + week - 1, { pinned: loss.event.id })).total, 1);
  assert.equal((await pendingPage(unawarded, now + week, { pinned: loss.event.id })).total, 0);
});
