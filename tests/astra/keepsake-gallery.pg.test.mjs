import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { beijingMonthKey } from '@artzoo/domain';
import { member } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import { restore } from '../fixtures/astra-lifecycle.mjs';
import { base, day, createLottery, monthlyDraft, sign } from '../fixtures/astra-lotteries.mjs';
import { accountId, draw, disable } from '../fixtures/astra-draw.mjs';
import {
  now,
  due,
  ownWin,
  issue,
  reveal,
  collection,
  display,
  save,
  slots,
  ids,
  prize,
  secret
} from '../fixtures/astra-reveal.mjs';

let isolated, db, owner, creator, visitor;
before(async () => {
  isolated = await createAstraDatabase();
  db = isolated.db;
  creator = await member(db);
  visitor = await member(db, { membership: 'FRIEND' });
  owner = await member(db, { role: 'SUPER_ADMIN' });
});
after(async () => isolated?.close());
const account = () => member(db);
const drawnAt = new Date(due).toISOString();
function show(row, title, publicView = false) {
  return {
    id: publicView ? row.event.id : row.row.id,
    drawnAt,
    title,
    creator: creator.account.name,
    prize
  };
}
async function verify(actor, version, chosen, available, at) {
  const selected = chosen.map((entry) => entry.row.id);
  assert.deepEqual(
    await slots(db, actor),
    selected.map((ticketId, i) => ({ ticketId, position: i + 1 }))
  );
  const own = await display(actor, actor, at);
  assert.deepEqual(own, {
    version,
    available,
    archived: 0,
    items: chosen.map((item) => show(item, item.title))
  });
  const book = await collection(actor, at);
  assert.equal(book.version, version);
  assert.equal(book.available, available);
  assert.deepEqual(book.selected, selected);
  for (const viewer of [visitor, owner]) {
    const result = await display(viewer, actor, at);
    assert.deepEqual(result, { items: chosen.map((item) => show(item, item.title, true)) });
    const raw = JSON.stringify(result);
    for (const value of [...selected, secret, accountId(actor), accountId(creator)])
      assert.ok(!raw.includes(value));
  }
}
async function win(actor, title, at = now) {
  return { ...(await ownWin(db, creator, actor, title, at)), title };
}

test('本人收藏和他人主页分权。登录访客只见主动展示内容，切换账号后旧请求不得读取、排序或代替本人操作', async () => {
  const actor = await account();
  await display(null, actor, now, 401);
  await collection(null, now, {}, 401);
  await save(null, 0, [], now, { status: 401 });
  await display(visitor, { account: { id: randomUUID() } }, now, 404);
  await display(visitor, { account: { id: 'bad' } }, now, 400);
  await collection(visitor, now, { memberId: accountId(actor) }, 400);
  await collection(owner, now, { memberId: accountId(actor) }, 400);
  const expectedViewer = accountId(actor);
  await display(visitor, actor, now, 409, { expectedViewer });
  await collection(visitor, now, { expectedViewer }, 409);
  await save(visitor, 0, [], now, { expectedViewer, status: 409 });
  assert.deepEqual(await collection(actor), {
    items: [],
    version: 0,
    selected: [],
    available: 0,
    next: null
  });
  await verify(actor, 0, [], 0, now);
  const first = await win(actor, '本人收藏');
  await verify(actor, 0, [], 1, now);
  await save(actor, 0, [first.row.id]);
  await verify(actor, 1, [first], 1, now);
  await disable(owner, actor, now + 1);
  await display(visitor, actor, now + 1, 404);
  await display(owner, actor, now + 1, 404);
  await collection(actor, now + 1, {}, 401);
  const fresh = await restore(owner, actor, now + 2);
  await verify(fresh, 1, [first], 1, now + 2);
});

test('连续保存按明确顺序重排封面、替换和撤去，旧版本不覆盖。取消所有展示不删除收藏', async () => {
  const actor = await account();
  const list = [];
  for (let i = 0; i < 4; i++) list.push(await win(actor, '纪念活动' + i, now + i));
  const [one, two, three, four] = list;
  const actions = [[three, two, one], [two, one, three], [four, three, two], [three, two], [two], []];
  let version = 0;
  for (const [index, chosen] of actions.entries()) {
    const at = now + 10 + index;
    const selected = chosen.map((item) => item.row.id);
    const requestId = randomUUID();
    const result = await save(actor, version, selected, at, { requestId });
    assert.deepEqual(result, { version: version + 1, selected });
    assert.deepEqual(await save(actor, version, selected, at + 1, { requestId }), result);
    await save(actor, version, [one.row.id], at + 1, { status: 409 });
    await verify(actor, ++version, chosen, 4, at + 1);
  }
  const all = await collection(actor, now + 100);
  assert.deepEqual(
    ids(all.items),
    list.reverse().map((item) => item.row.id)
  );
  assert.ok(!JSON.stringify(all).includes(secret));
});

