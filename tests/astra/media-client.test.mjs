import assert from 'node:assert/strict';
import { after, afterEach, beforeEach, test } from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';
import { AccountApiError, errorDetail } from '../../apps/web/components/account/api.ts';
import { userOperations } from '../../apps/web/components/user-operation.ts';
import { sessionInvalid } from '../../apps/web/app/preview/client.ts';
import {
  createImageBatch,
  discardMedia,
  mediaVariant,
  uploadImage
} from '../../apps/web/app/preview/media-client.ts';

const account = crypto.randomUUID();
const origin = 'https://astra.invalid';
const original = {
  window: globalThis.window,
  XMLHttpRequest: globalThis.XMLHttpRequest,
  fetch: globalThis.fetch
};
const requests = [];
const file = (name = '选中的图片.jpg') => new File(['test'], name, { type: 'image/jpeg' });
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const invalid = (error) => error instanceof AccountApiError && errorDetail(error).code === 'VALIDATION_ERROR';
const abort = { name: 'AbortError' };

function media(kind = 'album') {
  const id = crypto.randomUUID();
  const base = '/api/astra/media/' + id + '/';
  return {
    id,
    kind,
    width: 120,
    height: 80,
    frames: 1,
    preview: base + 'preview',
    original: base + 'original',
    thumbnail: base + 'thumbnail'
  };
}

class MockRequest {
  upload = {};
  headers = new Headers();
  withCredentials = false;
  open(method, url) {
    Object.assign(this, { method, url });
  }
  setRequestHeader(name, value) {
    this.headers.set(name, value);
  }
  getResponseHeader(name) {
    return name === 'Retry-After' ? this.retry : null;
  }
  get key() {
    return this.headers.get('X-Astra-Request-Id');
  }
  send(body) {
    this.body = body;
    requests.push(this);
  }
  abort() {
    this.cancelled = true;
    this.onabort();
  }
  finish(response, status = 200) {
    Object.assign(this, { response, status });
    this.onload();
  }
  succeed(data = media()) {
    this.finish({ ok: true, data });
    return data;
  }
  fail(code, status = 403) {
    this.finish({ ok: false, error: { code, message: '操作未完成。' } }, status);
  }
}

beforeEach(() => {
  requests.length = 0;
  globalThis.window = Object.assign(new EventTarget(), { location: { origin } });
  globalThis.XMLHttpRequest = MockRequest;
});
afterEach(() => {
  globalThis.fetch = original.fetch;
  assert.equal(userOperations.getSnapshot(), 0);
});
after(() => {
  for (const [key, value] of Object.entries(original)) {
    if (value === undefined) delete globalThis[key];
    else globalThis[key] = value;
  }
});

test('uses raw bytes, same-origin cookie scope, a UUID and pixel crop without sending file names', async () => {
  const requestId = crypto.randomUUID();
  const source = file('private &.JPG');
  const bytes = [];
  const pending = uploadImage(source, 'avatar', {
    requestId,
    crop: { left: 0, top: 2, size: 64 },
    onProgress: (n) => bytes.push(n)
  });
  assert.equal(userOperations.getSnapshot(), 1);
  const [request] = requests;
  assert.equal(request.method, 'POST');
  assert.equal(request.url, '/api/astra/media?kind=avatar&ext=jpg&left=0&top=2&size=64');
  assert.equal(request.withCredentials, false);
  assert.equal(request.headers.get('Content-Type'), 'application/octet-stream');
  assert.equal(request.headers.get('X-ArtZoo-Request'), '1');
  assert.equal(request.key, requestId);
  assert.equal(request.responseType, 'json');
  assert.equal(request.body, source);
  request.upload.onprogress({ loaded: 2 });
  assert.deepEqual(bytes, [2]);
  const result = request.succeed(media('avatar'));
  assert.deepEqual(await pending, result);
});

test('supports all picker extensions and uses a new id for each independent selection', async () => {
  const kinds = [
    'avatar',
    'cover',
    'daily',
    'daily-reply',
    'album',
    'album-reply',
    'wish',
    'wish-reply',
    'activity',
    'prize'
  ];
  const extensions = ['jpeg', 'png', 'webp', 'gif', 'jpg', 'avif', 'tif', 'tiff', 'mpo', 'bmp'];
  for (const [i, kind] of kinds.entries()) {
    const pending = uploadImage(file('photo.' + extensions[i].toUpperCase()), kind);
    const request = requests.at(-1);
    assert.equal(request.url, '/api/astra/media?kind=' + kind + '&ext=' + extensions[i]);
    assert.match(request.key, uuid);
    request.succeed(media(kind));
    await pending;
  }
  assert.equal(new Set(requests.map((r) => r.key)).size, kinds.length);
});

