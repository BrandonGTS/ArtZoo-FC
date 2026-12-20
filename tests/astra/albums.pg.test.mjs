import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { conflict } from '../../apps/web/server/astra/contract.ts';
import { readImage, upload } from '../../apps/web/server/astra/media/http.ts';
import { endpoints } from '../../apps/web/server/astra/routes.ts';
import { appOrigin, dataOf, member, request } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import { imageSample } from '../fixtures/astra-images.mjs';

const base = fileURLToPath(new URL('../../.local/astra', import.meta.url));
const categories = ['活动', '摄影', '日常', '线下'];
let isolated, db, workspace, author, friend, other, admin, owner;
let sequence = 0;
before(async () => {
  await mkdir(base, { recursive: true, mode: 0o700 });
  workspace = await mkdtemp(join(base, 'albums-pg-'));
  process.env.ASTRA_MEDIA_ROOT = workspace;
  process.env.ASTRA_MEDIA_TOTAL_BYTES = '10000000000';
  process.env.ASTRA_MEDIA_DAY_BYTES = '2000000000';
  isolated = await createAstraDatabase();
  db = isolated.db;
  author = await member(db);
  friend = await member(db, { membership: 'FRIEND' });
  other = await member(db);
  admin = await member(db, { membership: 'FRIEND', role: 'ADMIN' });
  owner = await member(db, { role: 'SUPER_ADMIN' });
});
after(async () => {
  try {
    await isolated?.close();
  } finally {
    delete process.env.ASTRA_MEDIA_ROOT;
    delete process.env.ASTRA_MEDIA_TOTAL_BYTES;
    delete process.env.ASTRA_MEDIA_DAY_BYTES;
    if (workspace) {
      assert.equal(dirname(workspace), base);
      await rm(workspace, { recursive: true, force: true });
    }
  }
});

const get = async (user, path, query = {}, status = 200) =>
  dataOf(await request(path, { cookie: user?.cookie, query }), status);
const list = (user, query, status) => get(user, 'albums', query, status);
const detail = (user, id, status) => get(user, 'albums/detail', { id }, status);
const photos = (user, id, query = {}, status) => get(user, 'albums/photos', { id, ...query }, status);
const profile = (user, memberId, query = {}, status) =>
  get(user, 'albums/profile', { memberId, ...query }, status);
const featured = (user) => get(user, 'albums/featured');
const send = (user, path, body, registry) =>
  request('albums/' + path, { cookie: user?.cookie, body, registry });
const write = async (user, path, body, status = 200) => dataOf(await send(user, path, body), status);
const fields = ({ id, version }) => ({ id, version });
const draft = (patch = {}) => ({
  name: '纪念相册' + ++sequence,
  description: '相册说明',
  category: '摄影',
  visibility: 'PUBLIC',
  uploadMode: 'creator',
  uploadsClosed: false,
  ...patch
});
const create = (user, patch, status) => write(user, 'create', draft(patch), status);
const edit = (user, album, patch, status) =>
  write(user, 'edit', { ...fields(album), ...draft(patch) }, status);
const remove = (user, album, patch = {}, status) =>
  write(user, 'remove', { ...fields(album), intent: 'delete', ...patch }, status);
const cover = (user, album, photoId, status) => write(user, 'cover', { ...fields(album), photoId }, status);
const attach = (user, album, parts, status) =>
  write(
    user,
    'upload',
    {
      ...fields(album),
      photos: parts.map((part, i) => ({ name: '照片' + (i + 1) + '.png', url: part.preview }))
    },
    status
  );
const pick = (user, version, albumId, photoId, action = 'add', status) =>
  write(user, 'feature', { version, albumId, photoId, action }, status);
const ids = (rows) => rows.map((row) => row.id);

async function image(user, kind = 'album') {
  return dataOf(
    await upload(
      new Request(appOrigin + '/api/astra/media?kind=' + kind + '&ext=png', {
        method: 'POST',
        headers: {
          origin: appOrigin,
          cookie: user.cookie,
          'content-type': 'application/octet-stream',
          'x-artzoo-request': '1',
          'x-astra-request-id': randomUUID()
        },
        body: await imageSample()
      })
    )
  );
}

