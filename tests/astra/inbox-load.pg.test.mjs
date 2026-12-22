import assert from 'node:assert/strict';
import { test } from 'node:test';
import { transaction } from '@artzoo/db/astra';
import { notify, notifyAll } from '../../apps/web/server/astra/messages/deliver.ts';
import { dataOf, member, request } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';

test('1254 条未读逐页无重漏，批量已读撞上新投递和同时撤销', async (t) => {
  const isolated = await createAstraDatabase();
  t.after(() => isolated.close());
  const { account, cookie } = await member(isolated.db);
  const inbox = async (query = {}) => dataOf(await request('inbox', { cookie, query }));
  const write = async (path, body) => dataOf(await request('inbox/' + path, { cookie, body }));
  const entry = (i) => ({
    recipientId: account.id,
    eventKey: 'load:' + i,
    type: i % 2 ? '系统' : '评论',
    source: 'system'
  });
  await transaction((tx) =>
    notifyAll(
      tx,
      Array.from({ length: 1254 }, (_, i) => entry(i))
    )
  );
  const start = await inbox();
  assert.equal(start.unread, 1254);
  assert.equal(start.totalPages, 180);
  const ordered = [];
  for (let page = 1; page <= start.totalPages; page++) {
    const result = page === 1 ? start : await inbox({ page });
    assert.equal(result.page, page);
    assert.deepEqual(result.bell, start.bell);
    ordered.push(...result.rows.map((row) => row.id));
  }
  const stored = await isolated.db.notification.findMany({ orderBy: { seq: 'desc' }, select: { id: true } });
  assert.deepEqual(
    ordered,
    stored.map((row) => row.id)
  );
  await write('mark', { id: ordered[0], status: 'read' });
  assert.equal((await inbox()).unread, 1253);

  const [comments] = await Promise.all([
    write('read-all', { category: '互动', type: '评论', watermark: start.watermark }),
    transaction((tx) => notify(tx, entry(1254)))
  ]);
  assert.equal(comments.changed, 627);
  const during = await inbox({ category: '互动', type: '评论', only: 1 });
  assert.equal(during.scopeUnread, 1);
  assert.equal(during.unread, 627);
  const received = during.rows[0].id;
  const [everything, undone] = await Promise.all([
    write('read-all', { category: '全部', watermark: start.watermark }),
    write('undo', { id: comments.id })
  ]);
  assert.equal(undone.changed, 627);
  assert.ok([626, 1253].includes(everything.changed));
  const after = await inbox({ only: 1 });
  assert.equal(after.unread, 1254 - everything.changed);
  assert.equal(after.rows[0].id, received);
  assert.equal((await write('undo', { id: everything.id })).changed, everything.changed);
  assert.equal((await inbox()).unread, 1254);
  const all = await write('read-all', { category: '全部', watermark: during.watermark });
  assert.equal(all.changed, 1254);
  assert.equal((await inbox()).unread, 0);
  assert.equal((await write('undo', { id: all.id })).changed, 1254);
  assert.equal((await inbox()).unread, 1254);
});
