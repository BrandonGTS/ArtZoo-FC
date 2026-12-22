import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { upload } from '../../apps/web/server/astra/media/http.ts';
import { appOrigin, dataOf, member, request } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import { imageSample } from '../fixtures/astra-images.mjs';

const ids = (items) => items.map((row) => row.id);
const get = async (path, query, cookie, status = 200) =>
  dataOf(await request(path, { query, cookie }), status);
const write = async (path, body, cookie) => dataOf(await request('daily/' + path, { body, cookie }));

async function storeImages(t, cookie) {
  const base = fileURLToPath(new URL('../../.local/astra', import.meta.url));
  await mkdir(base, { recursive: true, mode: 0o700 });
  const workspace = await mkdtemp(join(base, 'daily-load-'));
  process.env.ASTRA_MEDIA_ROOT = workspace;
  process.env.ASTRA_MEDIA_TOTAL_BYTES = '10000000000';
  process.env.ASTRA_MEDIA_DAY_BYTES = '2000000000';
  t.after(async () => {
    delete process.env.ASTRA_MEDIA_ROOT;
    delete process.env.ASTRA_MEDIA_TOTAL_BYTES;
    delete process.env.ASTRA_MEDIA_DAY_BYTES;
    assert.equal(dirname(workspace), base);
    await rm(workspace, { force: true, recursive: true });
  });
  const images = [];
  for (let i = 0; i < 10; i++) {
    const response = await upload(
      new Request(appOrigin + '/api/astra/media?kind=daily&ext=png', {
        method: 'POST',
        headers: {
          origin: appOrigin,
          cookie,
          'content-type': 'application/octet-stream',
          'x-artzoo-request': '1',
          'x-astra-request-id': randomUUID()
        },
        body: await imageSample('png', 64 + i, 80)
      })
    );
    images.push(await dataOf(response));
  }
  return images;
}

async function seedPosts(t, db, author, other) {
  const createdAt = new Date(Date.now() - 60000);
  const data = Array.from({ length: 119 }, (_, i) => {
    const body = '翻页日常第' + (i + 1) + '条';
    return { id: randomUUID(), authorId: other.account.id, body, searchText: body, createdAt };
  });
  await db.dailyPost.createMany({ data });
  const photos = await storeImages(t, author.cookie);
  const opening = '从海边出发',
    ending = '日落前最后一张照片';
  const body = opening + '风'.repeat(4338 - opening.length - ending.length) + ending;
  assert.equal(Array.from(body).length, 4338);
  const { postId } = await write('publish', { body, images: photos.map((p) => p.preview) }, author.cookie);
  const expected = [postId, ...ids(data).reverse()];
  return { postId, expected, body, photos, ending };
}

async function checkPosts({ postId, expected, body, photos, ending }) {
  const seen = [];
  for (let page = 1; page <= 24; page++) {
    const feed = await get('daily', { page });
    assert.equal(feed.total, 120);
    assert.equal(feed.totalPages, 24);
    assert.equal(feed.page, page);
    assert.equal(feed.items.length, 5);
    assert.deepEqual(ids(feed.items), expected.slice(seen.length, seen.length + 5));
    seen.push(...ids(feed.items));
    if (page === 1) {
      const first = feed.items[0];
      assert.equal(first.id, postId);
      assert.ok(first.truncated && first.body.length < body.length);
      assert.equal(first.replyCount, 240);
      assert.deepEqual(
        first.photos.map((p) => p.url),
        photos.map((p) => p.thumbnail)
      );
      assert.deepEqual(ids(first.photos), ids(photos));
      assert.ok(!Object.hasOwn(first, 'replies') && !Object.hasOwn(first, 'likedBy'));
    }
  }
  assert.equal(new Set(seen).size, 120);
  assert.equal((await get('daily', { page: 25 })).page, 24);
  const found = await get('daily', { q: ending });
  assert.deepEqual(ids(found.items), [postId]);
  assert.ok(found.items[0].truncated && found.items[0].body.includes(ending));
  const detail = await get('daily/detail', { id: postId });
  assert.equal(detail.body, body);
  assert.equal(detail.replyCount, 240);
  assert.deepEqual(
    detail.photos.map((p) => p.url),
    photos.map((p) => p.preview)
  );
  assert.ok(!Object.hasOwn(detail, 'replies'));
}

async function seedReplies(db, postId, author, other) {
  const createdAt = new Date(Date.now() - 1000);
  const entries = [];
  function make(number, parent) {
    const row = {
      id: randomUUID(),
      postId,
      authorId: other.account.id,
      body: '第' + number + '条回复',
      createdAt,
      parentId: parent?.id ?? null,
      depth: parent ? parent.depth + 1 : 0
    };
    entries.push(row);
    return row;
  }
  // 第 24 条跨批次带子回复。另建一条 199 层长链，并在最末级分叉。
  for (let n = 1; n <= 235; n++) {
    const chained = (n >= 2 && n <= 4) || (n >= 25 && n <= 28) || (n >= 32 && n <= 230) || n >= 234;
    make(n, n === 231 ? entries[228] : chained ? entries.at(-1) : null);
  }
  await db.dailyReply.createMany({ data: entries });
  // 第 236 条从真实接口发布，由通知携带实际回复编号。
  const parent = entries.at(-1);
  const body = '第236条回复';
  const target = await write('publish', { postId, body, parentId: parent.id }, other.cookie);
  assert.equal(target.postId, postId);
  entries.push({ id: target.id, postId, body, parentId: parent.id, depth: parent.depth + 1 });
  for (let n = 237; n <= 240; n++) make(n, n === 240 ? null : entries.at(-1));
  await db.dailyReply.createMany({ data: entries.slice(236) });
  const inbox = await get('inbox', { category: '互动', type: '评论' }, author.cookie);
  assert.equal(inbox.total, 1);
  const note = await get('inbox/notice', { id: inbox.rows[0].id }, author.cookie);
  assert.equal(note.target, 'comment');
  assert.equal(note.subjectId, postId);
  assert.equal(note.replyId, entries[235].id);
  return { entries, note };
}

