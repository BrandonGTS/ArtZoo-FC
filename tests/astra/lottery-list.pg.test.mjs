import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { beijingMonthKey } from '@artzoo/domain';
import { member } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import {
  base,
  minute,
  day,
  lotteryDraft,
  monthlyDraft,
  createLottery,
  getAt,
  cancel,
  moderate
} from '../fixtures/astra-lotteries.mjs';

let isolated, db, owner, creator, second, visitor, closed, hidden;
const now = base + 10;
const entries = [];
const onlyPrivate = '中奖后单独说明';
const monthly = beijingMonthKey(base);
before(async () => {
  isolated = await createAstraDatabase();
  db = isolated.db;
  creator = await member(db);
  second = await member(db);
  owner = await member(db, { role: 'SUPER_ADMIN' });
  visitor = await member(db, { membership: 'FRIEND' });
  for (let i = 0; i < 52; i++) {
    const author = i % 2 ? creator : second;
    const label = ['Astra%彩券', 'ASTRA_彩券', 'Astra彩券', '特别投入'][i] ?? '常规抽奖';
    const patch = { title: label + ' 第' + (i + 1) + '场', claim: onlyPrivate };
    const draft =
      i >= 50
        ? monthlyDraft(monthly, 1, base + (i === 50 ? 4 : 3) * day, patch)
        : lotteryDraft(base + (i + 1) * minute, patch);
    entries.push(await createLottery(author, draft));
  }
  closed = await createLottery(creator, lotteryDraft(base + day, { title: '已取消的 Astra' }));
  hidden = await createLottery(second, lotteryDraft(base + day, { title: '不公开的 Astra' }));
  await cancel(creator, closed, base + 1);
  await moderate(owner, hidden, base + 1);
});
after(async () => isolated?.close());

const page = (category, query = {}, actor = null, status = 200, at = now) =>
  getAt(actor, 'lotteries/page', { category, page: 1, ...query }, at, status);
const mine = (ids, actor = visitor, status = 200) =>
  getAt(actor, 'lotteries/mine', { ids: ids.join(',') }, now, status);
const ids = (items) => items.map((x) => x.id);
function checkPublic(rows) {
  for (const row of rows) {
    assert.equal(row.creator.id, '');
    assert.equal(row.result, null);
    assert.equal(row.prizes.length, 1);
    assert.ok(!JSON.stringify(row).includes(onlyPrivate));
    for (const key of [
      'entryVersion',
      'claim',
      'isCreator',
      'mine',
      'canModerate',
      'participants',
      'creatorId',
      'signature'
    ])
      assert.ok(!Object.hasOwn(row, key));
  }
}

test('真实发布 52 场：首页先列月签再按开奖时间排序，首批五十场与第二批不重叠，不夹入已取消和被治理的内容', async () => {
  const first = await page('home');
  const last = await page('home', { page: 2 });
  assert.equal(first.total, 52);
  assert.equal(first.now, now);
  assert.equal(first.pageSize, 50);
  assert.equal(first.totalPages, 2);
  assert.equal(first.items.length, 50);
  assert.equal(last.items.length, 2);
  const rows = [...first.items, ...last.items];
  checkPublic(rows);
  assert.deepEqual(ids(rows), ids([entries[51], entries[50], ...entries.slice(0, 50)]));
  const states = await mine(ids(first.items));
  assert.equal(states.pending, 0);
  assert.equal(states.items.length, 50);
  assert.deepEqual(ids(states.items).sort(), ids(first.items).sort());
  assert.ok(states.items.every((item) => item.mine.state === 'NONE' && item.entryVersion === 0));
  await mine(ids(rows.slice(0, 51)), visitor, 400);
  const mixed = await mine([first.items[0].id, randomUUID(), hidden.id]);
  assert.deepEqual(ids(mixed.items), [first.items[0].id]);
});

test('每页五场连续翻完十一页无重复遗漏，target 能定位末页，公开搜索忽略大小写并按字面匹配百分号和下划线', async () => {
  const found = [];
  for (let p = 1; p <= 11; p++) {
    const result = await page('ongoing', { page: p });
    assert.equal(result.pageSize, 5);
    assert.equal(result.page, p);
    assert.equal(result.total, 52);
    assert.equal(result.totalPages, 11);
    assert.equal(result.items.length, p === 11 ? 2 : 5);
    checkPublic(result.items);
    found.push(...result.items);
  }
  assert.deepEqual(ids(found).sort(), ids(entries).sort());
  const located = await page('ongoing', { target: found.at(-1).id });
  assert.equal(located.page, 11);
  assert.deepEqual(ids(located.items), ids(found.slice(-2)));
  const mixed = await page('ongoing', { q: 'aStRa' });
  assert.equal(mixed.total, 3);
  assert.deepEqual(ids(mixed.items).sort(), ids(entries.slice(0, 3)).sort());
  for (const [q, index] of [
    ['%', 0],
    ['_', 1],
    ['特别投入', 3],
    ['第52场', 51]
  ]) {
    const result = await page('ongoing', { q });
    assert.deepEqual(ids(result.items), [entries[index].id]);
  }
  const none = await page('ongoing', { q: onlyPrivate });
  assert.deepEqual(none.items, []);
  assert.equal(none.total, 0);
});

test('到期未开奖仍在进行中。取消进入历史，治理移除。待揭晓需登录，伪造 pinned 不能显示尚未开奖或已取消的场次', async () => {
  const late = await page('ongoing', { target: entries[0].id }, null, 200, base + 2 * day);
  assert.equal(late.total, 52);
  assert.equal(late.items.find((x) => x.id === entries[0].id).state, 'OPEN');
  const completed = await page('completed', { q: 'astra' });
  assert.deepEqual(ids(completed.items), [closed.id]);
  assert.equal(completed.items[0].state, 'CANCELLED');
  await page('pending', {}, null, 401);
  const pending = await page(
    'pending',
    { pinned: [entries[0].id, closed.id, hidden.id].join(','), expectedViewer: visitor.account.id },
    visitor
  );
  assert.deepEqual(pending.items, []);
  assert.equal(pending.total, 0);
  await page('pending', { expectedViewer: creator.account.id }, visitor, 409);
  await page('other', {}, null, 400);
  for (const query of [{ page: 0 }, { page: '1.5' }, { q: '字'.repeat(81) }, { target: 'bad' }])
    await page('ongoing', query, null, 400);
  await mine(['bad'], visitor, 400);
});