async function access(file, user, preview, original) {
  for (const variant of ['thumbnail', 'preview', 'original']) {
    const response = await readImage(
      new Request(new URL(file[variant], appOrigin), {
        headers: user ? { cookie: user.cookie } : {}
      }),
      { params: Promise.resolve({ id: file.id, variant }) }
    );
    assert.equal(response.status, variant === 'original' ? original : preview);
    assert.match(response.headers.get('cache-control'), /no-store/);
    if (response.ok) assert.ok((await response.arrayBuffer()).byteLength > 0);
  }
}

test('四类目录按可见范围与名称筛选，游客不见成员册和账号，亲友能创建', async () => {
  assert.deepEqual(await list(null), { items: [], total: 0, totalPages: 0, page: 1 });
  assert.deepEqual(await featured(), { items: [], version: 0 });
  await create(null, {}, 401);
  for (const [index, category] of categories.entries()) {
    const actor = index % 2 ? author : friend;
    const name = '分类相册' + index + '%_';
    const input = draft({ name, category, requestId: randomUUID() });
    const item = await write(actor, 'create', input);
    assert.equal(item.version, 1);
    assert.deepEqual(await write(actor, 'create', input), item);
    const result = await list(null, { category, q: name });
    assert.deepEqual(ids(result.items), [item.id]);
    assert.equal(result.items[0].category, category);
    assert.equal(result.items[0].count, 0);
    assert.equal(result.items[0].coverPhotoId, null);
    assert.ok(!Object.hasOwn(result.items[0], 'creatorId'));
    const preview = await detail(null, item.id);
    assert.ok(!Object.hasOwn(preview, 'creatorId') && !preview.canEdit && !preview.canUpload);
    const mine = await detail(actor, item.id);
    assert.equal(mine.creatorId, actor.account.id);
    assert.ok(mine.canEdit && mine.canUpload && mine.canDelete && !mine.canModerate);
  }
  const hidden = await create(friend, { visibility: 'MEMBERS', name: '只有登录者' });
  assert.equal((await list(null, { q: '只有登录者' })).total, 0);
  assert.equal((await list(author, { q: '只有登录者' })).total, 1);
  assert.equal((await list(friend, { publicOnly: 1 })).total, 0);
  await detail(null, hidden.id, 404);
  await photos(null, hidden.id, {}, 404);
  await profile(null, friend.account.id, {}, 401);
  for (const user of [author, other, friend, admin, owner])
    assert.equal((await detail(user, hidden.id)).id, hidden.id);
  assert.deepEqual(await get(friend, 'albums/linkable'), { items: [] });
  await create(friend, { uploadMode: 'activity', activityId: randomUUID() }, 403);
  await edit(friend, hidden, { uploadMode: 'activity', activityId: randomUUID() }, 403);
  assert.equal((await detail(friend, hidden.id)).version, 1);
});

test('名称说明和分类有边界，创建者之外不得代改，过期版本不得覆盖', async () => {
  for (const patch of [
    { name: ' ' },
    { name: '册'.repeat(101) },
    { description: '图'.repeat(2001) },
    { category: '其他' },
    { visibility: 'ALL' },
    { uploadMode: 'unknown' },
    { uploadsClosed: 'false' }
  ])
    await create(other, patch, 400);
  const album = await create(other, { name: '名'.repeat(100), description: '文'.repeat(2000) });
  for (const user of [author, admin, owner]) await edit(user, album, { name: '替换名称' }, 403);
  await edit(null, album, {}, 401);
  const updates = ['相册一', '相册二'].map((name) => draft({ ...album, name }));
  const outcomes = await Promise.all(updates.map((input) => send(other, 'edit', input)));
  assert.deepEqual(outcomes.map((r) => r.status).sort(), [200, 409]);
  const i = outcomes.findIndex((r) => r.status === 200);
  assert.deepEqual(await dataOf(outcomes[i]), { id: album.id, version: 2 });
  const current = await detail(author, album.id);
  assert.equal(current.name, updates[i].name);
  assert.equal(current.creatorId, other.account.id);
  assert.equal(current.version, 2);
  await edit(other, album, { name: '过时草稿' }, 409);
  for (const query of [{ page: 0 }, { page: 1.5 }, { category: '其他' }]) await list(null, query, 400);
  await detail(null, randomUUID(), 404);
});

