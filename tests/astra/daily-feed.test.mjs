import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { errorDetail } from '../../apps/web/components/account/api.ts';
import {
  feedPath,
  readFeed,
  readPost,
  readReplies,
  mergeReplies,
  createLikeWriter,
  removeDaily
} from '../../apps/web/app/preview/daily/daily-feed-client.ts';

const original = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = original;
});
const ok = (data) => Response.json({ ok: true, data });
const failure = (status, code) =>
  Response.json({ ok: false, error: { code, message: '请求失败' } }, { status });
const signal = () => new AbortController().signal;
const invalid = (e) => errorDetail(e).code === 'SERVICE_UNAVAILABLE';
const uuid = () => crypto.randomUUID();
const post = {
  id: uuid(),
  version: 2,
  author: '同名成员',
  body: '日常'.repeat(2169),
  createdAt: new Date().toISOString(),
  photos: Array.from({ length: 10 }, (_, i) => ({ id: uuid(), url: '/images/' + i, name: '图' + i })),
  mine: false,
  liked: false,
  likes: 2,
  replyCount: 240,
  truncated: false
};
const replies = Array.from({ length: 240 }, (_, i) => ({
  ...post,
  id: uuid(),
  photos: [],
  depth: i ? 1 : 0,
  body: '回复 ' + (i + 1),
  replyCount: i ? 0 : 239,
  ...(i ? { replyTo: '另一位成员' } : {})
}));
const thread = (earlier = 0, items = replies.slice(earlier, earlier + 24)) => ({
  items,
  earlier,
  later: replies.length - earlier - items.length,
  total: replies.length,
  missing: false
});

test('120 posts arrive in 24 distinct pages, with escaped search values and optional profile filtering', async () => {
  const posts = Array.from({ length: 120 }, (_, i) => ({
    ...post,
    body: post.body.slice(0, 360),
    truncated: true,
    id: uuid(),
    likes: i
  }));
  const all = [];
  const calls = [];
  globalThis.fetch = async (path, init) => {
    calls.push([path, init.method, init.cache, init.credentials]);
    const page = Number(new URL(path, 'https://example.invalid').searchParams.get('page'));
    return ok({ items: posts.slice((page - 1) * 5, page * 5), page, total: posts.length, totalPages: 24 });
  };
  for (let i = 1; i <= 24; i++) all.push(...(await readFeed(feedPath(i, ''), signal())).items);
  assert.deepEqual(all, posts);
  assert.deepEqual(calls[0], ['/api/astra/daily?page=1', 'GET', 'no-store', 'same-origin']);
  const author = uuid();
  const params = new URLSearchParams(feedPath(3, '  %_ + &?= 🎂  ', author).split('?')[1]);
  assert.deepEqual(Object.fromEntries(params), { page: '3', q: '%_ + &?= 🎂', authorId: author });
  globalThis.fetch = async () => ok({ items: [], page: 1, total: 0, totalPages: 0 });
  assert.equal((await readFeed(feedPath(10, ''), signal())).page, 1);
  globalThis.fetch = async () => ok({ items: posts, page: 1, total: 120, totalPages: 24 });
  await assert.rejects(readFeed(feedPath(1, ''), signal()), invalid);
});

test('detail loads the entire long post, never a different post or a stale response', async () => {
  const path = 'daily/detail?id=' + post.id;
  globalThis.fetch = async () => ok(post);
  const full = await readPost(path, signal());
  assert.equal(full.body.length, 4338);
  assert.equal(full.photos.length, 10);
  await assert.rejects(readPost('daily/detail?id=' + uuid(), signal()), invalid);
  const controller = new AbortController();
  globalThis.fetch = async () => {
    controller.abort();
    return ok(post);
  };
  await assert.rejects(readPost(path, controller.signal), { name: 'AbortError' });
  globalThis.fetch = async () => failure(404, 'NOT_FOUND');
  await assert.rejects(readPost(path, signal()), (e) => errorDetail(e).code === 'NOT_FOUND');
});

function replySource() {
  const calls = [];
  globalThis.fetch = async (path) => {
    calls.push(path);
    const query = new URL(path, 'https://example.invalid').searchParams;
    const direction = ['locate', 'before', 'after'].find((key) => query.has(key));
    if (!direction) return ok(thread());
    const index = replies.findIndex((item) => item.id === query.get(direction));
    if (index === -1)
      return direction === 'locate' ? ok({ ...thread(), missing: true }) : failure(404, 'NOT_FOUND');
    if (direction === 'locate') return ok(thread(Math.floor(index / 24) * 24));
    if (direction === 'after') return ok(thread(index + 1));
    const start = Math.max(0, index - 24);
    return ok(thread(start, replies.slice(start, index)));
  };
  return calls;
}