test('选券上限三张且互异，只能用本人已揭晓中奖票号，非法混选不能半写或更改版本', async () => {
  const actor = await account(),
    other = await account();
  const own = await win(actor, '合法票');
  const foreign = await win(other, '他人票');
  const waiting = await issue(db, creator, [actor]);
  const mixed = await issue(db, creator, [actor, other]);
  const loser = [actor, other].find((person) => !mixed.forActor(person).prizeId);
  await reveal(loser, mixed.event);
  const lost = mixed.forActor(loser).id;
  const id = own.row.id;
  await save(actor, 0, [id]);
  for (const selected of [
    [id, id],
    [id, id.toUpperCase()],
    [id, randomUUID(), randomUUID(), randomUUID()],
    ['bad'],
    'bad',
    null
  ]) {
    await save(actor, 1, selected, now + 1, { status: 400 });
  }
  for (const invalid of [foreign.row.id, waiting.forActor(actor).id, randomUUID(), own.event.id]) {
    await save(actor, 1, [id, invalid], now + 1, { status: 404 });
  }
  await save(loser, loser === actor ? 1 : 0, [lost], now + 1, { status: 404 });
  await verify(actor, 1, [own], 1, now + 2);
  assert.deepEqual((await collection(other, now + 2)).selected, []);
});

test('按揭晓时间倒序、同一毫秒按私有券号升序连续分页。翻页保留同一组展示选择，不接受他人游标', async () => {
  const actor = await account(),
    other = await account();
  const list = [];
  for (let i = 0; i < 7; i++) list.push(await win(actor, '分页奖券' + i, now + Math.floor(i / 3)));
  const foreign = await win(other, '其他人的纪念券');
  const expected = list.sort(
    (left, right) => right.result.seen - left.result.seen || left.row.id.localeCompare(right.row.id)
  );
  const selected = [expected[5].row.id, expected[1].row.id];
  await save(actor, 0, selected, now + 3);
  let cursor = null;
  const all = [];
  for (const length of [2, 2, 2, 1]) {
    const page = await collection(actor, now + 4, { limit: 2, ...(cursor ? { cursor } : {}) });
    assert.equal(page.items.length, length);
    assert.equal(page.available, 7);
    assert.equal(page.version, 1);
    assert.deepEqual(page.selected, selected);
    assert.equal(page.next, length === 2 ? page.items.at(-1).id : null);
    all.push(...page.items);
    cursor = page.next;
  }
  assert.deepEqual(
    all,
    expected.map((x) => show(x, x.title))
  );
  assert.deepEqual((await collection(actor, now + 4, { limit: 100 })).items, all);
  for (const query of [{ limit: 0 }, { limit: 101 }, { limit: 1.5 }, { cursor: 'bad' }])
    await collection(actor, now + 4, query, 400);
  for (const cursor of [foreign.row.id, randomUUID()]) await collection(actor, now + 4, { cursor }, 404);
});

test('月签纪念券标明签到要求，主页展示和收藏都不出现领取说明，访客只拿到公共场次号', async () => {
  const actor = await account();
  const end = base + 4 * day;
  const draft = monthlyDraft(beijingMonthKey(base), 2, end, {
    title: '月签纪念',
    claim: secret,
    prizes: [{ name: prize, quantity: 1 }]
  });
  const event = await createLottery(creator, draft);
  for (const at of [base + 1, base + day, base + 2 * day]) await sign(actor, at);
  await draw(db, event, end + 1);
  await reveal(actor, event, end + 2);
  const book = await collection(actor, end + 2);
  assert.equal(book.items.length, 1);
  const [item] = book.items;
  assert.equal(item.stamps, 2);
  assert.notEqual(item.id, event.id);
  assert.ok(!JSON.stringify(item).includes(secret));
  await save(actor, 0, [item.id], end + 3);
  assert.deepEqual((await display(actor, actor, end + 3)).items, [item]);
  assert.deepEqual(await display(visitor, actor, end + 3), { items: [{ ...item, id: event.id }] });
});
