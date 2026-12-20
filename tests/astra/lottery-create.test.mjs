import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { AccountApiError, errorDetail } from '../../apps/web/components/account/api.ts';
import {
  lotteryUploads,
  publicationFields,
  prizeFile
} from '../../apps/web/app/preview/lotteries/lottery-create.ts';
import {
  lotteryPublisher,
  openPublished
} from '../../apps/web/app/preview/lotteries/lottery-create-session.ts';
import { openDetail, closeDetail } from '../../apps/web/app/preview/list-navigation.ts';

const id = () => crypto.randomUUID();
const owner = id(),
  now = new Date('2028-02-15T10:07:00+08:00');
const signal = () => new AbortController().signal;
const err = (code, fieldErrors) => new AccountApiError({ code, message: code, fieldErrors });
const hasCode = (code) => (cause) => errorDetail(cause).code === code;
const invalid = hasCode('VALIDATION_ERROR');
const submitted = { id: id(), revision: 1 };
const input = {
  title: ' 试试手气 ',
  kind: 'ORDINARY',
  audience: 'MEMBER_FRIEND',
  drawDate: '2028-03-01T00:00',
  prizes: [
    { name: ' 同名 ', quantity: 3 },
    { name: '同名', quantity: 1 }
  ],
  claim: ' 私人说明 '
};
const fields = (values) => publicationFields({ ...input, ...values }, now);
const prepare = async (draft) => publicationFields(draft, now);
const missing = async () => {
  throw err('NOT_FOUND');
};
const storage = new Map();
const previous = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
beforeEach(() => {
  storage.clear();
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    value: {
      getItem: (k) => storage.get(k) ?? null,
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k)
    }
  });
});
afterEach(() => {
  if (previous) Object.defineProperty(globalThis, 'sessionStorage', previous);
  else Reflect.deleteProperty(globalThis, 'sessionStorage');
});

test('ordinary payload keeps duplicate prize rows distinct, strips inactive dates, ids and local image paths', () => {
  const draft = fields({
    month: '2028-02',
    minDays: 20,
    mode: 'AUTO',
    actorId: id(),
    prizes: input.prizes.map((p) => ({ ...p, imageUrl: 'data:image/png;base64,ABCD' }))
  });
  assert.deepEqual(draft, {
    title: '试试手气',
    kind: 'ORDINARY',
    mode: 'MANUAL',
    audience: 'MEMBER_FRIEND',
    month: null,
    minDays: null,
    drawAt: '2028-03-01T00:00:00+08:00',
    prizes: [
      { name: '同名', quantity: 3 },
      { name: '同名', quantity: 1 }
    ],
    claim: '私人说明'
  });
  assert.equal('claim' in fields({ claim: '  ' }), false);
  assert.equal(fields({ claim: '🪙'.repeat(500), title: '券'.repeat(80) }).claim, '🪙'.repeat(500));
  for (const change of [
    { claim: '一'.repeat(501) },
    { title: ' ' },
    { title: '券'.repeat(81) },
    { audience: 'OWNER' },
    { drawDate: '2028-02-15T10:07' },
    { drawDate: '2028-02-31T12:00' },
    { drawDate: '2028-04-01T08:42:00' },
    { prizes: [] },
    { prizes: Array(21).fill(input.prizes[0]) },
    ...[
      { quantity: 1.1 },
      { quantity: 0 },
      { quantity: 1001 },
      { name: '  ' },
      { name: '🎁'.repeat(81) }
    ].map((p) => ({ prizes: [{ name: '一', quantity: 1, ...p }] })),
    {
      prizes: [
        { name: '一', quantity: 1000 },
        { name: '二', quantity: 1 }
      ]
    }
  ])
    assert.throws(() => fields(change), invalid);
});

test('monthly draws honor Beijing natural days including today, leap day and the exact following midnight', () => {
  const monthly = { kind: 'MONTHLY', month: '2028-02', minDays: 15 };
  assert.equal(fields(monthly).mode, 'AUTO');
  assert.equal(fields({ ...monthly, minDays: 1, drawDate: '2028-02-16T00:00' }).minDays, 1);
  assert.equal(
    fields({ ...monthly, month: '2028-03', minDays: 31, drawDate: '2028-04-01T00:00' }).month,
    '2028-03'
  );
  for (const change of [
    { month: '2028-01' },
    { month: '2028-13' },
    { minDays: 16 },
    { minDays: 0 },
    { minDays: null },
    { minDays: 2.5 },
    { drawDate: '2028-02-29T23:59' }
  ])
    assert.throws(() => fields({ ...monthly, ...change }), invalid);
  assert.throws(
    () => publicationFields({ ...input, ...monthly }, new Date('2028-02-16T00:00:00+08:00')),
    invalid
  );
});

