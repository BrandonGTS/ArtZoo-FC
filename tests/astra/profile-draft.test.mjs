import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GAME_SERVER_REGIONS } from '@artzoo/domain';
import { AccountApiError } from '../../apps/web/components/account/api.ts';
import { JOBS } from '../../apps/web/components/members/job-catalog.ts';
import { decodeAvatar } from '../../apps/web/components/members/avatar-source.ts';
import {
  initialCrop,
  panCrop,
  zoomCrop,
  cropPixels,
  cropFrame
} from '../../apps/web/components/members/avatar-crop.ts';
import { coverView, moveCover } from '../../apps/web/app/preview/profile/cover-crop.ts';
import {
  avatarUpload,
  coverPosition,
  editFailure,
  objectPosition,
  prepareProfile,
  readProfileImage
} from '../../apps/web/app/preview/profile/profile-draft.ts';

const game = GAME_SERVER_REGIONS[0];
const initial = {
  id: crypto.randomUUID(),
  membership: '正式成员',
  name: '旧昵称',
  version: 5,
  bio: '',
  jobs: [],
  location: [game.region, game.servers[0]],
  avatar: '/artzoo/icons/user-round.svg',
  cover: '/artzoo/preview/profile/bay.webp'
};
const prepare = (draft, image, previous, signal = new AbortController().signal) =>
  prepareProfile(initial, draft, image, previous, signal);
const badField = (key) => (e) => !!e.fieldErrors?.[key];

test('a profile draft uses normalized Unicode text, every job in the catalog and the opening version', async () => {
  const jobs = JOBS.map((job) => job.name);
  assert.equal(jobs.length, 21);
  const draft = {
    ...initial,
    id: crypto.randomUUID(),
    version: 100,
    name: ' 角色名 ',
    jobs: [...jobs, ...jobs],
    bio: ' ' + '🦉'.repeat(1000) + ' ',
    avatar: 'data:image/png,not-a-source',
    cover: 'blob:preview',
    role: 'ADMIN'
  };
  const { next, attempt } = await prepare(draft);
  assert.deepEqual(next, { ...initial, name: '角色名', bio: '🦉'.repeat(1000), jobs });
  assert.equal(attempt.key.includes('data:image'), false);
  assert.equal(attempt.key.includes('blob:'), false);
  assert.equal((await prepare({ ...draft, bio: '   ' })).next.bio, '');
});

test('invalid names, worlds, bio, jobs and missing versions fail before any upload', async () => {
  let sent = 0;
  const upload = {
    run: async () => {
      sent++;
      return [];
    }
  };
  for (const [change, field] of [
    [{ name: ' ' }, 'displayName'],
    [{ name: '人'.repeat(31) }, 'displayName'],
    [{ location: [game.region, 'unknown'] }, 'gameLocation'],
    [{ bio: '🦉'.repeat(1001) }, 'bio'],
    [{ bio: 'test\u202e' }, 'bio'],
    [{ jobs: ['不在列表'] }, 'jobs']
  ])
    await assert.rejects(prepare({ ...initial, ...change }, upload), badField(field));
  await assert.rejects(
    prepareProfile(
      { ...initial, version: undefined },
      initial,
      upload,
      undefined,
      new AbortController().signal
    ),
    badField('revision')
  );
  assert.equal(sent, 0);
});

test('duplicate names focus the name field, only an unscoped write conflict requires a refresh', () => {
  const duplicate = new AccountApiError({
    code: 'CONFLICT',
    message: '同名',
    fieldErrors: { displayName: '同名' }
  });
  assert.deepEqual(editFailure(duplicate, true), { message: '同名', field: 'displayName', conflict: false });
  const version = new AccountApiError({ code: 'CONFLICT', message: '已更新' });
  assert.equal(editFailure(version, true).conflict, true);
  assert.equal(editFailure(version, false).conflict, false);
  assert.equal(editFailure(new Error('private'), true).message.includes('private'), false);
});