test('共同上传后公开派生图，原图只给上传者。收窄与撤下精选同事务完成，重新公开不恢复精选', async () => {
  const info = { name: '协作纪念册', uploadMode: 'community' };
  const hidden = { ...info, visibility: 'MEMBERS' };
  const item = await create(author, hidden);
  const file = await image(friend);
  await access(file, null, 404, 404);
  await access(file, author, 404, 404);
  const uploaded = await attach(friend, item, [file]);
  const {
    id,
    photoIds: [photoId]
  } = uploaded;
  const initial = await featured();
  await pick(admin, initial.version, id, photoId, 'add', 403);
  await access(file, null, 404, 404);
  for (const actor of [author, admin, owner, other]) await access(file, actor, 200, 404);
  await access(file, friend, 200, 200);
  assert.equal((await list(friend, { q: info.name, publicOnly: 1 })).total, 0);
  const visible = await edit(author, uploaded, info);
  await access(file, null, 200, 404);
  const publicList = await list(null, { q: info.name, publicOnly: 1 });
  assert.deepEqual(ids(publicList.items), [id]);
  const exposed = (await photos(null, id)).items[0];
  assert.equal(exposed.id, photoId);
  assert.equal(exposed.url, file.preview);
  assert.equal(exposed.thumbnail, file.thumbnail);
  assert.ok(!exposed.canDelete && !exposed.canModerate);
  for (const key of ['uploader', 'uploaderId', 'original', 'mediaId'])
    assert.ok(!Object.hasOwn(exposed, key));
  const uploader = (await photos(friend, id)).items[0];
  assert.equal(uploader.uploader, friend.account.id);
  assert.ok(uploader.canDelete && !uploader.canModerate);
  assert.ok(!(await photos(author, id)).items[0].canDelete);
  assert.ok((await photos(admin, id)).items[0].canModerate);
  for (const actor of [author, friend]) await pick(actor, initial.version, id, photoId, 'add', 403);
  await pick(null, initial.version, id, photoId, 'add', 401);
  const added = await pick(admin, initial.version, id, photoId);
  const board = await featured();
  assert.equal(added.version, initial.version + 1);
  assert.equal(board.version, added.version);
  assert.deepEqual(
    board.items.find((x) => x.photoId === photoId),
    {
      albumId: id,
      photoId,
      name: info.name,
      caption: '照片1.png',
      count: 1,
      artwork: file.preview,
      thumbnail: file.thumbnail,
      key: id + ':' + photoId
    }
  );
  assert.equal((await detail(author, id)).version, visible.version);
  const path = 'albums/edit',
    api = endpoints[path];
  const input = draft({ ...visible, ...hidden, requestId: randomUUID() });
  let staged = false;
  const registry = {
    [path]: {
      ...api,
      async run(tx, ctx) {
        await api.run(tx, ctx);
        const ref = await tx.mediaUse.findFirstOrThrow({
          where: { mediaId: file.id, targetId: photoId, subject: 'album-photo' }
        });
        staged =
          ref.audience === 'SIGNED' &&
          !ref.original &&
          !(await tx.featuredPhoto.count({ where: { photoId } }));
        conflict();
      }
    }
  };
  await dataOf(await send(author, 'edit', input, registry), 409);
  assert.ok(staged);
  assert.deepEqual(await featured(), board);
  assert.equal((await detail(null, id)).version, visible.version);
  await access(file, null, 200, 404);
  const restricted = await write(author, 'edit', input);
  assert.equal(restricted.version, visible.version + 1);
  const withdrawn = await featured();
  assert.equal(withdrawn.version, board.version + 1);
  assert.ok(!withdrawn.items.some((x) => x.photoId === photoId));
  assert.equal((await list(null, { q: info.name })).total, 0);
  await detail(null, id, 404);
  await photos(null, id, { locate: photoId }, 404);
  await access(file, null, 404, 404);
  await access(file, other, 200, 404);
  await access(file, friend, 200, 200);
  assert.ok(
    (await profile(other, friend.account.id, { locate: photoId })).items.some((x) => x.id === photoId)
  );
  const again = await edit(author, restricted, info);
  await access(file, null, 200, 404);
  assert.deepEqual(await featured(), withdrawn);
  await remove(friend, again, { photoIds: [photoId] });
  await access(file, friend, 404, 404);
  await access(file, null, 404, 404);
  assert.ok((await profile(other, friend.account.id, { locate: photoId })).missing);
  assert.equal((await list(null, { q: info.name, publicOnly: 1 })).total, 0);
  assert.equal(await db.mediaUse.count({ where: { mediaId: file.id } }), 0);
  const released = await db.mediaAsset.findUniqueOrThrow({ where: { id: file.id } });
  assert.ok(released.releasedAt && released.expiresAt);
});

