import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { AccountApiError, errorDetail } from '../../apps/web/components/account/api.ts';
import { closeNotice, initialView } from '../../apps/web/app/preview/messages/inbox.ts';
import {
  applyChange,
  focusInboxRow,
  inboxPath,
  openNotice,
  readAllChange,
  readInbox,
  readNotice
} from '../../apps/web/app/preview/messages/inbox-client.ts';

const original = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = original;
});
const id = crypto.randomUUID();
const notice = {
  id,
  type: '评论',
  name: '消息提醒',
  text: '关联内容暂时无法查看。',
  day: 2,
  time: '1月1日 10:10',
  fresh: true,
  createdAt: 100
};
const view = { category: '互动', type: '评论', page: 2, only: true };
const snapshot = {
  rows: [notice],
  bell: [notice],
  page: 2,
  totalPages: 2,
  unread: 12,
  scopeUnread: 8,
  total: 35,
  watermark: '9007199254740993',
  categories: { 全部: 12, 互动: 8, 活动: 2, 抽奖: 1, 系统: 1 }
};
const ok = (data) => Response.json({ ok: true, data });
const fail = (code, status) =>
  Response.json({ ok: false, error: { code, message: '请稍后重试。' } }, { status });
const invalid = (e) => e instanceof AccountApiError && e.detail.code === 'SERVICE_UNAVAILABLE';

test('one filtered page carries the independent five-row bell and site-wide unread counters', async () => {
  let seen;
  globalThis.fetch = async (path, init) => {
    seen = { url: new URL(path, 'https://astra.invalid'), init };
    return ok(snapshot);
  };
  const row = await readInbox(inboxPath(view), new AbortController().signal, id);
  assert.deepEqual(row, snapshot);
  assert.equal(seen.url.pathname, '/api/astra/inbox');
  assert.equal(seen.init.method, 'GET');
  assert.equal(seen.init.credentials, 'same-origin');
  assert.deepEqual(Object.fromEntries(seen.url.searchParams), {
    category: '互动',
    type: '评论',
    only: '1',
    page: '2',
    pin: id
  });
  await readInbox(inboxPath(initialView), new AbortController().signal, 'invalid&pin=123');
  assert.deepEqual(Object.fromEntries(seen.url.searchParams), {
    category: '全部',
    type: '',
    only: '0',
    page: '1'
  });
});

test('the pinned row in an unread-only response may be read without restoring its unread count', async () => {
  const pinned = { ...notice, fresh: false };
  const response = { ...snapshot, rows: [pinned], bell: [pinned], scopeUnread: 0, page: 1, totalPages: 1 };
  globalThis.fetch = async () => ok(response);
  const result = await readInbox(inboxPath(view), new AbortController().signal, id);
  assert.equal(result.rows[0].fresh, false);
  assert.equal(result.scopeUnread, 0);
  assert.equal(result.bell[0].id, result.rows[0].id);
});

test('empty or clamped pages are valid and malformed counts, pages and limits cannot look like empty inboxes', async () => {
  const load = async (change) => {
    globalThis.fetch = async () => ok({ ...snapshot, ...change });
    return readInbox(inboxPath(view), new AbortController().signal);
  };
  const result = await load({ rows: [], scopeUnread: 0, page: 1, totalPages: 0 });
  assert.equal(result.page, 1);
  assert.equal(result.bell.length, 1);
  for (const malformed of [
    { page: 0 },
    { page: 3 },
    { unread: 40 },
    { scopeUnread: 19 },
    { watermark: 700 },
    { categories: {} },
    { rows: null },
    { bell: Array(6).fill(notice) },
    { rows: Array(8).fill(notice) },
    { rows: [{ ...notice, day: 3 }] },
    { bell: [{ ...notice, fresh: 'false' }] }
  ])
    await assert.rejects(load(malformed), invalid);
});

test('an unread source is rechecked by id and a redacted response is distinct from not found', async () => {
  const path = 'inbox/notice?id=' + id;
  const signal = new AbortController().signal;
  const seen = [];
  globalThis.fetch = async (path) => {
    seen.push(path);
    return ok(notice);
  };
  const generic = await readNotice(path, signal);
  assert.equal(generic.target, undefined);
  assert.deepEqual(seen, ['/api/astra/' + path]);
  globalThis.fetch = async () => ok({ ...notice, id: crypto.randomUUID() });
  await assert.rejects(readNotice(path, signal), invalid);
  globalThis.fetch = async () => fail('NOT_FOUND', 404);
  await assert.rejects(readNotice(path, signal), (e) => errorDetail(e).code === 'NOT_FOUND');
  globalThis.fetch = async () => {
    throw new Error('private');
  };
  await assert.rejects(
    readNotice(path, signal),
    (e) => errorDetail(e).code === 'NETWORK_ERROR' && !e.message.includes('private')
  );
});

test('late responses after a view or account switch are ignored even if transport ignores abort', async () => {
  for (const [get, path, data] of [
    [readInbox, inboxPath(view), snapshot],
    [readNotice, 'inbox/notice?id=' + id, notice]
  ]) {
    const controller = new AbortController();
    globalThis.fetch = async () => {
      controller.abort();
      return ok(data);
    };
    await assert.rejects(get(path, controller.signal), { name: 'AbortError' });
  }
});

