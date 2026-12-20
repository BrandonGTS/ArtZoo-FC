import assert from 'node:assert/strict';
import { test, afterEach } from 'node:test';
import { errorDetail } from '../../apps/web/components/account/api.ts';
import { sessionInvalid } from '../../apps/web/app/preview/client.ts';
import {
  albumDraft,
  photoStep,
  profilePhotosPath,
  readProfilePhotos
} from '../../apps/web/app/preview/album/album-viewer-client.ts';

const original = {
  fetch: globalThis.fetch,
  window: globalThis.window,
  XMLHttpRequest: globalThis.XMLHttpRequest
};
afterEach(() => {
  for (const [name, value] of Object.entries(original)) {
    if (value === undefined) delete globalThis[name];
    else globalThis[name] = value;
  }
});
const uuid = () => crypto.randomUUID();
const member = uuid();
const ok = (data) => Response.json({ ok: true, data });
const options = () => ({ signal: new AbortController().signal, onProgress: () => {} });
const validError = (e) => errorDetail(e).code === 'VALIDATION_ERROR';
const invalid = (e) => errorDetail(e).code === 'SERVICE_UNAVAILABLE';
const file = (name) => ({ name, data: new File(['photo'], name, { type: 'image/jpeg' }) });
const row = (position) => {
  const base = '/api/astra/media/' + uuid() + '/';
  return {
    id: uuid(),
    uploader: member,
    position,
    albumId: uuid(),
    albumName: '相册',
    name: '照片.jpg',
    url: base + 'preview',
    thumbnail: base + 'thumbnail',
    canDelete: true,
    canModerate: false
  };
};
const items = Array.from({ length: 25 }, (_, i) => row(i + 1));
const photos = (page) => ({
  page,
  total: 25,
  totalPages: 3,
  items: items.slice((page - 1) * 12, page * 12),
  missing: false
});

test('global navigation crosses every 24-photo and 12-photo boundary without skipping or wrapping', () => {
  for (const [size, total] of [
    [24, 120],
    [12, 25],
    [24, 1],
    [12, 12],
    [24, 1308]
  ]) {
    let slide = { page: 1, index: 0 };
    const source = [];
    while (slide) {
      source.push((slide.page - 1) * size + slide.index + 1);
      slide = photoStep(slide.page, size, total, slide.index + 1);
    }
    assert.deepEqual(
      source,
      Array.from({ length: total }, (_, i) => i + 1)
    );
    slide = { page: Math.ceil(total / size), index: (total - 1) % size };
    while (slide) {
      assert.equal((slide.page - 1) * size + slide.index + 1, source.pop());
      slide = photoStep(slide.page, size, total, slide.index - 1);
    }
    assert.equal(source.length, 0);
  }
  assert.deepEqual(photoStep(1, 24, 120, 24), { page: 2, index: 0 });
  assert.deepEqual(photoStep(2, 24, 120, -1), { page: 1, index: 23 });
  for (const args of [
    [1, 24, 0, 0],
    [0, 24, 120, 0],
    [1, 0, 120, 0],
    [2, 24, 120, -2],
    [1.5, 24, 120, 0]
  ])
    assert.equal(photoStep(...args), null);
});

test('the member query encodes both ids, and the server may return the page containing a selected photo', async () => {
  const target = items[23].id;
  const path = profilePhotosPath(member, 1, target);
  let captured;
  globalThis.fetch = async (path, init) => {
    captured = [path, init.method, init.credentials, init.cache];
    return ok(photos(2));
  };
  assert.deepEqual(await readProfilePhotos(path, options().signal), photos(2));
  assert.deepEqual(captured, [
    '/api/astra/albums/profile?memberId=' + member + '&page=1&locate=' + target,
    'GET',
    'same-origin',
    'no-store'
  ]);
  const q = new URLSearchParams(profilePhotosPath('x&y=z', 1, '?a=1').split('?')[1]);
  assert.deepEqual(Object.fromEntries(q), { memberId: 'x&y=z', page: '1', locate: '?a=1' });
  globalThis.fetch = async () => ok(photos(3));
  assert.equal(
    (await readProfilePhotos(profilePhotosPath(member, 3), options().signal)).items[0].position,
    25
  );
});

test('member pages distinguish removal from a malformed response, different uploader, or expired request', async () => {
  const path = profilePhotosPath(member, 1, uuid());
  globalThis.fetch = async () => ok({ ...photos(1), missing: true });
  assert.equal((await readProfilePhotos(path, options().signal)).missing, true);
  globalThis.fetch = async () => ok(photos(1));
  await assert.rejects(readProfilePhotos(path, options().signal), invalid);
  const first = photos(1);
  for (const bad of [
    { ...first, totalPages: 2 },
    { ...first, items: items.slice(0, 13) },
    { ...first, items: items.slice(0, 10) },
    { ...first, items: [{ ...items[0], uploader: uuid() }, ...first.items.slice(1)] },
    { ...first, items: [{ ...items[0], position: 99 }, ...first.items.slice(1)] },
    { ...first, items: [{ ...items[0], id: items[1].id }, ...first.items.slice(1)] }
  ]) {
    globalThis.fetch = async () => ok(bad);
    await assert.rejects(readProfilePhotos(profilePhotosPath(member, 1), options().signal), invalid);
  }
  const stale = new AbortController();
  globalThis.fetch = async () => {
    stale.abort();
    return ok(first);
  };
  await assert.rejects(readProfilePhotos(profilePhotosPath(member, 1), stale.signal), { name: 'AbortError' });
});