const photo = (i) => ({
  file: new File(['x'], 'photo-' + i + '.png', { type: 'image/png' }),
  preview: 'blob:preview-' + i
});
const image = (key = id()) => ({ id: key, preview: '/api/astra/media/' + key + '/preview', kind: 'prize' });

test('20 pictures are staged as two batches, retries reuse both batches and fields stay matched by row', async () => {
  const pictures = Array.from({ length: 20 }, (_, i) => photo(i));
  const prizes = pictures.map((photo) => ({ name: '奖品', quantity: 50, photo }));
  const batches = [],
    progress = [];
  const results = new Map(pictures.map((p) => [p.file, image()]));
  let fail = true;
  const upload = lotteryUploads(owner, (account, files, kind) => {
    assert.equal(account, owner);
    assert.equal(kind, 'prize');
    batches.push(files.length);
    return {
      async run(viewer, { onProgress }) {
        assert.equal(viewer, owner);
        if (files[0] === pictures[10].file && fail) {
          fail = false;
          throw err('NETWORK_ERROR');
        }
        onProgress({ loaded: files.length, completed: files.length });
        return files.map((file) => results.get(file));
      }
    };
  });
  const run = (list) => upload({ ...input, prizes: list }, signal(), (p) => progress.push(p), now);
  await assert.rejects(run(prizes), hasCode('NETWORK_ERROR'));
  const actual = await run(prizes);
  assert.deepEqual(batches, [10, 10]);
  assert.deepEqual(
    actual.prizes.map((p) => p.imageUrl),
    pictures.map((p) => results.get(p.file).preview)
  );
  assert.doesNotMatch(JSON.stringify(actual), /blob:|photo-|file|data:/);
  assert.deepEqual(progress.at(-1), { loaded: 20, total: 20, count: 20, completed: 20 });
  const mixed = await run(prizes.map((p, i) => (i % 3 ? p : { name: '无图', quantity: 1 })));
  for (const [i, p] of mixed.prizes.entries())
    assert.equal(p.imageUrl, i % 3 ? results.get(pictures[i].file).preview : undefined);
  assert.deepEqual(batches, [10, 10, 10, 3]);
});

test('bad prize files, external upload results and aborted transfers never reach publication', async () => {
  const limit = 30 * 1024 * 1024;
  assert.equal(prizeFile({ name: '礼盒.JPG', size: limit }).size, limit);
  for (const file of [
    { name: 'a.svg', size: 3 },
    { name: 'a.png', type: 'image/svg+xml', size: 2 },
    { name: 'a.jpg', size: 0 },
    { name: 'a.mpo', size: limit + 1 }
  ])
    assert.throws(() => prizeFile(file), invalid);
  const draft = { ...input, prizes: [{ name: '一', quantity: 1, photo: photo(1) }] };
  const controller = new AbortController();
  let writes = 0;
  for (const result of [
    [],
    [{ ...image(), kind: 'album' }],
    [{ ...image(), preview: 'https://example.invalid/image' }],
    null
  ]) {
    const upload = lotteryUploads(owner, () => ({
      async run() {
        if (!result) controller.abort();
        return result ?? [image()];
      }
    }));
    const writer = lotteryPublisher(
      owner,
      (d, s) => upload(d, s, undefined, now),
      missing,
      async () => {
        writes++;
        return submitted;
      }
    );
    await assert.rejects(writer.publish(owner, controller.signal, draft));
    assert.equal(writer.pending(), false);
  }
  assert.equal(writes, 0);
  assert.equal(storage.size, 0);
});

