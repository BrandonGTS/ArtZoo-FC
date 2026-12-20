import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { errorDetail } from '../../apps/web/components/account/api.ts';
import { sessionInvalid } from '../../apps/web/app/preview/client.ts';
import { openDetail, closeDetail } from '../../apps/web/app/preview/list-navigation.ts';
import {
  activitySource,
  showWishActivity,
  validRelated
} from '../../apps/web/app/preview/wishes/wish-activity.ts';
import { mergeReplies } from '../../apps/web/app/preview/daily/daily-feed-client.ts';
import {
  readWish,
  readInterested,
  readDiscussion,
  interestWriter,
  replyToWish,
  mayRemove,
  removeFromWish
} from '../../apps/web/app/preview/wishes/wish-discussion-client.ts';

const original = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = original;
});
const ok = (data) => Response.json({ ok: true, data });
const fail = (status, code) =>
  Response.json({ ok: false, error: { code, message: '请求未完成。' } }, { status });
const signal = () => new AbortController().signal;
const invalid = (e) => errorDetail(e).code === 'SERVICE_UNAVAILABLE';
const uuid = () => crypto.randomUUID();
const id = uuid();
const wish = {
  id,
  version: 3,
  author: '同名成员',
  title: '一起看星星',
  category: '日常',
  body: '周末一起看星星。',
  time: '周六',
  surface: 'vellum',
  size: 's',
  interested: true,
  count: 12,
  mine: false
};
const replies = Array.from({ length: 240 }, (_, i) => ({
  id: uuid(),
  version: 1,
  text: '回复 ' + (i + 1),
  author: '同名成员',
  mine: false,
  images: [],
  createdAt: new Date().toISOString()
}));
const batch = (earlier) => ({
  items: replies.slice(earlier, earlier + 24),
  earlier,
  later: 216 - earlier,
  total: 240,
  missing: false
});

test('detail accepts only the selected wish, keeps its authoritative count and ignores late responses', async () => {
  const path = 'wishes/detail?id=' + id;
  globalThis.fetch = async () => ok(wish);
  assert.deepEqual(await readWish(path, signal()), wish);
  await assert.rejects(readWish('wishes/detail?id=' + uuid(), signal()), invalid);
  const stale = new AbortController();
  globalThis.fetch = async () => {
    stale.abort();
    return ok(wish);
  };
  await assert.rejects(readWish(path, stale.signal), { name: 'AbortError' });
  globalThis.fetch = async () => fail(404, 'NOT_FOUND');
  await assert.rejects(readWish(path, signal()), (e) => errorDetail(e).code === 'NOT_FOUND');
});

test('member pages retain same-name people and their locations across a 10-row boundary', async () => {
  const people = Array.from({ length: 12 }, (_, i) => ({
    id: uuid(),
    name: '星星',
    avatar: '/avatar',
    location: ['一区', '服' + i]
  }));
  const calls = [];
  globalThis.fetch = async (path, init) => {
    calls.push([path, init.credentials, init.cache]);
    const page = calls.length;
    return ok({ items: people.slice((page - 1) * 10, page * 10), total: 12, page, totalPages: 2 });
  };
  const query = 'wishes/interested?id=' + id + '&page=';
  const one = await readInterested(query + 1, signal());
  const two = await readInterested(query + 2, signal());
  assert.deepEqual([...one.items, ...two.items], people);
  assert.deepEqual(calls[1], ['/api/astra/' + query + 2, 'same-origin', 'no-store']);
  globalThis.fetch = async () => ok({ ...one, items: people });
  await assert.rejects(readInterested(query + 1, signal()), invalid);
  globalThis.fetch = async () => ok({ ...one, items: [{ ...people[0], location: null }] });
  await assert.rejects(readInterested(query + 1, signal()), invalid);
});

test('revoked access invalidates both protected member reads and interest writes', async (t) => {
  const target = new EventTarget();
  globalThis.window = target;
  t.after(() => {
    delete globalThis.window;
  });
  let count = 0;
  target.addEventListener(sessionInvalid, () => count++);
  globalThis.fetch = async () => fail(401, 'UNAUTHENTICATED');
  await assert.rejects(
    readInterested('wishes/interested?id=' + id + '&page=1', signal()),
    (e) => errorDetail(e).code === 'UNAUTHENTICATED'
  );
  globalThis.fetch = async () => fail(403, 'FORBIDDEN');
  await assert.rejects(interestWriter()(id, true), (e) => errorDetail(e).code === 'FORBIDDEN');
  assert.equal(count, 2);
});

