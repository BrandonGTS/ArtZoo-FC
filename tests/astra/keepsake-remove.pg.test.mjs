import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { member } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import { accountId, disable } from '../fixtures/astra-draw.mjs';
import {
  due,
  now,
  secret,
  prize,
  issue,
  ownWin,
  ids,
  reveal,
  remove,
  display,
  collection,
  save,
  slots,
  revealed
} from '../fixtures/astra-reveal.mjs';

let isolated, db, creator, owner, visitor;
before(async () => {
  isolated = await createAstraDatabase();
  db = isolated.db;
  creator = await member(db);
  owner = await member(db, { role: 'SUPER_ADMIN' });
  visitor = await member(db, { membership: 'FRIEND' });
});
after(async () => isolated?.close());
const archive = (id) => ({ id, archived: true, drawnAt: new Date(due).toISOString() });
const prizes = [{ name: prize, quantity: 4 }];
const itemIds = (actor, sets) => sets.map((set) => set.forActor(actor).id);

test('治理同一场多人展示的纪念券，分别从第一、第二、第三位移除并自动前移。未展示者的版本不变', async () => {
  const actors = [];
  for (let i = 0; i < 4; i++) actors.push(await member(db));
  const withdrawn = await issue(db, creator, actors, {
    title: '待移除活动',
    prizes: [{ name: '被移除奖品', quantity: 4 }]
  });
  const one = await issue(db, creator, actors, { title: '保留第一张', prizes });
  const two = await issue(db, creator, actors, { title: '保留第二张', prizes });
  const choices = [
    [withdrawn, one, two],
    [two, withdrawn, one],
    [one, two, withdrawn],
    [two, one]
  ];
  const requests = actors.map(() => randomUUID());
  for (const [i, actor] of actors.entries()) {
    for (const entry of [one, two, withdrawn]) await reveal(actor, entry.event, now);
    await save(actor, 0, itemIds(actor, choices[i]), now + 1, { requestId: requests[i] });
  }
  await remove(db, owner, withdrawn.event, now + 2);
  for (const [i, actor] of actors.entries()) {
    const remaining = choices[i].filter((set) => set !== withdrawn);
    const expected = itemIds(actor, remaining);
    const removed = withdrawn.forActor(actor).id;
    const version = i === 3 ? 1 : 2;
    const mine = await display(actor, actor, now + 3);
    assert.equal(mine.version, version);
    assert.equal(mine.available, 2);
    assert.equal(mine.archived, 1);
    assert.deepEqual(ids(mine.items), expected);
    assert.deepEqual(
      await slots(db, actor),
      expected.map((ticketId, index) => ({ ticketId, position: index + 1 }))
    );
    const profile = await display(visitor, actor, now + 3);
    assert.deepEqual(
      ids(profile.items),
      remaining.map((set) => set.event.id)
    );
    const book = await collection(actor, now + 3);
    assert.equal(book.version, version);
    assert.equal(book.available, 2);
    assert.deepEqual(book.selected, expected);
    assert.equal(book.items.length, 3);
    assert.deepEqual(
      book.items.find((item) => item.id === removed),
      archive(removed)
    );
    const raw = JSON.stringify([profile, mine, book]);
    for (const hidden of ['待移除活动', '被移除奖品', secret, withdrawn.event.id])
      assert.ok(!raw.includes(hidden));
    await save(actor, version, [removed], now + 3, { status: 404 });
    if (i !== 3) await save(actor, 1, expected, now + 3, { status: 409 });
    await save(actor, 0, itemIds(actor, choices[i]), now + 4, { requestId: requests[i] });
    assert.deepEqual(await display(actor, actor, now + 4), mine);
  }
});

test('只剩已下架券时本人保留日期简档，未展示的后续下架不会误增版本。主页和私有简档均不得恢复原文', async () => {
  const actor = await member(db);
  const first = await ownWin(db, creator, actor, '过往活动甲');
  const second = await ownWin(db, creator, actor, '过往活动乙', now + 1);
  await save(actor, 0, [first.row.id], now + 2);
  await remove(db, owner, first.event, now + 3);
  await remove(db, owner, second.event, now + 4);
  const at = now + 5;
  assert.deepEqual(await display(actor, actor, at), { items: [], available: 0, archived: 2, version: 2 });
  assert.deepEqual(await display(visitor, actor, at), { items: [] });
  assert.deepEqual(await collection(actor, at), {
    items: [archive(second.row.id), archive(first.row.id)],
    version: 2,
    selected: [],
    next: null,
    available: 0
  });
  const partial = await collection(actor, at, { limit: 1 });
  assert.equal(partial.next, second.row.id);
  assert.deepEqual((await collection(actor, at, { limit: 1, cursor: partial.next })).items, [
    archive(first.row.id)
  ]);
  await save(actor, 2, [first.row.id], at, { status: 404 });
  assert.deepEqual(await slots(db, actor), []);
});

test('发起账号停用后别人已收藏的中奖券仍在，展示不继续公开停用账号的昵称', async () => {
  const actor = await member(db),
    issuer = await member(db);
  const won = await ownWin(db, issuer, actor, '长期纪念');
  await save(actor, 0, [won.row.id]);
  await disable(owner, issuer, now + 1);
  const own = await collection(actor, now + 2);
  const profile = await display(visitor, actor, now + 2);
  assert.equal(own.available, 1);
  assert.equal(profile.items[0].id, won.event.id);
  const raw = JSON.stringify([own, profile]);
  assert.ok(!raw.includes(issuer.account.name) && !raw.includes(accountId(issuer)));
});

test('直接写入数据库也不得提前揭晓、揭晓已下架奖券、展示他人的票或未中奖券，位置限一到三', async () => {
  const people = [await member(db), await member(db)];
  const result = await issue(db, creator, people);
  const actor = people.find((p) => !result.forActor(p).prizeId);
  const other = people.find((p) => p !== actor);
  const lost = result.forActor(actor);
  const disabled = await issue(db, creator, [actor]);
  const waiting = disabled.forActor(actor);
  const saved = await ownWin(db, creator, actor, '保留的展示');
  const foreign = await ownWin(db, creator, other, '他人的展示');
  const reserve = await ownWin(db, creator, actor, '展示边界测试');
  await reveal(actor, result.event, now);
  await save(actor, 0, [saved.row.id]);
  const insertReveal = (at) =>
    isolated.pool.query('INSERT INTO "LotteryReveal" ("ticketId","seenAt") VALUES ($1,$2)', [
      waiting.id,
      new Date(at)
    ]);
  const insertSlot = (id, position = 2) =>
    isolated.pool.query('INSERT INTO "LotterySlot" ("accountId","ticketId",position) VALUES ($1,$2,$3)', [
      accountId(actor),
      id,
      position
    ]);
  const invalid = (error) => error.code === '23514';
  await assert.rejects(insertReveal(due), invalid);
  await assert.rejects(insertSlot(lost.id), invalid);
  await assert.rejects(insertSlot(foreign.row.id), invalid);
  for (const pos of [0, 4]) await assert.rejects(insertSlot(reserve.row.id, pos), invalid);
  await remove(db, owner, disabled.event, now + 1);
  await assert.rejects(insertReveal(now + 2), invalid);
  await remove(db, owner, reserve.event, now + 3);
  await assert.rejects(insertSlot(reserve.row.id), invalid);
  assert.equal(await revealed(db, waiting), null);
  assert.deepEqual(await slots(db, actor), [{ position: 1, ticketId: saved.row.id }]);
});