test('a notification locates reply 236 using exactly one batch, and earlier pages prepend without gaps', async () => {
  const calls = replySource();
  const cursor = replies[235].id;
  let rows = await readReplies(post.id, { direction: 'locate', cursor }, signal());
  assert.deepEqual(calls, ['/api/astra/daily/replies?id=' + post.id + '&locate=' + cursor]);
  assert.deepEqual(rows, thread(216));
  assert.equal(rows.items[19].body, '回复 236');
  for (let page = 0; page < 9; page++) {
    const next = await readReplies(post.id, { direction: 'before', cursor: rows.items[0].id }, signal());
    rows = mergeReplies(rows, next, 'before');
  }
  assert.equal(calls.length, 10);
  assert.deepEqual(rows.items, replies);
  assert.equal(rows.earlier + rows.later, 0);
});

test('forward paging preserves stable order and a like reread replaces only the affected batch', async () => {
  const calls = replySource();
  let rows = await readReplies(post.id, { direction: 'locate' }, signal());
  for (let page = 0; page < 9; page++) {
    const next = await readReplies(post.id, { direction: 'after', cursor: rows.items.at(-1).id }, signal());
    rows = mergeReplies(rows, next, 'after');
  }
  assert.equal(calls.length, 10);
  assert.deepEqual(rows.items, replies);
  const refreshed = thread(96);
  refreshed.items[3] = { ...refreshed.items[3], liked: true, likes: 3 };
  const updated = mergeReplies(rows, refreshed, 'locate');
  assert.equal(updated.items[99].likes, 3);
  assert.equal(rows.items[99].likes, 2);
  assert.deepEqual(
    updated.items.map((r) => r.id),
    replies.map((r) => r.id)
  );
  const moved = thread(22);
  assert.deepEqual(mergeReplies(thread(), moved, 'after'), moved);
});

test('missing, deleted and invalid reply anchors stay distinct from malformed or superseded batches', async () => {
  const calls = replySource();
  for (const cursor of [uuid(), 'x&after=' + uuid()]) {
    const first = await readReplies(post.id, { direction: 'locate', cursor }, signal());
    assert.equal(first.missing, true);
    assert.deepEqual(first.items, thread().items);
  }
  assert.equal(calls[1], '/api/astra/daily/replies?id=' + post.id);
  await assert.rejects(
    readReplies(post.id, { direction: 'before', cursor: uuid() }, signal()),
    (e) => errorDetail(e).code === 'NOT_FOUND'
  );
  const duplicate = thread();
  duplicate.items[1] = duplicate.items[0];
  for (const body of [
    duplicate,
    { ...thread(), total: 123 },
    thread(0, replies.slice(0, 25)),
    { ...thread(), items: null }
  ]) {
    globalThis.fetch = async () => ok(body);
    await assert.rejects(readReplies(post.id, { direction: 'locate' }, signal()), invalid);
  }
  const stale = new AbortController();
  globalThis.fetch = async () => {
    stale.abort();
    return ok(thread());
  };
  await assert.rejects(readReplies(post.id, { direction: 'locate' }, stale.signal), { name: 'AbortError' });
});

test('likes distinguish replies and posts, retry ambiguous attempts, and refuse inconsistent results', async () => {
  const calls = [];
  globalThis.fetch = async (path, init) => {
    const body = JSON.parse(init.body);
    calls.push([path, body]);
    if (calls.length === 1) throw new TypeError('offline');
    return ok({ liked: body.liked, likes: body.liked ? 1 : 0 });
  };
  const like = createLikeWriter();
  const target = { postId: post.id, liked: true };
  await assert.rejects(like(target), (e) => errorDetail(e).code === 'NETWORK_ERROR');
  await like(target);
  await like({ ...target, liked: false });
  await like(target);
  await like({ ...target, replyId: replies[235].id });
  assert.deepEqual(calls[0], calls[1]);
  assert.equal(calls[0][0], '/api/astra/daily/like');
  assert.deepEqual(Object.keys(calls[1][1]).sort(), ['liked', 'postId', 'requestId']);
  assert.equal(calls[4][1].replyId, replies[235].id);
  assert.equal(new Set(calls.map(([, body]) => body.requestId)).size, 4);
  globalThis.fetch = async () => ok({ liked: false, likes: 1 });
  await assert.rejects(like(target), invalid);
});

test('deletion carries the original version and moderation reason, retaining the retry key on failure', async () => {
  const calls = [];
  globalThis.fetch = async (path, init) => {
    const body = JSON.parse(init.body);
    calls.push([path, body]);
    if (calls.length === 1) return failure(409, 'CONFLICT');
    return ok({ id: body.replyId ?? body.postId });
  };
  const target = { postId: post.id, version: 2, requestId: uuid() };
  await assert.rejects(removeDaily(target), (e) => errorDetail(e).code === 'CONFLICT');
  await removeDaily(target);
  assert.deepEqual(calls[0], calls[1]);
  assert.deepEqual(calls[0], ['/api/astra/daily/remove', { ...target, intent: 'delete' }]);
  const moderator = { ...target, replyId: replies[5].id, reason: '重复内容', requestId: uuid() };
  await removeDaily(moderator);
  assert.deepEqual(calls[2][1], { ...moderator, intent: 'moderate' });
  globalThis.fetch = async () => ok({ id: post.id });
  await assert.rejects(removeDaily(moderator), invalid);
});
