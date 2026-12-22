import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import { dataOf, makeAccount, member, request } from '../_shared/astra-api.mjs';
import { mentionOptions } from '../../apps/web/app/preview/daily/daily-session.ts';

test('候选按页检索并限定当前账号，跨页同名者与同名本人也要标注服务器', async (t) => {
  const { db, close } = await createAstraDatabase();
  t.after(close);
  const user = await member(db, { name: '同名船员' });
  const target = await makeAccount(db, { name: '同名船员', location: ['莫古力', '潮风亭'] });
  for (let i = 0; i < 12; i++) await makeAccount(db, { name: '同名船员队友' + i });
  await makeAccount(db, { name: '停用船员', disabledAt: new Date() });
  const read = async (query = {}, status = 200, cookie = user.cookie) =>
    dataOf(
      await request('members/candidates', {
        cookie,
        query: { picker: '1', page: '1', expectedViewer: user.account.id, ...query }
      }),
      status
    );
  await read({}, 401, null);
  await read({ expectedViewer: target.account.id }, 409);
  await read({ page: 0 }, 400);
  const page = await read();
  assert.equal(page.totalPages, 2);
  assert.equal(page.items.length, 12);
  const tail = await read({ page: 20 });
  assert.equal(tail.items.length, 1);
  assert.equal(tail.page, 2);
  const pool = page.items.concat(tail.items);
  assert.equal(new Set(pool.map((i) => i.id)).size, 13);
  assert.ok(!pool.some((p) => p.id === user.account.id || p.name === '停用船员'));
  await read({ picker: 'author' }, 401, null);
  await read({ picker: 'author', expectedViewer: target.account.id }, 409);
  const authors = await read({ picker: 'author', q: '同名船员' });
  const authorTail = await read({ picker: 'author', q: '同名船员', page: 2 });
  const all = authors.items.concat(authorTail.items);
  assert.equal(all.length, 14);
  assert.ok(all.some((p) => p.id === user.account.id && p.duplicate));
  assert.ok(all.some((p) => p.id === target.account.id && p.duplicate));
  assert.equal((await read({ picker: 'author', q: '停用船员' })).items.length, 0);
  const { items } = await read({ q: '同名 莫古力·潮风亭' });
  assert.equal(items.length, 1);
  assert.deepEqual(Object.keys(items[0]).sort(), ['avatar', 'duplicate', 'id', 'location', 'name']);
  assert.equal(items[0].id, target.account.id);
  assert.equal(mentionOptions([{ ...items[0], active: true }])[0].label, '同名船员（潮风亭）');
  assert.equal((await read({ q: '陆行鸟' })).items.length, 12);
  assert.equal((await read({ q: '%' })).items.length, 0);
});