test('private photos signal lost access and a transport error stays retryable', async () => {
  globalThis.window = new EventTarget();
  let invalidated = 0;
  window.addEventListener(sessionInvalid, () => invalidated++);
  const path = profilePhotosPath(member, 1);
  globalThis.fetch = async () => {
    throw new Error('offline');
  };
  await assert.rejects(
    readProfilePhotos(path, options().signal),
    (e) => errorDetail(e).code === 'NETWORK_ERROR'
  );
  globalThis.fetch = async () =>
    Response.json({ ok: false, error: { code: 'FORBIDDEN', message: '无权访问。' } }, { status: 403 });
  await assert.rejects(readProfilePhotos(path, options().signal), (e) => errorDetail(e).code === 'FORBIDDEN');
  assert.equal(invalidated, 1);
});

test('upload validates the owner, count and 180-character names before starting a batch', async () => {
  const files = [];
  const stage = albumDraft(member, (owner, input, kind) => {
    files.push({ owner, input, kind });
    return { run: async () => input.map(() => ({ preview: '/preview' })) };
  });
  await assert.rejects(stage(uuid(), [file('a.jpg')], 1, options()), validError);
  for (const picks of [
    [],
    [file('')],
    [file(' a\u0000.jpg')],
    [file('月'.repeat(177) + '.jpg')],
    Array(11).fill(file('a.jpg'))
  ])
    await assert.rejects(stage(member, picks, 1, options()), validError);
  assert.equal(files.length, 0);
  const name = '🌙'.repeat(176) + '.png';
  const blob = new Blob(['edited'], { type: 'image/png' });
  const draft = await stage(member, [{ name: ' ' + name + ' ', data: blob }], 1, options());
  assert.equal(files[0].owner, member);
  assert.equal(files[0].kind, 'album');
  assert.equal(files[0].input[0].name, name);
  assert.deepEqual(draft.photos, [{ name, url: '/preview' }]);
});

test('an unchanged submission reuses receipts, a version conflict reuses media, and edits re-upload', async () => {
  const calls = [];
  const stage = albumDraft(member, (_owner, input) => {
    const results = input.map(() => ({ preview: '/api/astra/media/' + uuid() + '/preview' }));
    calls.push(input);
    return { run: async () => results };
  });
  const first = file('第一张.jpg'),
    second = file('第二张.jpg');
  const saved = await stage(member, [first, second], 1, options());
  assert.deepEqual(await stage(member, [{ ...first }, { ...second }], 1, options()), saved);
  const confirmed = await stage(member, [first, second], 2, options());
  assert.equal(calls.length, 1);
  assert.deepEqual(confirmed.photos, saved.photos);
  assert.notEqual(confirmed.requestId, saved.requestId);
  const edited = await stage(member, [first, file('第二张.jpg')], 2, options());
  assert.equal(calls.length, 2);
  assert.notEqual(edited.requestId, confirmed.requestId);
  assert.deepEqual(
    edited.photos.map((p) => p.name),
    [first.name, second.name]
  );
});

test('partial transfer retries only the missing upload and preserves byte and confirmation progress', async () => {
  const sent = [];
  globalThis.XMLHttpRequest = class {
    upload = {};
    headers = new Headers();
    open(method, url) {
      this.method = method;
      this.url = url;
    }
    setRequestHeader(name, value) {
      this.headers.set(name, value);
    }
    send(file) {
      sent.push([file.name, this.url, this.headers.get('X-Astra-Request-Id')]);
      this.upload.onprogress({ loaded: file.size });
      if (sent.length === 2) {
        this.onerror();
        return;
      }
      const id = uuid(),
        base = '/api/astra/media/' + id + '/';
      this.status = 200;
      this.response = {
        ok: true,
        data: {
          id,
          kind: 'album',
          preview: base + 'preview',
          thumbnail: base + 'thumbnail',
          original: base + 'original',
          width: 100,
          height: 100,
          frames: 1
        }
      };
      this.onload();
    }
  };
  const stage = albumDraft(member);
  const files = [file('one.jpg'), file('two.jpg')];
  await assert.rejects(stage(member, files, 1, options()), (e) => errorDetail(e).code === 'NETWORK_ERROR');
  const progress = [];
  const ready = await stage(member, files, 1, { ...options(), onProgress: (p) => progress.push(p) });
  assert.equal(sent.length, 3);
  assert.deepEqual(sent[1], sent[2]);
  assert.equal(sent[2][1], '/api/astra/media?kind=album&ext=jpg');
  assert.equal(progress[0].completed, 1);
  assert.equal(progress.at(-1).completed, 2);
  assert.equal(progress.at(-1).loaded, progress.at(-1).total);
  assert.ok(ready.photos.every((photo) => photo.url.endsWith('/preview')));
});

test('an abandoned upload cannot produce a save payload even after a delayed success', async () => {
  const stop = new AbortController();
  const stage = albumDraft(member, () => ({
    run: async () => {
      stop.abort();
      return [{ preview: '/unused' }];
    }
  }));
  await assert.rejects(stage(member, [file('one.jpg')], 1, { ...options(), signal: stop.signal }), {
    name: 'AbortError'
  });
});