test('the center is the default and a reposition sends only the cover and its two integer percentages', async () => {
  assert.deepEqual(coverPosition(), { coverX: 50, coverY: 50 });
  assert.equal(objectPosition(initial), '50% 50%');
  const position = { coverX: 0, coverY: 100 };
  const { next, attempt } = await prepare(position);
  assert.deepEqual(next, { ...position, cover: initial.cover, version: initial.version });
  assert.equal(objectPosition(next), '0% 100%');
  const retry = await prepare(position, undefined, attempt);
  assert.equal(retry.attempt.requestId, attempt.requestId);
  const move = await prepare({ ...position, coverX: 1 }, undefined, attempt);
  assert.notEqual(move.attempt.requestId, attempt.requestId);
  for (const invalid of [-1, 101, NaN, 3.5])
    await assert.rejects(prepare({ coverX: invalid, coverY: 35 }), badField('cover'));
});

test('cover positioning follows the visible banner on resize and cannot pan into blank space', () => {
  const wide = { width: 3000, height: 1800, ratio: 3 };
  const narrow = { ...wide, ratio: 1.25 };
  const draft = { coverX: 20, coverY: 25, zoom: 1 };
  assert.deepEqual(cropFrame(wide, 1), { width: 3000, height: 1000 });
  assert.deepEqual(coverView(wide, draft), { x: 0, y: 200, zoom: 1 });
  assert.deepEqual(coverView(narrow, draft), { x: 150, y: 0, zoom: 1 });
  const drag = moveCover(wide, draft, (v) => panCrop(wide, v, -100, -60, 600, 200));
  assert.deepEqual(coverView(wide, drag), { x: 0, y: 500, zoom: 1 });
  assert.deepEqual(coverView(narrow, drag), { x: 150, y: 0, zoom: 1 });
  const edge = moveCover(narrow, drag, (v) => panCrop(narrow, v, 3000, -6000, 300, 240));
  assert.deepEqual(coverView(narrow, edge), { x: 0, y: 0, zoom: 1 });
});

test('cover zoom keeps both axes anchored and constrains a wide crop to the original image', () => {
  const bounds = { width: 3000, height: 1800, ratio: 3 };
  const draft = { coverX: 50, coverY: 25, zoom: 1 };
  const view = moveCover(bounds, draft, (v) => zoomCrop(bounds, v, 2, 0.25, 0.75));
  assert.deepEqual(cropFrame(bounds, view.zoom), { width: 1500, height: 500 });
  assert.deepEqual(coverView(bounds, view), { x: 375, y: 575, zoom: 2 });
  const scroll = moveCover(bounds, view, (v) => zoomCrop(bounds, v, 99));
  assert.equal(scroll.zoom, 4);
  const end = moveCover(bounds, scroll, (v) => panCrop(bounds, v, -6000, -6000, 600, 200));
  assert.deepEqual(coverView(bounds, end), { x: 2250, y: 1550, zoom: 4 });
  const reset = moveCover(bounds, end, (v) => zoomCrop(bounds, v, -2));
  assert.deepEqual(coverView(bounds, reset), { x: 0, y: 800, zoom: 1 });
});

test('a new cover uses only its preview url, never the local preview, thumbnail or original', async () => {
  const preview = '/api/astra/media/' + crypto.randomUUID() + '/preview';
  const position = { ...coverPosition(), coverX: 71, coverY: 14 };
  const upload = {
    run: async (owner, { signal }) => {
      assert.equal(owner, initial.id);
      assert.equal(signal.aborted, false);
      return [{ preview, original: 'original', thumbnail: 'thumbnail' }];
    }
  };
  const { next } = await prepare(position, upload);
  assert.deepEqual(next, { ...position, cover: preview, version: 5 });
  assert.equal(objectPosition(next), '71% 14%');
});