async function checkBatches(loadReplies, entries) {
  let cursor = {},
    seen = [];
  while (seen.length < entries.length) {
    const batch = await loadReplies(cursor);
    assert.equal(batch.total, entries.length);
    assert.equal(batch.earlier, seen.length);
    assert.equal(batch.missing, false);
    const expected = entries.slice(seen.length, seen.length + 24);
    assert.deepEqual(ids(batch.items), ids(expected));
    for (const [index, row] of batch.items.entries()) {
      const source = expected[index];
      assert.equal(row.depth, source.depth);
      assert.equal(row.parentId ?? null, source.parentId);
      assert.equal(row.replyCount, entries.filter((item) => item.parentId === row.id).length);
      assert.equal(row.body, source.body);
    }
    seen.push(...ids(batch.items));
    assert.equal(batch.later, entries.length - seen.length);
    cursor = { after: seen.at(-1) };
  }
  assert.equal(new Set(seen).size, entries.length);
  assert.deepEqual((await loadReplies(cursor)).items, []);
  let prior = [seen.at(-1)];
  while (prior.length < entries.length) {
    const before = await loadReplies({ before: prior[0] });
    assert.equal(before.later, prior.length);
    assert.equal(before.items.length, Math.min(24, entries.length - prior.length));
    prior = [...ids(before.items), ...prior];
    assert.equal(before.earlier, entries.length - prior.length);
  }
  assert.deepEqual(prior, seen);
  assert.deepEqual((await loadReplies({ before: prior[0] })).items, []);
}

test('120 帖和 240 条回复双向翻页无重漏，通知定位第 236 条，删除前方及目标楼层后重新定位', async (t) => {
  const isolated = await createAstraDatabase();
  t.after(() => isolated.close());
  const db = isolated.db;
  const author = await member(db),
    other = await member(db, { membership: 'FRIEND' });
  const posts = await seedPosts(t, db, author, other);
  const { postId } = posts;
  const { entries, note } = await seedReplies(db, postId, author, other);
  await checkPosts(posts);
  assert.equal(entries.length, 240);
  const loadReplies = (query, status) => get('daily/replies', { id: postId, ...query }, undefined, status);
  await checkBatches(loadReplies, entries);
  const located = await loadReplies({ locate: note.replyId });
  assert.equal(located.missing, false);
  assert.equal(located.earlier, 216);
  assert.equal(located.later, 0);
  assert.deepEqual(ids(located.items), ids(entries.slice(216)));
  assert.equal(located.items[19].id, note.replyId);
  assert.equal(located.items[19].depth, 3);
  assert.equal(located.items[19].replyCount, 1);
  assert.equal(located.items[19].replyTo, other.account.name);
  assert.equal(located.items.find((item) => item.id === entries[229].id).depth, 199);
  const prior = await loadReplies({ before: note.replyId });
  assert.deepEqual(ids(prior.items), ids(entries.slice(211, 235)));
  assert.deepEqual(ids((await loadReplies({ after: note.replyId })).items), ids(entries.slice(236)));
  await loadReplies({ before: note.replyId, after: note.replyId }, 400);

  const foreign = await db.dailyReply.create({
    data: {
      postId: posts.expected[1],
      authorId: other.account.id,
      body: '来自另一条日常'
    }
  });
  async function missing(id, remaining) {
    const unavailable = await loadReplies({ locate: id });
    assert.equal(unavailable.missing, true);
    assert.equal(unavailable.earlier, 0);
    assert.deepEqual(ids(unavailable.items), ids(remaining.slice(0, 24)));
    await loadReplies({ before: id }, 404);
    await loadReplies({ after: id }, 404);
  }
  await missing(foreign.id, entries);
  await missing('invalid', entries);

  const remove = (replyId) =>
    write('remove', { postId, replyId, version: 1, intent: 'delete' }, other.cookie);
  await remove(entries[0].id);
  const shifted = await loadReplies({ locate: note.replyId });
  assert.equal(shifted.total, 236);
  assert.equal(shifted.missing, false);
  assert.equal(shifted.earlier + ids(shifted.items).indexOf(note.replyId), 231);
  await remove(entries[234].id);
  const remaining = [...entries.slice(4, 234), entries[239]];
  await missing(note.replyId, remaining);
  const stale = await get('inbox/notice', { id: note.id }, author.cookie);
  assert.ok(!stale.target && !stale.replyId && !stale.subjectId && !stale.summary);
  assert.equal((await get('daily/detail', { id: postId })).replyCount, remaining.length);
  await checkBatches(loadReplies, remaining);

  // 深层父回复一次删除整条分支，独立相邻楼层仍然可见。
  await remove(entries[30].id);
  const survivors = remaining.filter((item) => !entries.slice(30, 231).includes(item));
  await checkBatches(loadReplies, survivors);
  assert.equal((await get('daily/detail', { id: postId })).replyCount, survivors.length);
});