test('interest retries reuse the request id, a cancellation starts a new intent, and totals include the user once', async () => {
  const calls = [];
  globalThis.fetch = async (path, init) => {
    const body = JSON.parse(init.body);
    calls.push([path, body]);
    if (calls.length === 1) throw new TypeError('offline');
    return ok({ id, interested: body.interested, count: body.interested ? 12 : 11 });
  };
  const write = interestWriter();
  await assert.rejects(write(id, true), (e) => errorDetail(e).code === 'NETWORK_ERROR');
  assert.deepEqual(await write(id, true), { id, interested: true, count: 12 });
  assert.equal((await write(id, false)).count, 11);
  assert.equal((await write(id, true)).count, 12);
  assert.deepEqual(calls[0], calls[1]);
  assert.equal(calls[1][0], '/api/astra/wishes/interest');
  assert.deepEqual(Object.keys(calls[1][1]).sort(), ['id', 'interested', 'requestId']);
  assert.equal(new Set(calls.map(([, body]) => body.requestId)).size, 3);
  globalThis.fetch = async () => ok({ id: uuid(), interested: false, count: 0 });
  await assert.rejects(write(id, false), invalid);
});

test('reply 236 is located in one read, earlier and later batches merge without gaps or duplicates', async () => {
  const calls = [];
  globalThis.fetch = async (path) => {
    calls.push(path);
    const q = new URL(path, 'https://example.invalid').searchParams;
    const cursor = ['locate', 'before', 'after'].find((k) => q.has(k));
    if (!cursor) return ok(batch(0));
    const index = replies.findIndex((r) => r.id === q.get(cursor));
    return ok(
      batch(cursor === 'locate' ? Math.floor(index / 24) * 24 : cursor === 'before' ? index - 24 : index + 1)
    );
  };
  const reply = replies[235].id;
  let result = await readDiscussion(id, { direction: 'locate', id: reply }, signal());
  assert.deepEqual(calls, ['/api/astra/wishes/replies?id=' + id + '&locate=' + reply]);
  assert.equal(result.items[19].id, reply);
  for (let i = 0; i < 9; i++) {
    const next = await readDiscussion(id, { direction: 'before', id: result.items[0].id }, signal());
    result = mergeReplies(result, next, 'before');
  }
  assert.deepEqual(result.items, replies);
  result = await readDiscussion(id, { direction: 'locate' }, signal());
  for (let i = 0; i < 9; i++) {
    const next = await readDiscussion(id, { direction: 'after', id: result.items.at(-1).id }, signal());
    result = mergeReplies(result, next, 'after');
  }
  assert.deepEqual(result.items, replies);
});

test('missing targets preserve other replies while malformed pages cannot claim successful location', async () => {
  const target = { direction: 'locate', id: uuid() };
  globalThis.fetch = async () => ok({ ...batch(0), missing: true });
  assert.equal((await readDiscussion(id, target, signal())).missing, true);
  globalThis.fetch = async () => ok(batch(0));
  await assert.rejects(readDiscussion(id, target, signal()), invalid);
  assert.equal((await readDiscussion(id, { ...target, id: 'invalid&after=' + id }, signal())).missing, true);
  const duplicate = batch(0);
  duplicate.items[1] = duplicate.items[0];
  globalThis.fetch = async () => ok(duplicate);
  await assert.rejects(readDiscussion(id, { direction: 'locate' }, signal()), invalid);
});

test('nested replies send only canonical text, photos, mentions, parent and stable request id', async () => {
  const parentId = replies[10].id;
  const draft = {
    body: '@星星 一起去',
    images: ['/api/astra/media/' + uuid() + '/preview'],
    mentions: [uuid()],
    requestId: uuid()
  };
  const calls = [];
  globalThis.fetch = async (path, init) => {
    calls.push([path, JSON.parse(init.body)]);
    if (calls.length === 1) throw new Error('network');
    return ok({ wishId: id, id: replies[11].id });
  };
  await assert.rejects(replyToWish(id, draft, parentId), (e) => errorDetail(e).code === 'NETWORK_ERROR');
  assert.equal(await replyToWish(id, { ...draft, mine: true }, parentId), replies[11].id);
  assert.deepEqual(calls[0], ['/api/astra/wishes/reply', { ...draft, id, parentId }]);
  assert.deepEqual(calls[1], calls[0]);
  globalThis.fetch = async () => ok({ wishId: uuid(), id: replies[11].id });
  await assert.rejects(replyToWish(id, draft), invalid);
});

test('own deletion is independent of membership, moderation requires super-admin and 1–1000 characters', () => {
  const guest = { signed: false, superAdmin: false };
  const friend = { signed: true, membership: 'FRIEND', superAdmin: false };
  const admin = { ...friend, admin: true };
  const owner = { ...admin, superAdmin: true };
  assert.equal(mayRemove(guest, true), false);
  assert.equal(mayRemove(friend, true), true);
  assert.equal(mayRemove(admin, false, '违规'), false);
  assert.equal(mayRemove(owner, true), true);
  assert.equal(mayRemove(owner, true, '处理本人'), false);
  for (const reason of [undefined, '   ', '🌙'.repeat(1001)])
    assert.equal(mayRemove(owner, false, reason), false);
  assert.equal(mayRemove(owner, false, '🌙'.repeat(1000)), true);
});