test('on a lost response check the original publication and never repeat an acknowledged write', async () => {
  const requests = [];
  const writer = lotteryPublisher(
    owner,
    prepare,
    async (path) => {
      assert.equal(path, 'lotteries/publication?requestId=' + requests[0].key + '&expectedViewer=' + owner);
      return { ...submitted, revision: 2 };
    },
    async (path, body, key) => {
      requests.push({ path, body, key });
      throw err('NETWORK_ERROR');
    }
  );
  await assert.rejects(writer.publish(owner, signal(), input), hasCode('NETWORK_ERROR'));
  assert.equal(writer.pending(), true);
  assert.equal(writer.receiptOnly(), false);
  assert.equal(requests[0].path, 'lotteries/create');
  assert.deepEqual(requests[0].body, { expectedViewer: owner, draft: fields() });
  assert.deepEqual([...storage.values()], [requests[0].key]);
  assert.equal((await writer.publish(owner, signal())).id, submitted.id);
  assert.equal((await writer.publish(owner, signal(), input)).id, submitted.id);
  assert.equal(requests.length, 1);
  assert.equal(writer.pending(), false);
  assert.equal(storage.size, 0);
});

test('absence after a lost response retries the immutable body and key, quota errors do not unlock it', async () => {
  const sends = [];
  let staged = 0;
  const writer = lotteryPublisher(
    owner,
    async (d) => {
      staged++;
      return prepare(d);
    },
    missing,
    async (path, body, key) => {
      sends.push({ body, key });
      if (sends.length === 1) return { id: 'invalid', revision: 1 };
      if (sends.length === 2) throw err('RATE_LIMITED');
      return submitted;
    }
  );
  const draft = structuredClone(input);
  await assert.rejects(writer.publish(owner, signal(), draft), hasCode('SERVICE_UNAVAILABLE'));
  draft.prizes[0].name = '改过';
  await assert.rejects(writer.publish(owner, signal(), draft), hasCode('RATE_LIMITED'));
  assert.ok(writer.pending());
  assert.equal(await writer.publish(owner, signal()), submitted);
  assert.equal(staged, 1);
  assert.equal(sends[0].body.draft.prizes[0].name, '同名');
  assert.deepEqual(sends, [sends[0], sends[0], sends[0]]);
});

test('authority can reject an expired schedule after a timeout, changing that draft rotates its key', async () => {
  const keys = [];
  const writer = lotteryPublisher(owner, prepare, missing, async (path, body, key) => {
    keys.push(key);
    if (keys.length === 1) throw err('NETWORK_ERROR');
    if (keys.length === 2) throw err('VALIDATION_ERROR', { drawAt: '时间已过' });
    return submitted;
  });
  await assert.rejects(writer.publish(owner, signal(), input));
  await assert.rejects(writer.publish(owner, signal()), invalid);
  assert.equal(writer.pending(), false);
  assert.equal(storage.size, 0);
  await writer.publish(owner, signal(), { ...input, drawDate: '2028-03-02T20:00' });
  assert.equal(keys[1], keys[0]);
  assert.notEqual(keys[1], keys[2]);
});

test('reload restores only an account-specific lookup, never submits a reconstructed draft or discloses the claim', async () => {
  const first = lotteryPublisher(owner, prepare, missing, async () => {
    throw err('NETWORK_ERROR');
  });
  await assert.rejects(first.publish(owner, signal(), input));
  assert.equal(storage.size, 1);
  assert.doesNotMatch(JSON.stringify([...storage]), /同名|私人说明|试试手气/);
  assert.equal(lotteryPublisher(id()).pending(), false);
  let found = false,
    writes = 0;
  const next = lotteryPublisher(
    owner,
    prepare,
    async () => (found ? submitted : missing()),
    async () => {
      writes++;
      return submitted;
    }
  );
  assert.equal(next.receiptOnly(), true);
  await assert.rejects(next.publish(id(), signal(), input), hasCode('SESSION_CHANGED'));
  await assert.rejects(next.publish(owner, signal(), input), hasCode('NOT_FOUND'));
  assert.equal(next.pending(), true);
  found = true;
  assert.equal(await next.publish(owner, signal()), submitted);
  assert.equal(writes, 0);
  assert.equal(storage.size, 0);
});

test('double click, account switch, and closing the page during a request cannot commit a second result', async () => {
  const ready = Promise.withResolvers(),
    wait = Promise.withResolvers();
  const controller = new AbortController();
  let writes = 0;
  const writer = lotteryPublisher(owner, prepare, missing, async () => {
    writes++;
    ready.resolve();
    return wait.promise;
  });
  const original = writer.publish(owner, controller.signal, input);
  await ready.promise;
  await assert.rejects(writer.publish(owner, signal(), input), hasCode('CONFLICT'));
  await assert.rejects(writer.publish(id(), signal(), input), hasCode('SESSION_CHANGED'));
  controller.abort();
  wait.resolve(submitted);
  await assert.rejects(original, { name: 'AbortError' });
  assert.equal(writes, 1);
  assert.equal(lotteryPublisher(owner).receiptOnly(), true);
});