test('仅创建者可更改上传设置及封面，旧版本和暂停期间均不能补写', async () => {
  const item = await create(author);
  const file = await image(friend);
  assert.ok((await detail(author, item.id)).canUpload);
  for (const actor of [friend, admin, owner]) {
    assert.ok(!(await detail(actor, item.id)).canUpload);
    await attach(actor, item, [file], 403);
  }
  await attach(null, item, [file], 401);
  const patch = { uploadMode: 'community' };
  const open = await edit(author, item, patch);
  assert.ok((await detail(friend, item.id)).canUpload);
  const closed = await edit(author, open, { ...patch, uploadsClosed: true });
  await attach(friend, open, [file], 403);
  for (const actor of [friend, author, admin]) {
    assert.ok(!(await detail(actor, item.id)).canUpload);
    await attach(actor, closed, [file], 403);
  }
  assert.equal((await photos(author, item.id)).total, 0);
  const active = await edit(author, closed, patch);
  await attach(friend, open, [file], 409);
  const files = [file, await image(friend)];
  const batch = await attach(friend, active, files);
  const selected = batch.photoIds[1];
  for (const actor of [friend, admin, owner]) {
    assert.ok(!(await detail(actor, batch.id)).canSetCover);
    await cover(actor, batch, selected, 403);
  }
  await cover(author, active, selected, 409);
  await cover(author, batch, randomUUID(), 404);
  const updated = await cover(author, batch, selected);
  const current = await detail(author, item.id);
  assert.ok(current.canSetCover && current.hasContributors && !current.canDelete);
  assert.equal(current.version, updated.version);
  assert.equal(current.coverPhotoId, selected);
  assert.equal(current.coverUrl, files[1].thumbnail);
});

test('一次最多十张，批次内重复、错误用途及混入他人暂存图片均不留下部分引用', async () => {
  const user = await member(db);
  const album = await create(user);
  const parts = [];
  for (let i = 0; i < 10; i++) parts.push(await image(user));
  await attach(user, album, [], 400);
  await attach(user, album, [...parts, await image(user)], 400);
  await attach(user, album, [parts[0], parts[0]], 400);
  await attach(user, album, [parts[0], await image(user, 'daily')], 403);
  await attach(user, album, [parts[0], await image(friend)], 403);
  for (const name of [' ', '照'.repeat(181), '../跨目录.png', '错\\名.png', '坏\n名.png', '图\u202e片.png'])
    await write(user, 'upload', { ...album, photos: [{ name, url: parts[0].preview }] }, 400);
  await write(
    user,
    'upload',
    { ...album, photos: [{ name: '站外图片', url: 'https://example.invalid/test.png' }] },
    400
  );
  assert.equal((await detail(user, album.id)).version, 1);
  assert.equal(await db.albumPhoto.count({ where: { albumId: album.id } }), 0);
  assert.equal(await db.mediaUse.count({ where: { mediaId: { in: ids(parts) } } }), 0);
  await access(parts[0], null, 404, 404);
  const input = {
    ...album,
    requestId: randomUUID(),
    photos: parts.map((part, i) => ({ name: i === 0 ? '图'.repeat(180) : '图' + i, url: part.preview }))
  };
  const [batch, repeated] = await Promise.all([write(user, 'upload', input), write(user, 'upload', input)]);
  assert.deepEqual(batch, repeated);
  assert.equal(batch.version, 2);
  assert.equal(new Set(batch.photoIds).size, 10);
  assert.equal(batch.photoIds.length, 10);
  await write(user, 'upload', { ...input, photos: input.photos.slice(1) }, 409);
  const page = await photos(null, album.id);
  assert.equal(page.total, 10);
  assert.deepEqual(ids(page.items), batch.photoIds);
  assert.deepEqual(
    page.items.map((x) => x.url),
    parts.map((x) => x.preview)
  );
  assert.deepEqual(
    page.items.map((x) => x.position),
    Array.from({ length: 10 }, (_, i) => i + 1)
  );
  const first = await detail(null, album.id);
  assert.equal(first.coverPhotoId, batch.photoIds[0]);
  assert.equal(first.coverUrl, parts[0].thumbnail);
  const selected = await cover(user, batch, batch.photoIds[7]);
  const changed = await remove(user, selected, { photoIds: [batch.photoIds[7], batch.photoIds[0]] });
  const fallback = await detail(null, album.id);
  assert.equal(fallback.version, changed.version);
  assert.equal(fallback.count, 8);
  assert.equal(fallback.coverPhotoId, batch.photoIds[1]);
  assert.equal(fallback.coverUrl, parts[1].thumbnail);
  await access(parts[7], user, 404, 404);
  await access(parts[1], null, 200, 404);
  await remove(user, changed);
  await detail(user, album.id, 404);
  await photos(null, album.id, {}, 404);
  assert.equal(await db.mediaUse.count({ where: { mediaId: { in: ids(parts) } } }), 0);
  await access(parts[1], user, 404, 404);
});