test('confirmed removal uses target version, explicit intent, and rejects stale or mismatched results', async () => {
  const calls = [];
  globalThis.fetch = async (path, init) => {
    const body = JSON.parse(init.body);
    calls.push([path, body]);
    if (calls.length === 1) return fail(409, 'CONFLICT');
    return ok({ id: body.replyId ?? id });
  };
  const own = { id, version: 3, requestId: uuid() };
  await assert.rejects(removeFromWish(own), (e) => errorDetail(e).code === 'CONFLICT');
  await removeFromWish(own);
  assert.deepEqual(calls[0], calls[1]);
  assert.deepEqual(calls[1], ['/api/astra/wishes/remove', { ...own, intent: 'delete' }]);
  const nested = { id, replyId: replies[10].id, reason: '重复内容', version: 1, requestId: uuid() };
  await removeFromWish(nested);
  assert.deepEqual(calls[2][1], { ...nested, intent: 'moderate' });
  globalThis.fetch = async () => ok({ id });
  await assert.rejects(removeFromWish(nested), invalid);
});

test('only a current author with hosting permission can convert a fresh unlinked version', () => {
  const accountId = uuid();
  const access = { accountId, canHost: true };
  const mine = { ...wish, mine: true, authorId: accountId };
  const source = activitySource(mine, access);
  assert.deepEqual(source, { id, title: mine.title, version: 3 });
  assert.equal(activitySource({ ...mine, version: 4 }, access).version, 4);
  assert.equal(source.version, 3);
  assert.equal(activitySource(mine, { ...access, canHost: false }), undefined);
  assert.equal(activitySource(mine, { ...access, accountId: uuid() }), undefined);
  assert.equal(activitySource({ ...mine, mine: false }, access), undefined);
  assert.equal(activitySource({ ...mine, authorId: undefined }, access), undefined);
  for (const canceled of [false, true]) {
    const activity = { id: uuid(), title: '观星活动', canceled };
    assert.equal(activitySource({ ...mine, activity }, access), undefined);
  }
});

test('linked activities remain readable after cancellation, but malformed links never enable conversion', async () => {
  const path = 'wishes/detail?id=' + id;
  const activity = { id: uuid(), title: '观星活动', canceled: false };
  for (const canceled of [false, true]) {
    const event = { ...activity, canceled };
    globalThis.fetch = async () => ok({ ...wish, activity: event });
    assert.deepEqual((await readWish(path, signal())).activity, event);
  }
  assert.equal(validRelated({ id, title: wish.title }), true);
  assert.equal(validRelated(), false);
  assert.equal(validRelated({ id: '../edit', title: wish.title }), false);
  for (const invalidData of [
    null,
    { ...activity, id: '../other' },
    { ...activity, title: ' ' },
    { ...activity, canceled: 1 }
  ]) {
    globalThis.fetch = async () => ok({ ...wish, activity: invalidData });
    await assert.rejects(readWish(path, signal()), invalid);
  }
});

function page(path) {
  const entries = [{ href: 'https://test.invalid' + path, state: { astraList: uuid() } }];
  const browser = {
    get location() {
      return entries.at(-1);
    },
    history: {
      get state() {
        return entries.at(-1).state;
      },
      pushState(state, _title, url) {
        entries.push({ state, href: new URL(url, browser.location.href).href });
      },
      replaceState(state, _title, url) {
        entries[entries.length - 1] = { state, href: new URL(url, browser.location.href).href };
      },
      back() {
        entries.pop();
      }
    }
  };
  return { browser, paths: () => entries.map((entry) => new URL(entry.href).pathname) };
}

test('a published form never reopens on Back, including a direct link and a paper opened from the board', () => {
  const source = '/wishes/' + id;
  const eventId = uuid();
  const route = '/activities/' + eventId;
  const form = source + '/activity';
  const list = page('/wishes');
  openDetail(source, list.browser);
  openDetail(form, list.browser);
  showWishActivity(id, eventId, true, list.browser);
  assert.deepEqual(list.paths(), ['/wishes', source, route]);
  closeDetail('/activities', list.browser);
  assert.deepEqual(list.paths(), ['/wishes', source]);
  closeDetail('/wishes', list.browser);
  assert.deepEqual(list.paths(), ['/wishes']);
  const direct = page(form);
  showWishActivity(id, eventId, true, direct.browser);
  assert.deepEqual(direct.paths(), [source, route]);
  closeDetail('/activities', direct.browser);
  assert.deepEqual(direct.paths(), [source]);
});

test('cancelling an unpublished form returns to its wish and nested publication preserves the message URL', () => {
  const source = '/wishes/' + id;
  const { browser, paths } = page(source);
  openDetail(source + '/activity', browser);
  closeDetail(source, browser);
  assert.deepEqual(paths(), [source]);
  const origin = '/messages?notice=' + uuid();
  const nested = page(origin);
  const eventId = uuid();
  showWishActivity(id, '../edit', false, nested.browser);
  assert.deepEqual(nested.paths(), ['/messages']);
  showWishActivity(id, eventId, false, nested.browser);
  assert.deepEqual(nested.paths(), ['/messages', '/activities/' + eventId]);
  closeDetail('/activities', nested.browser);
  assert.equal(nested.browser.location.href, 'https://test.invalid' + origin);
});
