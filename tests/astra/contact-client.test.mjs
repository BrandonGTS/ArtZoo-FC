import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { errorDetail } from '../../apps/web/components/account/api.ts';
import { sessionInvalid } from '../../apps/web/app/preview/client.ts';
import {
  submitContact,
  guestErrors,
  readContacts,
  readContactDetail,
  createContactProcessor
} from '../../apps/web/app/preview/contact/contact-client.ts';

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});
const id = crypto.randomUUID(),
  noticeId = crypto.randomUUID(),
  requestId = crypto.randomUUID();
const qq = '123456789012',
  message = '希望参加周末活动。\n晚上方便联系。';
const row = { id, noticeId, version: 1, createdAt: Date.now(), message };
const listPath = 'management/contacts',
  detailPath = listPath + '/detail?id=' + id;
const ok = (data) => Response.json({ ok: true, data });
const fail = (status, code, message, headers) =>
  Response.json({ ok: false, error: { code, message } }, { status, headers });
const invalid = (e) => errorDetail(e).code === 'SERVICE_UNAVAILABLE';
const signal = () => new AbortController().signal;

test('guest retries send the same trimmed draft and request id with no identity or message metadata', async () => {
  const calls = [];
  globalThis.fetch = async (path, init) => {
    calls.push([
      path,
      init.method,
      init.credentials,
      init.headers['X-ArtZoo-Request'],
      JSON.parse(init.body)
    ]);
    if (calls.length === 1) throw new TypeError('connection reset');
    return ok({ id });
  };
  const draft = { qq: ' ' + qq + ' ', message: '  ' + message + '\n ', id, noticeId };
  await assert.rejects(submitContact(draft, requestId), (e) => errorDetail(e).code === 'NETWORK_ERROR');
  await submitContact(draft, requestId);
  assert.deepEqual(calls[0], ['/api/astra/contacts', 'POST', 'same-origin', '1', { qq, message, requestId }]);
  assert.deepEqual(calls[1], calls[0]);
});

test('invalid QQ, missing text, oversized text, control characters and sticker codes fail before a request', async () => {
  let count = 0;
  globalThis.fetch = async () => {
    count++;
    return ok({ id });
  };
  for (const field of ['01234', '1234', '1234567890123', '１２３４５', '1e123'])
    await assert.rejects(submitContact({ qq: field, message }, requestId), (e) => !!guestErrors(e).qq);
  for (const value of ['\n  ', '字'.repeat(501), 'x\u0000y', '图片[rs1:07]'])
    await assert.rejects(submitContact({ qq, message: value }, requestId), (e) => !!guestErrors(e).message);
  assert.equal(count, 0);
  await submitContact({ qq: '12345', message: '字'.repeat(500) }, requestId);
  assert.equal(count, 1);
});

test('guest submission needs a valid receipt and presents the actual server retry period and field errors', async () => {
  globalThis.fetch = async () => ok({ id: 'missing' });
  await assert.rejects(submitContact({ qq, message }, requestId), invalid);
  globalThis.fetch = async () => fail(429, 'RATE_LIMITED', '稍后重试', { 'Retry-After': '129' });
  await assert.rejects(submitContact({ qq, message }, requestId), (e) =>
    guestErrors(e).form.includes('129 秒')
  );
  globalThis.fetch = async () =>
    Response.json(
      {
        ok: false,
        error: { code: 'VALIDATION_ERROR', message: '请检查留言。', fieldErrors: { message: '请移除图片。' } }
      },
      { status: 400 }
    );
  await assert.rejects(
    submitContact({ qq, message }, requestId),
    (e) => guestErrors(e).message === '请移除图片。'
  );
});

test('list follows the server cursor across 100 rows and never exposes QQ, even when sent accidentally', async () => {
  const first = Array.from({ length: 100 }, () => ({
    ...row,
    id: crypto.randomUUID(),
    noticeId: undefined,
    qq
  }));
  const processed = { name: '管理员', at: row.createdAt + 1 };
  const calls = [];
  const next = first.at(-1).id;
  globalThis.fetch = async (path, init) => {
    calls.push([path, init.method, init.credentials]);
    return calls.length === 1
      ? ok({ items: first, next })
      : ok({ items: [{ ...row, qq, processed: { ...processed, qq } }], next: null });
  };
  const result = await readContacts(listPath, signal());
  assert.deepEqual(calls, [
    ['/api/astra/management/contacts?limit=100', 'GET', 'same-origin'],
    ['/api/astra/management/contacts?limit=100&cursor=' + next, 'GET', 'same-origin']
  ]);
  assert.equal(result.length, 101);
  assert.equal(result[0].noticeId, undefined);
  assert.ok(result.every((item) => !('qq' in item)));
  assert.deepEqual(result.at(-1), { ...row, processed });
});