test('两个相册争用同一图片只提交一份引用，同一册并发上传冲突后暂存图片可重试', async () => {
  const user = await member(db);
  const albums = [await create(user), await create(user)];
  const imageA = await image(user);
  const pending = (album, part) =>
    send(user, 'upload', { ...fields(album), photos: [{ name: '纪念.png', url: part.preview }] });
  const attempts = await Promise.all(albums.map((item) => pending(item, imageA)));
  assert.deepEqual(attempts.map((r) => r.status).sort(), [200, 409]);
  const success = attempts.findIndex((r) => r.status === 200);
  const first = await dataOf(attempts[success]);
  const unused = albums[1 - success];
  assert.equal(first.id, albums[success].id);
  assert.deepEqual(ids((await photos(user, first.id)).items), first.photoIds);
  assert.equal((await detail(user, unused.id)).version, 1);
  assert.equal((await photos(user, unused.id)).total, 0);
  await attach(user, unused, [imageA], 409);
  assert.equal(await db.mediaUse.count({ where: { mediaId: imageA.id } }), 1);
  const more = [await image(user), await image(user)];
  const race = await Promise.all(more.map((part) => pending(unused, part)));
  assert.deepEqual(race.map((r) => r.status).sort(), [200, 409]);
  const i = race.findIndex((r) => r.status === 200);
  const current = await dataOf(race[i]);
  await access(more[i], null, 200, 404);
  await access(more[1 - i], null, 404, 404);
  const resumed = await attach(user, current, [more[1 - i]]);
  assert.equal(resumed.version, 3);
  assert.equal((await photos(user, unused.id)).total, 2);
  await access(more[1 - i], null, 200, 404);
});

test('跨册混选与夹带他人照片整批拒绝，贡献者删空后仍不能由创建者整删', async () => {
  const item = await create(other, { uploadMode: 'community' });
  const mine = await image(other),
    theirs = await image(friend);
  const first = await attach(other, item, [mine]);
  const batch = await attach(friend, first, [theirs]);
  const otherAlbum = await attach(other, await create(other), [await image(other)]);
  const [a] = first.photoIds,
    [b] = batch.photoIds,
    [foreign] = otherAlbum.photoIds;
  await remove(other, batch, { photoIds: [a, foreign] }, 404);
  await cover(other, batch, foreign, 404);
  await remove(other, batch, { photoIds: [a, b] }, 403);
  await remove(friend, batch, { photoIds: [b, a] }, 403);
  await remove(other, batch, { photoIds: [b], intent: 'moderate', reason: '越权操作' }, 403);
  await remove(admin, batch, { photoIds: [a, b] }, 403);
  await remove(null, batch, { photoIds: [a] }, 401);
  await remove(other, batch, {}, 409);
  await remove(other, batch, { photoIds: [] }, 400);
  await remove(other, batch, { photoIds: [a, a] }, 400);
  await remove(other, batch, { photoIds: Array.from({ length: 25 }, () => randomUUID()) }, 400);
  assert.deepEqual(ids((await photos(other, item.id)).items), [a, b]);
  assert.deepEqual(ids((await photos(other, otherAlbum.id)).items), [foreign]);
  assert.equal((await detail(other, item.id)).version, batch.version);
  await access(mine, null, 200, 404);
  await access(theirs, null, 200, 404);
  const single = await remove(friend, batch, { photoIds: [b] });
  await remove(other, single, {}, 409);
  await remove(other, single, { photoIds: [a, b] }, 404);
  const empty = await remove(other, single, { photoIds: [a] });
  const remaining = await detail(other, item.id);
  assert.ok(remaining.hasContributors && !remaining.canDelete);
  assert.equal(remaining.coverPhotoId, null);
  assert.equal(remaining.count, 0);
  assert.deepEqual(await photos(null, item.id, { locate: b }), {
    items: [],
    page: 1,
    total: 0,
    totalPages: 0,
    missing: true
  });
  await remove(other, empty, {}, 409);
  await access(mine, other, 404, 404);
  await access(theirs, friend, 404, 404);
});