test('checks profile and content MiB limits, profile formats and crop bounds before upload', async () => {
  for (const [kind, mib] of [
    ['avatar', 10],
    ['cover', 10],
    ['daily', 30]
  ]) {
    const bytes = mib * 1024 * 1024;
    const sized = (n) => Object.defineProperty(file(), 'size', { value: n });
    const pending = uploadImage(sized(bytes), kind);
    requests.at(-1).succeed(media(kind));
    await pending;
    await assert.rejects(uploadImage(sized(bytes + 1), kind), invalid);
  }
  const ok = { left: 0, top: 0, size: 64 };
  for (const [image, kind, options] of [
    [new File([], 'empty.jpg'), 'album'],
    [file('x.svg'), 'album'],
    [file('x.jpg.html'), 'album'],
    [file('x.gif'), 'avatar'],
    [file('x.mpo'), 'cover'],
    [file(), 'unknown'],
    [file(), 'daily', { requestId: 'wrong' }],
    [file(), 'cover', { crop: ok }],
    ...[{ left: -1 }, { top: 0.5 }, { size: 0 }, { size: Infinity }, { left: 8190 }].map((bad) => [
      file(),
      'avatar',
      { crop: { ...ok, ...bad } }
    ])
  ])
    await assert.rejects(uploadImage(image, kind, options), invalid);
  assert.equal(requests.length, 3);
});

test('non-JSON and inconsistent or cross-origin result data never become successful media', async () => {
  const data = media();
  for (const [response, status] of [
    [null, 502],
    [{ ok: false }, 200],
    [{ ok: true, data }, 500],
    ...[
      { kind: 'cover' },
      { id: 'invalid' },
      { frames: 0 },
      { width: 2.5 },
      { preview: 'https://other.invalid/preview' },
      { thumbnail: data.original }
    ].map((change) => [{ ok: true, data: { ...data, ...change } }, 200])
  ]) {
    const pending = uploadImage(file(), 'album');
    requests.at(-1).finish(response, status);
    await assert.rejects(pending, (e) => errorDetail(e).code === 'SERVICE_UNAVAILABLE');
  }
});

test('uses the API error detail and cooldown, preferring the body over Retry-After', async () => {
  for (const seconds of [undefined, 90]) {
    const pending = uploadImage(file(), 'album');
    const request = requests.at(-1);
    request.retry = '60';
    const error = {
      code: 'RATE_LIMITED',
      message: '请稍后再试。',
      fieldErrors: { image: '请稍后。' },
      retryAfterSeconds: seconds
    };
    request.finish({ ok: false, error }, 429);
    await assert.rejects(pending, (e) => {
      assert.deepEqual(errorDetail(e), { ...error, retryAfterSeconds: seconds ?? 60 });
      return true;
    });
  }
});

test('network errors are safe to display, and single-file retries keep the explicit id', async () => {
  const source = file();
  const requestId = crypto.randomUUID();
  for (const failure of ['onerror', 'ontimeout']) {
    const pending = uploadImage(source, 'album', { requestId });
    requests.at(-1)[failure](new Error('internal debug details'));
    await assert.rejects(
      pending,
      (e) => errorDetail(e).code === 'NETWORK_ERROR' && !e.message.includes('internal')
    );
  }
  const retry = uploadImage(source, 'album', { requestId });
  requests.at(-1).succeed();
  await retry;
  assert.deepEqual(
    requests.map((r) => r.key),
    Array(3).fill(requestId)
  );
});

test('only authentication and permission errors request a session refresh', async () => {
  let count = 0;
  window.addEventListener(sessionInvalid, () => count++);
  for (const code of ['UNAUTHENTICATED', 'SESSION_CHANGED', 'FORBIDDEN', 'ACCOUNT_DISABLED', 'MEDIA_QUOTA']) {
    const pending = uploadImage(file(), 'album');
    requests.at(-1).fail(code, code === 'MEDIA_QUOTA' ? 409 : 403);
    await assert.rejects(pending, (e) => errorDetail(e).code === code);
  }
  assert.equal(count, 4);
});

test('batches reject guests, zero, overflow and invalid files before sending, and allow ten', async () => {
  const files = Array.from({ length: 10 }, () => file());
  assert.throws(() => createImageBatch('anonymous', files, 'album'), invalid);
  assert.throws(() => createImageBatch(account, [], 'album'), invalid);
  assert.throws(() => createImageBatch(account, [...files, file()], 'album'), invalid);
  assert.throws(() => createImageBatch(account, [file(), file('bad.svg')], 'album'), invalid);
  assert.equal(requests.length, 0);
  const batch = createImageBatch(account, files, 'album');
  const pending = batch.run(account);
  await assert.rejects(batch.run(account), (e) => errorDetail(e).code === 'CONFLICT');
  for (let i = 0; i < 10; i += 2) {
    assert.equal(requests.length, i + 2);
    assert.ok(requests.every((r) => r.headers.get('X-Astra-Viewer') === account));
    requests[i].succeed();
    requests[i + 1].succeed();
    await tick();
  }
  assert.equal((await pending).length, 10);
  assert.equal(new Set(requests.map((r) => r.key)).size, 10);
});