test('list rejects cursor loops and malformed rows, and never publishes a partial or superseded page', async () => {
  for (const page of [
    { items: [row], next: noticeId },
    { items: [row], next: id },
    { items: [{ ...row, version: -1 }], next: null },
    { items: [{ ...row, noticeId: qq }], next: null },
    { items: [{ ...row, noticeId: id }], next: null },
    {}
  ]) {
    let calls = 0;
    globalThis.fetch = async () => {
      if (++calls > 2) throw new Error('loop');
      return ok(page);
    };
    await assert.rejects(readContacts(listPath, signal()), invalid);
  }
  let calls = 0;
  globalThis.fetch = async () => {
    if (++calls === 1) return ok({ items: [row], next: id });
    throw new Error('offline');
  };
  await assert.rejects(readContacts(listPath, signal()), (e) => errorDetail(e).code === 'NETWORK_ERROR');
  const controller = new AbortController();
  globalThis.fetch = async () => {
    controller.abort();
    return ok({ items: [row], next: null });
  };
  await assert.rejects(readContacts(listPath, controller.signal), { name: 'AbortError' });
});

test('detail reads use the contact id only, verify the returned identity and number, and handle deleted contacts', async () => {
  let sent;
  globalThis.fetch = async (path, init) => {
    sent = [path, init.method, init.credentials, init.cache];
    return ok({ ...row, qq });
  };
  const entry = await readContactDetail(detailPath, signal());
  assert.deepEqual(sent, ['/api/astra/' + detailPath, 'GET', 'same-origin', 'no-store']);
  assert.equal(entry.qq, qq);
  assert.equal(entry.noticeId, noticeId);
  for (const data of [row, { ...row, qq, id: noticeId }, { ...row, qq: '01234' }]) {
    globalThis.fetch = async () => ok(data);
    await assert.rejects(readContactDetail(detailPath, signal()), invalid);
  }
  globalThis.fetch = async () => fail(404, 'NOT_FOUND', '留言已移除。');
  await assert.rejects(readContactDetail(detailPath, signal()), (e) => errorDetail(e).code === 'NOT_FOUND');
});

test('processing sends id and version only, preserving the retry key until a different contact, version or dialog', async () => {
  const calls = [];
  globalThis.fetch = async (path, init) => {
    const body = JSON.parse(init.body);
    calls.push({ path, body });
    if (calls.length === 1) throw new Error('offline');
    return ok({ id: body.id, version: body.version + 1 });
  };
  const process = createContactProcessor();
  await assert.rejects(process({ ...row, qq }), (e) => errorDetail(e).code === 'NETWORK_ERROR');
  await process(row);
  await process({ ...row, version: 2 });
  const other = { ...row, id: crypto.randomUUID(), version: 2 };
  await process(other);
  await createContactProcessor()(other);
  const token = calls[0].body.requestId;
  assert.ok(token);
  assert.deepEqual(calls[0], {
    path: '/api/astra/management/contacts/process',
    body: { id, version: row.version, requestId: token }
  });
  assert.deepEqual(calls[0], calls[1]);
  assert.equal(new Set(calls.map((x) => x.body.requestId)).size, 4);
});

test('processing propagates first-handler conflicts and invalidation without indicating success', async (t) => {
  const target = new EventTarget();
  t.after(() => {
    delete globalThis.window;
  });
  globalThis.window = target;
  let revoked = 0;
  target.addEventListener(sessionInvalid, () => revoked++);
  const process = createContactProcessor();
  for (const result of [{ id: noticeId, version: 2 }, { id, version: 1 }, null]) {
    globalThis.fetch = async () => ok(result);
    await assert.rejects(process(row), invalid);
  }
  globalThis.fetch = async () => fail(409, 'CONFLICT', '留言已由其他管理员处理。');
  await assert.rejects(
    process(row),
    (e) => errorDetail(e).code === 'CONFLICT' && e.message.includes('其他管理员')
  );
  assert.equal(revoked, 0);
  globalThis.fetch = async () => fail(403, 'FORBIDDEN', '暂无权限。');
  await assert.rejects(process(row), (e) => errorDetail(e).code === 'FORBIDDEN');
  await assert.rejects(readContactDetail(detailPath, signal()), (e) => errorDetail(e).code === 'FORBIDDEN');
  assert.equal(revoked, 2);
});