test('管理员混选须走违规处理，逐图审计且重放不重复，超管整册处理也撤销图片访问', async () => {
  const item = await create(friend, { uploadMode: 'community' });
  const mine = await image(admin),
    theirs = await image(friend),
    third = await image(other);
  const first = await attach(admin, item, [mine]);
  const next = await attach(friend, first, [theirs]);
  const all = await attach(other, next, [third]);
  const [a] = first.photoIds,
    [b] = next.photoIds,
    [c] = all.photoIds;
  const page = await photos(admin, item.id);
  assert.ok(page.items[0].canDelete && !page.items[0].canModerate);
  assert.ok(!page.items[1].canDelete && page.items[1].canModerate);
  const process = { photoIds: [a, b], intent: 'moderate', reason: '核实后处理', requestId: randomUUID() };
  const logs = () => db.audit.findMany({ where: { actorId: admin.account.id, targetId: { in: [a, b] } } });
  await remove(admin, all, { photoIds: [a, b] }, 403);
  await remove(admin, all, { ...process, photoIds: [a] }, 403);
  for (const reason of [undefined, '  ', '字'.repeat(501)])
    await remove(admin, all, { ...process, reason }, 400);
  await remove(admin, next, process, 409);
  assert.deepEqual(await logs(), []);
  const updated = await remove(admin, all, process);
  assert.deepEqual(await remove(admin, all, process), updated);
  const audit = await logs();
  assert.deepEqual(audit.map((row) => row.targetId).sort(), [a, b].sort());
  assert.ok(audit.every((entry) => entry.reason === process.reason));
  assert.deepEqual(ids((await photos(null, item.id)).items), [c]);
  await access(mine, admin, 404, 404);
  await access(theirs, friend, 404, 404);
  await access(third, null, 200, 404);
  await remove(owner, updated, {}, 403);
  await remove(owner, updated, { intent: 'moderate', reason: '' }, 400);
  const whole = { intent: 'moderate', reason: '字'.repeat(500), requestId: randomUUID() };
  const done = await remove(owner, updated, whole);
  assert.deepEqual(await remove(owner, updated, whole), done);
  const records = await db.audit.findMany({ where: { actorId: owner.account.id, targetId: item.id } });
  assert.equal(records.length, 1);
  assert.equal(records[0].reason, whole.reason);
  await detail(friend, item.id, 404);
  await photos(owner, item.id, {}, 404);
  await access(third, other, 404, 404);
  assert.ok((await profile(admin, other.account.id, { locate: c })).missing);
});

