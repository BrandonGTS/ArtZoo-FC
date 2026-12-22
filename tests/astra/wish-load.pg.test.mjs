import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { dataOf, member, request } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';

const ids = (items) => items.map((item) => item.id);
const list = async (query = {}, cookie) => dataOf(await request('wishes', { query, cookie }));
const refresh = async (items, cookie) =>
  dataOf(await request('wishes/cards', { query: { ids: ids(items).join(',') }, cookie }));

async function walk(expected, { cookie, authorId, limit } = {}) {
  const size = limit ?? 20;
  const seen = new Set();
  let cursor;
  do {
    const query = { ...(limit && { limit }), ...(cursor && { cursor }), ...(authorId && { authorId }) };
    const page = await list(query, cookie);
    assert.equal(page.total, expected.length);
    const slice = expected.slice(seen.size, seen.size + size);
    assert.deepEqual(ids(page.items), ids(slice));
    for (const [i, row] of page.items.entries()) {
      assert.ok(!seen.has(row.id));
      seen.add(row.id);
      assert.equal(row.title, slice[i].title);
      assert.ok(['s', 'm', 'l'].includes(row.size));
      assert.equal(typeof row.surface, 'string');
      assert.ok(!Object.hasOwn(row, 'body') && !Object.hasOwn(row, 'replies'));
      if (!cookie) assert.ok(!Object.hasOwn(row, 'authorId'));
      if (authorId) assert.equal(row.authorId, authorId);
    }
    assert.equal(page.next, seen.size < expected.length ? slice.at(-1).id : null);
    cursor = page.next;
  } while (cursor);
  assert.deepEqual([...seen], ids(expected));
}

test('同刻创建的心愿从 200 张增加至 1000 张，逐批不重漏，删除上一批末张仍可继续翻看', async (t) => {
  const isolated = await createAstraDatabase();
  t.after(() => isolated.close());
  const { db } = isolated;
  const one = await member(db),
    two = await member(db);
  const createdAt = new Date(Date.now() - 1000);
  const samples = Array.from({ length: 1000 }, (_, i) => ({
    id: randomUUID(),
    authorId: (i % 3 === 0 ? one : two).account.id,
    title: '心愿编号' + (i + 1),
    category: '探索冒险',
    time: '周日晚上',
    body: '仅在详情返回的说明 ' + (i + 1),
    createdAt
  }));
  const ordered = () =>
    db.wish.findMany({
      where: { deletedAt: null },
      orderBy: { seq: 'desc' },
      select: { id: true, authorId: true, title: true }
    });
  await db.wish.createMany({ data: samples.slice(0, 200) });
  const initial = await ordered();
  assert.equal(initial.length, 200);
  await walk(initial);
  const first = await list();
  assert.equal(first.items.length, 20);
  const remembered = first.next;
  await db.wish.createMany({ data: samples.slice(200) });
  const all = await ordered();
  assert.equal(all.length, 1000);
  const resumed = await list({ cursor: remembered });
  assert.deepEqual(ids(resumed.items), ids(initial.slice(20, 40)));
  assert.equal(resumed.total, 1000);
  await walk(all);
  await walk(
    all.filter((row) => row.authorId === one.account.id),
    {
      authorId: one.account.id,
      cookie: two.cookie,
      limit: 40
    }
  );
  const selected = all.slice(0, 40);
  const prior = await refresh(selected, one.cookie);
  assert.deepEqual(ids(prior.items).sort(), ids(selected).sort());
  const anchor = all[19];
  const manager = anchor.authorId === one.account.id ? one : two;
  const before = await list();
  assert.equal(before.next, anchor.id);
  assert.deepEqual(
    await dataOf(
      await request('wishes/remove', {
        cookie: manager.cookie,
        body: { id: anchor.id, version: 1, intent: 'delete' }
      })
    ),
    { id: anchor.id }
  );
  const after = await list({ cursor: before.next });
  assert.equal(after.total, 999);
  assert.deepEqual(ids(after.items), ids(all.slice(20, 40)));
  assert.equal(after.next, all[39].id);
  const current = await refresh(selected);
  assert.deepEqual(ids(current.items).sort(), ids(selected.filter((row) => row.id !== anchor.id)).sort());
  assert.ok(current.items.every((row) => !Object.hasOwn(row, 'authorId') && !Object.hasOwn(row, 'body')));
  await dataOf(await request('wishes/detail', { query: { id: anchor.id } }), 404);
  const last = await list({ cursor: all.at(-1).id });
  assert.deepEqual(last, { items: [], next: null, total: 999 });
});