test('replace the create path, notify readers and retain the original list history only', () => {
  let backs = 0;
  const events = [];
  const browser = {
    location: { href: 'https://example.invalid/lotteries' },
    history: {
      state: { astraList: id() },
      pushState(state, title, url) {
        this.state = state;
        browser.location.href = String(url);
      },
      replaceState(state, title, url) {
        this.state = state;
        browser.location.href = new URL(url, browser.location.href).href;
      },
      back() {
        backs++;
      }
    },
    dispatchEvent(event) {
      events.push(event.type);
    }
  };
  openDetail('/lotteries/new', browser);
  const { astraList, astraDetail } = browser.history.state;
  browser.history.state.other = 'private';
  openPublished(submitted.id, browser);
  assert.equal(new URL(browser.location.href).pathname, '/lotteries/' + submitted.id);
  assert.deepEqual(browser.history.state, { astraList, astraDetail });
  assert.deepEqual(events, ['astra:lotteries-changed']);
  closeDetail('/lotteries', browser);
  assert.equal(backs, 1);
  browser.history.state = {};
  openPublished(submitted.id, browser);
  closeDetail('/lotteries', browser);
  assert.equal(new URL(browser.location.href).pathname, '/lotteries');
  assert.equal(backs, 1);
});

test('C1 actual client retries just the interrupted file and posts only confirmed preview paths', async (t) => {
  const seen = [],
    posted = [],
    assets = new Map();
  const original = Object.getOwnPropertyDescriptor(globalThis, 'XMLHttpRequest');
  const fetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = fetch;
    if (original) Object.defineProperty(globalThis, 'XMLHttpRequest', original);
    else Reflect.deleteProperty(globalThis, 'XMLHttpRequest');
  });
  class Transport {
    upload = {};
    headers = new Headers();
    open(method, path) {
      this.path = path;
      this.method = method;
    }
    setRequestHeader(name, value) {
      this.headers.set(name, value);
    }
    send(file) {
      this.file = file;
      seen.push(this);
      if (seen.length === 14) {
        this.onerror();
        return;
      }
      const key = id(),
        base = '/api/astra/media/' + key + '/';
      const data = {
        ...image(key),
        original: base + 'original',
        thumbnail: base + 'thumbnail',
        width: 64,
        height: 64,
        frames: 1
      };
      assets.set(file, data.preview);
      this.status = 200;
      this.response = { ok: true, data };
      this.onload();
    }
  }
  Object.defineProperty(globalThis, 'XMLHttpRequest', { value: Transport, configurable: true });
  globalThis.fetch = async (path, request) => {
    posted.push({ path, method: request.method, body: JSON.parse(request.body) });
    return Response.json({ ok: true, data: submitted });
  };
  const draft = {
    ...input,
    drawDate: '2090-12-20T18:00',
    prizes: Array.from({ length: 20 }, (_, i) => ({ name: '奖品', quantity: 1, photo: photo(i) }))
  };
  const writer = lotteryPublisher(owner);
  await assert.rejects(writer.publish(owner, signal(), draft), hasCode('NETWORK_ERROR'));
  assert.equal(seen.length, 20);
  assert.equal(posted.length, 0);
  assert.equal(storage.size, 0);
  await writer.publish(owner, signal(), draft);
  assert.equal(seen.length, 21);
  assert.ok(
    seen.every(
      (req) =>
        req.method === 'POST' &&
        req.path === '/api/astra/media?kind=prize&ext=png' &&
        req.headers.get('X-Astra-Viewer') === owner
    )
  );
  assert.equal(seen[13].file, seen[20].file);
  assert.equal(seen[13].headers.get('X-Astra-Request-Id'), seen[20].headers.get('X-Astra-Request-Id'));
  assert.equal(new Set(seen.map((req) => req.headers.get('X-Astra-Request-Id'))).size, 20);
  assert.equal(posted.length, 1);
  assert.equal(posted[0].path, '/api/astra/lotteries/create');
  assert.equal(posted[0].method, 'POST');
  assert.equal(posted[0].body.expectedViewer, owner);
  assert.deepEqual(
    posted[0].body.draft.prizes.map((p) => p.imageUrl),
    draft.prizes.map((p) => assets.get(p.photo.file))
  );
  assert.doesNotMatch(JSON.stringify(posted), /blob:|data:|photo-/);
});