test('精选并发改序有版本保护，移出不删图，删照片或整册时即时撤下', async () => {
  const user = await member(db);
  const files = [await image(user), await image(user)];
  const albums = [];
  for (const file of files) albums.push(await attach(user, await create(user), [file]));
  const ref = (album) => ({ albumId: album.id, photoId: album.photoIds[0] });
  const [a, b] = albums.map(ref);
  const initial = await featured();
  await pick(owner, initial.version, a.albumId, b.photoId, 'add', 404);
  const attempts = await Promise.all(
    [admin, owner].map((actor, i) =>
      send(actor, 'feature', {
        ...ref(albums[i]),
        version: initial.version,
        action: 'add'
      })
    )
  );
  assert.deepEqual(attempts.map((r) => r.status).sort(), [200, 409]);
  const i = attempts.findIndex((r) => r.status === 200);
  const version = (await dataOf(attempts[i])).version;
  assert.equal(version, initial.version + 1);
  const remaining = ref(albums[1 - i]);
  const added = await pick(owner, version, remaining.albumId, remaining.photoId);
  const order = await featured();
  assert.equal(order.version, added.version);
  const [first, second] = order.items;
  assert.deepEqual(order.items.map((x) => x.photoId).sort(), [a.photoId, b.photoId].sort());
  const audits = () => db.audit.count({ where: { actorId: admin.account.id, targetId: second.photoId } });
  const before = await audits();
  const move = {
    albumId: second.albumId,
    photoId: second.photoId,
    action: 'up',
    version: order.version,
    requestId: randomUUID()
  };
  await write(friend, 'feature', move, 403);
  const moved = await write(admin, 'feature', move);
  assert.deepEqual(await write(admin, 'feature', move), moved);
  assert.equal(await audits(), before + 1);
  await pick(owner, order.version, first.albumId, first.photoId, 'remove', 409);
  assert.deepEqual((await featured()).items, [second, first]);
  const restored = await pick(owner, moved.version, second.albumId, second.photoId, 'down');
  assert.deepEqual((await featured()).items, order.items);
  const detached = await pick(owner, restored.version, a.albumId, a.photoId, 'remove');
  assert.deepEqual(
    (await featured()).items.map((x) => x.photoId),
    [b.photoId]
  );
  assert.deepEqual(ids((await photos(null, a.albumId)).items), [a.photoId]);
  await access(files[0], null, 200, 404);
  const back = await pick(admin, detached.version, a.albumId, a.photoId);
  await remove(user, albums[0], { photoIds: [a.photoId] });
  const afterPhoto = await featured();
  assert.equal(afterPhoto.version, back.version + 1);
  assert.deepEqual(
    afterPhoto.items.map((x) => x.photoId),
    [b.photoId]
  );
  await pick(admin, afterPhoto.version, a.albumId, a.photoId, 'add', 404);
  await remove(user, albums[1]);
  assert.deepEqual(await featured(), { items: [], version: afterPhoto.version + 1 });
  await access(files[0], null, 404, 404);
  await access(files[1], null, 404, 404);
});

test('个人照片按实际上传者跨册归集，外人的定位参数不改变结果，未登录不得枚举', async () => {
  const uploader = await member(db, { membership: 'FRIEND' });
  const first = await create(owner, { name: '收录相片的册一', uploadMode: 'community' });
  const second = await create(author, {
    name: '收录相片的册二',
    uploadMode: 'community',
    visibility: 'MEMBERS'
  });
  const one = await attach(uploader, first, [await image(uploader)]);
  const foreign = await attach(owner, one, [await image(owner)]);
  const two = await attach(uploader, second, [await image(uploader)]);
  const [a] = one.photoIds,
    [b] = two.photoIds,
    [c] = foreign.photoIds;
  await profile(null, uploader.account.id, { locate: a }, 401);
  const mine = await profile(uploader, uploader.account.id, { locate: b });
  assert.ok(!mine.missing && mine.items.every((x) => x.canDelete && !x.canModerate));
  assert.deepEqual(ids(mine.items), [b, a]);
  assert.deepEqual(
    mine.items.map((row) => row.albumId),
    [second.id, first.id]
  );
  assert.deepEqual(
    mine.items.map((row) => row.albumName),
    ['收录相片的册二', '收录相片的册一']
  );
  assert.deepEqual(
    mine.items.map((row) => row.position),
    [1, 2]
  );
  const shared = await profile(friend, uploader.account.id, { locate: c });
  assert.ok(shared.missing && shared.items.every((x) => !x.canDelete && !x.canModerate));
  assert.deepEqual(ids(shared.items), [b, a]);
  const manager = await profile(admin, uploader.account.id);
  assert.ok(manager.items.every((x) => x.canModerate && !x.canDelete));
  await remove(uploader, two, { photoIds: [b] });
  const after = await profile(other, uploader.account.id, { locate: b });
  assert.ok(after.missing);
  assert.deepEqual(ids(after.items), [a]);
  assert.deepEqual(ids((await photos(friend, first.id)).items), [a, c]);
});