test('avatar submission sends the unmodified File and the same oriented source rectangle as the canvas', async (t) => {
  const requests = [];
  class Xhr {
    upload = {};
    headers = new Headers();
    open(method, url) {
      this.url = new URL(url, 'https://astra.invalid');
    }
    setRequestHeader(key, value) {
      this.headers.set(key, value);
    }
    send(file) {
      this.body = file;
      requests.push(this);
    }
  }
  globalThis.XMLHttpRequest = Xhr;
  t.after(() => {
    delete globalThis.XMLHttpRequest;
  });
  const file = new File(['original'], '头像.jpg', { type: 'image/jpeg' });
  const bitmap = { width: 601, height: 1031 };
  const view = panCrop(bitmap, zoomCrop(bitmap, initialCrop(bitmap), 1.75), -9, 18, 240, 240);
  const { left, top, side } = cropPixels(bitmap, view);
  const upload = avatarUpload(initial.id, file, bitmap, view);
  const pending = prepare(initial, upload);
  assert.equal(requests[0].body, file);
  assert.deepEqual(Object.fromEntries(requests[0].url.searchParams), {
    kind: 'avatar',
    ext: 'jpg',
    left: String(left),
    top: String(top),
    size: String(side)
  });
  requests[0].onerror();
  await assert.rejects(pending, (e) => e.detail.code === 'NETWORK_ERROR');
  const retry = prepare(initial, upload);
  const imageKey = requests[0].headers.get('X-Astra-Request-Id');
  assert.equal(requests[1].headers.get('X-Astra-Request-Id'), imageKey);
  const id = crypto.randomUUID(),
    base = '/api/astra/media/' + id + '/';
  const data = {
    id,
    kind: 'avatar',
    preview: base + 'preview',
    thumbnail: base + 'thumbnail',
    original: base + 'original',
    ...bitmap,
    frames: 1
  };
  requests[1].status = 200;
  requests[1].response = { ok: true, data };
  requests[1].onload();
  const { next, attempt } = await retry;
  assert.deepEqual(next, { ...initial, avatar: data.preview });
  assert.notEqual(attempt.requestId, imageKey);
  assert.equal((await prepare(initial, upload, attempt)).attempt.requestId, attempt.requestId);
  assert.notEqual(
    (await prepare({ ...initial, bio: '新的内容' }, upload, attempt)).attempt.requestId,
    attempt.requestId
  );
  assert.equal(requests.length, 2);
  await assert.rejects(
    prepareProfile(
      { ...initial, id: crypto.randomUUID() },
      initial,
      upload,
      attempt,
      new AbortController().signal
    ),
    (e) => e.detail.code === 'SESSION_CHANGED'
  );
});

test('cancel before or during upload prevents the profile mutation from being prepared', async () => {
  const controller = new AbortController();
  const upload = {
    run: async () => {
      controller.abort();
      return [{ preview: 'unused' }];
    }
  };
  await assert.rejects(prepare(initial, upload, undefined, controller.signal), { name: 'AbortError' });
  await assert.rejects(prepare(initial, undefined, undefined, controller.signal), { name: 'AbortError' });
});

test('the profile decoder permits 10 MiB with orientation correction and keeps the legacy limit', async (t) => {
  const png = Uint8Array.from([
    137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 2, 8, 6, 0, 0, 0, 0, 0,
    0, 0
  ]);
  const source = new File([png], 'avatar.PNG');
  const mib = 1024 * 1024;
  Object.defineProperty(source, 'size', { value: 10 * mib });
  const bitmap = { width: 2, height: 1, close() {} };
  globalThis.createImageBitmap = async (file, options) => {
    assert.equal(file, source);
    assert.equal(options.imageOrientation, 'from-image');
    return bitmap;
  };
  t.after(() => {
    delete globalThis.createImageBitmap;
  });
  await assert.rejects(decodeAvatar(source), /10 MB/);
  assert.equal(await readProfileImage(source), bitmap);
  await assert.rejects(readProfileImage(new File([png], 'avatar.gif')), /静态/);
  const oversized = Object.defineProperty(new File([png], 'cover.png'), 'size', { value: 10 * mib + 1 });
  await assert.rejects(readProfileImage(oversized), /10 MiB/);
});