test('read-all sends a server watermark string across pages, never a client-reconstructed id list', async () => {
  const requests = [];
  const batchId = crypto.randomUUID();
  globalThis.fetch = async (path, init) => {
    requests.push({ path, init, body: JSON.parse(init.body) });
    return ok({ id: batchId, changed: 8 });
  };
  const key = crypto.randomUUID();
  assert.deepEqual(await applyChange(readAllChange(snapshot, view), key), { id: batchId, changed: 8 });
  const [request] = requests;
  assert.equal(request.path, '/api/astra/inbox/read-all');
  assert.equal(request.init.method, 'POST');
  assert.equal(request.init.credentials, 'same-origin');
  assert.equal(request.init.headers['X-ArtZoo-Request'], '1');
  assert.deepEqual(request.body, {
    category: '互动',
    type: '评论',
    watermark: '9007199254740993',
    requestId: key
  });
  await applyChange(readAllChange(snapshot), crypto.randomUUID());
  assert.equal(requests[1].body.category, '全部');
  assert.equal(requests[1].body.type, '');
  assert.equal(requests[1].body.watermark, snapshot.watermark);
});

test('a retry after losing a response keeps the same request id, category and cutoff', async () => {
  const requests = [];
  globalThis.fetch = async (_, init) => {
    requests.push(JSON.parse(init.body));
    if (requests.length === 1) throw new Error('lost response');
    return ok({ id: crypto.randomUUID(), changed: 2 });
  };
  const key = crypto.randomUUID();
  const updated = { ...snapshot };
  const command = readAllChange(updated, view);
  await assert.rejects(applyChange(command, key), (e) => errorDetail(e).code === 'NETWORK_ERROR');
  updated.watermark = '9007199254740994';
  const receipt = await applyChange(command, key);
  assert.equal(receipt.changed, 2);
  assert.deepEqual(requests[1], requests[0]);
  assert.equal(requests[1].watermark, snapshot.watermark);
});

test('a single change requires confirmation of both its id and status', async () => {
  for (const status of ['read', 'unread', 'deleted']) {
    const command = { kind: 'mark', body: { id, status } };
    const key = crypto.randomUUID();
    let payload;
    globalThis.fetch = async (path, init) => {
      payload = { path, body: JSON.parse(init.body) };
      return ok({ id, status });
    };
    await applyChange(command, key);
    assert.deepEqual(payload, { path: '/api/astra/inbox/mark', body: { id, status, requestId: key } });
    for (const wrong of [{ id: crypto.randomUUID(), status }, { id, status: 'other' }, null]) {
      globalThis.fetch = async () => ok(wrong);
      await assert.rejects(applyChange(command, key), invalid);
    }
  }
});

test('undo is scoped to its batch and preserves expiry or rejection responses', async () => {
  const command = { kind: 'undo', body: { id } };
  const key = crypto.randomUUID();
  let seen;
  globalThis.fetch = async (path, init) => {
    seen = { path, body: JSON.parse(init.body) };
    return ok({ changed: 0 });
  };
  await applyChange(command, key);
  assert.deepEqual(seen, { path: '/api/astra/inbox/undo', body: { id, requestId: key } });
  globalThis.fetch = async () => fail('CONFLICT', 409);
  await assert.rejects(applyChange(command, key), (e) => errorDetail(e).code === 'CONFLICT');
  globalThis.fetch = async () => ok({ changed: -1 });
  await assert.rejects(applyChange(command, key), invalid);
  globalThis.fetch = async () => ok({ changed: 8 });
  await assert.rejects(applyChange(readAllChange(snapshot), key), invalid);
});

test('opening and closing retains the current path, list metadata and bell origin', () => {
  for (const fromBell of [true, false]) {
    const location = new URL('https://astra.invalid/messages?filter=abc#here');
    const prior = location.href;
    const list = { origin: 'member' };
    let count = 0;
    const history = {
      state: { astraList: list },
      pushState(next, _, url) {
        this.state = next;
        location.href = url.href;
      },
      replaceState: assert.fail,
      back() {
        count++;
        location.href = prior;
      }
    };
    openNotice(id, fromBell, { location, history });
    assert.equal(history.state.astraFromBell, fromBell);
    assert.equal(history.state.astraList, list);
    assert.equal(location.pathname, '/messages');
    assert.equal(location.searchParams.get('notice'), id);
    assert.equal(location.searchParams.get('filter'), 'abc');
    assert.equal(location.hash, '#here');
    closeNotice(id, { location, history });
    assert.equal(count, 1);
    assert.equal(location.href, prior);
  }
});

test('keyboard return prefers the original receipt, then a neighbor or the inbox heading', (t) => {
  const seen = [];
  const button = (id) => ({ dataset: { message: id }, focus: (options) => seen.push({ id, ...options }) });
  const rows = ['a', 'b', 'c'].map(button);
  globalThis.document = { querySelectorAll: () => rows, querySelector: () => button('heading') };
  t.after(() => {
    delete globalThis.document;
  });
  focusInboxRow('a', 1);
  rows.splice(1, 1);
  focusInboxRow('b', 1);
  rows.pop();
  focusInboxRow('c', 2);
  rows.pop();
  focusInboxRow('a', 0);
  assert.deepEqual(
    seen,
    ['a', 'c', 'a', 'heading'].map((id) => ({ id, preventScroll: true }))
  );
});