test('partial retry keeps accepted images in selection order and reuses only the missing request id', async () => {
  const files = [file(), file(), file()];
  const batch = createImageBatch(account, files, 'album');
  const progress = [];
  const onProgress = (p) => progress.push(p);
  const first = batch.run(account, { onProgress });
  requests[1].upload.onprogress({ loaded: 4 });
  assert.deepEqual(progress.at(-1), { loaded: 4, total: 12, completed: 0, count: 3 });
  const second = requests[1].succeed();
  await tick();
  requests[0].onerror();
  const third = requests[2].succeed();
  await assert.rejects(first, (e) => errorDetail(e).code === 'NETWORK_ERROR');
  assert.equal(progress.at(-1).completed, 2);
  const retry = batch.run(account, { onProgress });
  assert.deepEqual(progress.at(-1), { loaded: 8, total: 12, completed: 2, count: 3 });
  assert.equal(requests.length, 4);
  assert.equal(requests[3].body, files[0]);
  assert.equal(requests[3].key, requests[0].key);
  const expected = [requests[3].succeed(), second, third];
  assert.deepEqual(await retry, expected);
  assert.deepEqual(progress.at(-1), { loaded: 12, total: 12, completed: 3, count: 3 });
  assert.deepEqual(await batch.run(account), expected);
  assert.equal(requests.length, 4);
});

test('abort stops queued work, cleans up operations and retains prior confirmations on retry', async () => {
  const batch = createImageBatch(
    account,
    Array.from({ length: 4 }, () => file()),
    'album'
  );
  const controller = new AbortController();
  const cancelled = AbortSignal.abort();
  await assert.rejects(uploadImage(file(), 'album', { signal: cancelled }), abort);
  await assert.rejects(batch.run(account, { signal: cancelled }), abort);
  assert.equal(requests.length, 0);
  const pending = batch.run(account, { signal: controller.signal });
  const first = requests[0].succeed();
  await tick();
  controller.abort();
  await assert.rejects(pending, abort);
  assert.equal(requests.length, 3);
  assert.equal(requests[1].cancelled, true);
  assert.equal(requests[2].cancelled, true);
  assert.equal(userOperations.getSnapshot(), 0);
  const retry = batch.run(account);
  assert.equal(requests[3].key, requests[1].key);
  assert.equal(requests[4].key, requests[2].key);
  requests[3].succeed();
  requests[4].succeed();
  await tick();
  requests[5].succeed();
  assert.deepEqual((await retry)[0], first);
});

test('a denied batch refreshes once, aborts its sibling and sends no more files', async () => {
  let count = 0;
  window.addEventListener(sessionInvalid, () => count++);
  const batch = createImageBatch(account, [file(), file(), file()], 'album');
  const pending = batch.run(account);
  requests[0].fail('FORBIDDEN');
  await assert.rejects(pending, (e) => errorDetail(e).code === 'FORBIDDEN');
  assert.equal(requests.length, 2);
  assert.equal(requests[1].cancelled, true);
  assert.equal(count, 1);
});

test('a different account cannot reuse results, in-flight work or ids even with the same File', async () => {
  const source = file();
  const other = crypto.randomUUID();
  const prior = createImageBatch(account, [source], 'album');
  const inFlight = prior.run(account);
  await assert.rejects(prior.run(other), (e) => errorDetail(e).code === 'SESSION_CHANGED');
  await assert.rejects(inFlight, abort);
  assert.equal(requests[0].cancelled, true);
  const next = createImageBatch(other, [source], 'album');
  const pending = next.run(other);
  assert.notEqual(requests[0].key, requests[1].key);
  requests[1].succeed();
  await pending;
  await assert.rejects(next.run(account), (e) => errorDetail(e).code === 'SESSION_CHANGED');
  assert.equal(requests.length, 2);
});

test('variants only rewrite recognized local media paths', () => {
  const data = media();
  assert.equal(mediaVariant(data.preview, 'thumbnail'), data.thumbnail);
  assert.equal(mediaVariant(data.original + '?v=2#photo', 'preview'), data.preview + '?v=2#photo');
  assert.equal(mediaVariant(origin + data.thumbnail, 'original'), origin + data.original);
  for (const src of [
    '/static/preview',
    '/avatar.webp',
    'blob:' + origin + '/preview',
    '//other.invalid' + data.preview,
    'https://other.invalid' + data.preview,
    origin + '.other.invalid' + data.original,
    data.preview + '/extra',
    data.preview.replace(data.id, 'invalid'),
    data.preview.replace('preview', 'source')
  ]) {
    assert.equal(mediaVariant(src, 'thumbnail'), src);
  }
});

test('discard is an explicit JSON mutation, never part of cancellation or retry', async () => {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push([url, init]);
    return Response.json({ ok: true, data: { discarded: true } });
  };
  const data = media();
  const batch = createImageBatch(account, [file()], 'album');
  const pending = batch.run(account);
  requests[0].succeed(data);
  await pending;
  await batch.run(account);
  assert.equal(calls.length, 0);
  assert.deepEqual(await discardMedia(data.id), { discarded: true });
  assert.equal(calls.length, 1);
  const [[url, init]] = calls;
  assert.equal(url, '/api/astra/media/discard');
  assert.equal(init.method, 'POST');
  assert.equal(JSON.parse(init.body).id, data.id);
});
