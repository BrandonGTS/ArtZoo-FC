import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { transaction } from '@artzoo/db/astra';
import { reclaim, reclaimable } from '@artzoo/media/astra/reclaim';
import { readImage, upload } from '../../apps/web/server/astra/media/http.ts';
import { setImages } from '../../apps/web/server/astra/media/references.ts';
import { appOrigin, dataOf, member, request } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import { imageSample } from '../fixtures/astra-images.mjs';
import { dirtyPng, SECRET } from '../media/support/metadata-fixtures.mjs';

const base = fileURLToPath(new URL('../../.local/astra', import.meta.url));
const png = await imageSample();
const webp = await imageSample('webp');
const capacity = 10_000_000_000,
  allowance = 2_000_000_000,
  day = 86400000;
let isolated, db, workspace, root, author, other, friend, admin;

before(async () => {
  await mkdir(base, { recursive: true, mode: 0o700 });
  workspace = await mkdtemp(join(base, 'media-pg-'));
  root = join(workspace, 'parts');
  await mkdir(root, { mode: 0o700 });
  process.env.ASTRA_MEDIA_ROOT = root;
  process.env.ASTRA_MEDIA_TOTAL_BYTES = String(capacity);
  process.env.ASTRA_MEDIA_DAY_BYTES = String(allowance);
  process.env.ARTZOO_UPLOAD_CONCURRENCY = '2';
  isolated = await createAstraDatabase();
  db = isolated.db;
  author = await member(db);
  other = await member(db, { role: 'ADMIN' });
  friend = await member(db, { membership: 'FRIEND' });
  admin = await member(db, { role: 'SUPER_ADMIN' });
});

after(async () => {
  try {
    await isolated?.close();
  } finally {
    delete process.env.ASTRA_MEDIA_ROOT;
    delete process.env.ASTRA_MEDIA_TOTAL_BYTES;
    delete process.env.ASTRA_MEDIA_DAY_BYTES;
    delete process.env.ARTZOO_UPLOAD_CONCURRENCY;
    if (workspace) {
      assert.equal(dirname(workspace), base);
      await rm(workspace, { recursive: true, force: true });
    }
  }
});

function send(user, { query = {}, body = png, requestId = randomUUID(), headers = {} } = {}) {
  const params = new URLSearchParams({ kind: 'daily', ext: 'png', ...query });
  return upload(
    new Request(appOrigin + '/api/astra/media?' + params, {
      method: 'POST',
      headers: {
        origin: appOrigin,
        'content-type': 'application/octet-stream',
        'x-artzoo-request': '1',
        'x-astra-request-id': requestId,
        ...(user && { cookie: user.cookie }),
        ...headers
      },
      body
    })
  );
}

const save = async (user, input) => dataOf(await send(user, input));
const usage = async (user) => dataOf(await request('media/usage', { cookie: user.cookie }));
const discard = async (user, id, expected = 200) =>
  dataOf(await request('media/discard', { cookie: user.cookie, body: { id } }), expected);
const state = (id) =>
  db.mediaAsset.findUniqueOrThrow({ where: { id }, include: { parts: true, refs: true } });
const hash = (data) => createHash('sha256').update(data).digest('hex');
const reference = (user, audience) => ({
  ownerId: user.account.id,
  subject: 'daily',
  targetId: randomUUID(),
  kind: 'daily',
  audience
});
const attach = (ref, ...urls) => transaction((tx) => setImages(tx, ref, urls));
const status = (expected) => (error) => error.status === expected;

async function get(image, user, expected, variant = 'preview') {
  const req = new Request(new URL(image[variant], appOrigin), {
    headers: user ? { cookie: user.cookie } : {}
  });
  const response = await readImage(req, { params: Promise.resolve({ id: image.id, variant }) });
  assert.equal(response.status, expected);
  assert.match(response.headers.get('cache-control'), /no-store/);
  return response;
}

test('上传拒绝游客、跨站、伪造格式和超大请求，失败不写磁盘或占用额度', async () => {
  const changed = await dataOf(
    await send(other, { query: { kind: 'prize' }, headers: { 'x-astra-viewer': author.account.id } }),
    409
  );
  assert.equal(changed.code, 'SESSION_CHANGED');
  assert.equal(await db.mediaAsset.count(), 0);

  const before = await usage(admin);
  const entries = await readdir(root);
  await dataOf(await request('media/usage'), 401);
  await dataOf(await send(null), 401);
  for (const [input, code] of [
    [{ headers: { origin: 'https://example.invalid' } }, 403],
    [{ headers: { 'x-artzoo-request': '0' } }, 403],
    [{ headers: { 'content-type': 'image/png' } }, 415],
    [{ headers: { 'content-length': String(30 * 1024 ** 2 + 1) } }, 413],
    [{ body: png.subarray(0, 8) }, 400],
    [{ query: { ext: 'jpg' } }, 400],
    [{ query: { kind: 'avatar', size: 10 } }, 400],
    [{ query: { left: 0, top: 0, size: 10 } }, 400]
  ])
    await dataOf(await send(author, input), code);
  assert.deepEqual(await usage(admin), before);
  assert.deepEqual(await readdir(root), entries);
});

test('上传后只允许本人读取，三份文件均净化、独立登记且内容与响应一致', async () => {
  const input = dirtyPng(png, 1);
  const before = await usage(admin);
  const personal = await usage(author);
  const image = await save(author, { body: input });
  const row = await state(image.id);
  assert.equal(row.stage, 'READY');
  assert.equal(row.ownerId, author.account.id);
  assert.equal(row.kind, 'daily');
  assert.equal(row.uploaded, input.length);
  assert.deepEqual(row.parts.map((p) => p.variant).sort(), ['original', 'preview', 'thumbnail']);
  assert.equal(
    row.bytes,
    row.parts.reduce((sum, p) => sum + p.bytes, 0)
  );
  assert.deepEqual(await usage(author), { uploaded: personal.uploaded + input.length, allowance });
  assert.deepEqual(Object.keys(await usage(other)).sort(), ['allowance', 'uploaded']);
  assert.deepEqual(await usage(admin), {
    uploaded: before.uploaded,
    allowance,
    occupied: before.occupied + row.bytes,
    capacity
  });
  assert.deepEqual(Object.keys(image).sort(), [
    'frames',
    'height',
    'id',
    'kind',
    'original',
    'preview',
    'thumbnail',
    'width'
  ]);
  for (const part of row.parts) {
    const { variant } = part;
    assert.equal(image[variant], '/api/astra/media/' + row.id + '/' + variant);
    for (const user of [null, other, admin]) await get(image, user, 404, variant);
    const response = await get(image, author, 200, variant);
    assert.equal(response.headers.get('content-type'), variant === 'original' ? 'image/png' : 'image/webp');
    assert.equal(response.headers.get('content-length'), String(part.bytes));
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    if (variant === 'original') assert.match(response.headers.get('content-disposition'), /^attachment/);
    assert.match(part.identity, /^[a-f0-9]{64}$/);
    const disk = await readFile(join(root, part.id));
    assert.equal(hash(disk), part.hash);
    assert.equal(hash(Buffer.from(await response.arrayBuffer())), part.hash);
    assert.ok(!disk.includes(SECRET));
  }
});

test('重试复用同一上传记录和额度，换内容或改裁剪冲突，另一个用户的同编号独立', async () => {
  const input = {
    body: webp,
    requestId: randomUUID(),
    query: { kind: 'avatar', ext: 'webp', left: 0, top: 0, size: 10 }
  };
  const image = await save(author, input);
  const row = await state(image.id);
  assert.deepEqual(row.crop, { left: 0, top: 0, size: 10 });
  const before = await usage(admin);
  const personal = await usage(author);
  assert.deepEqual(await save(author, input), image);
  await dataOf(await send(author, { ...input, body: png }), 409);
  await dataOf(await send(author, { ...input, query: { ...input.query, size: 9 } }), 409);
  assert.deepEqual(await usage(author), personal);
  assert.deepEqual(await usage(admin), before);
  const theirs = await save(other, input);
  assert.notEqual(theirs.id, image.id);
  await get(theirs, author, 404);
  assert.equal((await state(theirs.id)).ownerId, other.account.id);
});

test('不可借用他人图片、混用业务类型、重复添加或填入站外地址，失败保留已有引用', async () => {
  const image = await save(author);
  const ref = reference(author, 'OWNER');
  await assert.rejects(attach(reference(other, 'PUBLIC'), image.preview), status(403));
  await assert.rejects(attach({ ...ref, kind: 'album' }, image.preview), status(403));
  await assert.rejects(attach(ref, appOrigin + image.preview), status(400));
  await assert.rejects(attach(ref, image.preview, image.thumbnail), status(400));
  assert.equal((await state(image.id)).refs.length, 0);
  await attach(ref, image.preview);
  const foreign = await save(other);
  await assert.rejects(attach({ ...ref, audience: 'PUBLIC' }, image.preview, foreign.preview), status(403));
  assert.equal((await state(image.id)).refs[0].audience, 'OWNER');
  await get(image, null, 404);
  await get(image, other, 404);
  await get(image, admin, 404);
  await get(image, author, 200);
});

test('同图两处引用分别授权，撤一处保留另一处，全部撤下后立即不可读并保留七天', async () => {
  const image = await save(author);
  const open = reference(author, 'PUBLIC');
  const members = { ...reference(author, 'MEMBER'), original: true };
  await attach(open, image.preview);
  await attach(members, image.preview);
  const row = await state(image.id);
  assert.equal(row.refs.length, 2);
  assert.equal(row.expiresAt, null);
  await get(image, null, 200);
  await get(image, null, 200, 'thumbnail');
  await get(image, null, 404, 'original');
  await get(image, friend, 404, 'original');
  await get(image, other, 200, 'original');
  await discard(author, image.id, 409);
  assert.equal(await reclaim(image.id, new Date(Date.now() + 30 * day)), false);
  await attach({ ...open, original: true }, image.preview);
  await get(image, null, 200, 'original');
  await attach({ ...open, audience: 'SIGNED' }, image.preview);
  await get(image, null, 404);
  await get(image, friend, 200);
  await get(image, friend, 404, 'original');
  await attach(open);
  const remaining = await state(image.id);
  assert.equal(remaining.refs.length, 1);
  assert.equal(remaining.releasedAt, null);
  await get(image, other, 200);
  await get(image, friend, 404);
  await get(image, admin, 200);
  await get(image, admin, 200, 'original');
  await attach(members);
  await get(image, other, 404);
  await get(image, admin, 404);
  await get(image, admin, 404, 'original');
  await get(image, author, 404, 'original');
  await assert.rejects(attach(open, image.preview), status(404));
  const released = await state(image.id);
  assert.equal(released.expiresAt - released.releasedAt, 7 * day);
  assert.equal(await reclaim(image.id, new Date(+released.expiresAt - 1)), false);
  assert.equal(await reclaim(image.id, released.expiresAt), true);
});

test('未发布图片只允许本人丢弃，丢弃后旧地址和上传编号立即作废', async () => {
  const input = { requestId: randomUUID() };
  const image = await save(author, input);
  await dataOf(await request('media/discard', { body: { id: image.id } }), 401);
  await discard(other, image.id, 403);
  await discard(admin, image.id, 403);
  await get(image, author, 200);
  assert.deepEqual(await discard(author, image.id), { discarded: true });
  await get(image, author, 404);
  await discard(author, image.id, 409);
  await dataOf(await send(author, input), 409);
  await assert.rejects(attach(reference(author, 'PUBLIC'), image.preview), status(404));
  assert.equal(await reclaim(image.id), true);
});

test('未发布满 24 小时才进入回收清单，并发回收仅一次成功', async () => {
  const { id } = await save(author);
  const row = await state(id);
  assert.equal(row.expiresAt - row.createdAt, day);
  const early = new Date(+row.expiresAt - 1);
  assert.equal(
    (await reclaimable(early)).some((item) => item.id === id),
    false
  );
  assert.equal(await reclaim(id, early), false);
  assert.ok((await reclaimable(row.expiresAt)).some((item) => item.id === id));
  const before = await usage(admin);
  const outcomes = await Promise.all([reclaim(id, row.expiresAt), reclaim(id, row.expiresAt)]);
  assert.deepEqual(outcomes.sort(), [false, true]);
  assert.equal((await usage(admin)).occupied, before.occupied - row.bytes);
  assert.equal(
    (await reclaimable(row.expiresAt)).some((item) => item.id === id),
    false
  );
});

test('个人日限额按原始请求大小计费，丢弃并完成物理删除也不恢复当日额度', async (t) => {
  const user = await member(db);
  process.env.ASTRA_MEDIA_DAY_BYTES = String(png.length);
  t.after(() => {
    process.env.ASTRA_MEDIA_DAY_BYTES = String(allowance);
  });
  const { id } = await save(user);
  const check = async () => {
    assert.deepEqual(await usage(user), { uploaded: png.length, allowance: png.length });
    assert.equal((await dataOf(await send(user), 409)).code, 'MEDIA_QUOTA');
  };
  await check();
  await discard(user, id);
  assert.equal(await reclaim(id), true);
  await check();
  assert.equal((await usage(admin)).uploaded, 0);
});

test('全站容量只剩一张时，两人并发上传只占一份空间，实际删除才退还', async (t) => {
  const first = await save(author);
  const { bytes } = await state(first.id);
  const { occupied } = await usage(admin);
  process.env.ASTRA_MEDIA_TOTAL_BYTES = String(occupied + bytes);
  t.after(() => {
    process.env.ASTRA_MEDIA_TOTAL_BYTES = String(capacity);
  });
  const clients = [author, other];
  const responses = await Promise.all(clients.map((user) => send(user)));
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409]);
  const i = responses.findIndex((r) => r.status === 200);
  assert.equal((await dataOf(responses[1 - i], 409)).code, 'MEDIA_QUOTA');
  const { id } = await dataOf(responses[i]);
  assert.equal((await usage(admin)).occupied, occupied + bytes);
  await discard(clients[i], id);
  assert.equal((await dataOf(await send(clients[1 - i]), 409)).code, 'MEDIA_QUOTA');
  assert.equal(await reclaim(id), true);
  assert.equal((await usage(admin)).occupied, occupied);
  await save(clients[1 - i]);
});

test('上传登记后、发布前中断，原请求可补写缺失部件并沿用已发布部件，不重复扣额', async () => {
  const input = { requestId: randomUUID() };
  const image = await save(author, input);
  const { id } = image;
  const prior = await state(id);
  const personal = await usage(author);
  const site = await usage(admin);
  const missing = prior.parts.find((part) => part.variant === 'thumbnail');
  // 模拟临时文件已经登记身份、最终路径尚未发布时进程退出，其他部件完好。
  await rename(join(root, missing.id), join(workspace, 'unpublished-' + missing.id));
  await db.mediaAsset.update({
    where: { id },
    data: { stage: 'WRITING', retryAt: new Date(Date.now() - 1) }
  });
  await get(image, author, 404);
  assert.deepEqual(await save(author, input), image);
  const restored = await state(id);
  assert.equal(restored.stage, 'READY');
  assert.equal(restored.generation, prior.generation);
  for (const part of restored.parts) {
    const priorProof = prior.parts.find((p) => p.id === part.id);
    if (part.id === missing.id) assert.notEqual(part.identity, priorProof.identity);
    else assert.equal(part.identity, priorProof.identity);
    await get(image, author, 200, part.variant);
  }
  assert.deepEqual(await usage(author), personal);
  assert.deepEqual(await usage(admin), site);
});

for (const [fault, reason] of [
  ['根目录更换', /ASTRA_MEDIA_ROOT_CHANGED/],
  ['相同内容副本替换原文件', /MEDIA_IDENTITY_CHANGED/],
  ['原文件提前丢失', /MEDIA_MISSING_BEFORE_REMOVAL/]
]) {
  test(fault + '时不退还空间，放回原件并按计划重试后才完成回收', async () => {
    const { id } = await save(author);
    await discard(author, id);
    const row = await state(id);
    const site = await usage(admin);
    const part = row.parts[0];
    const path = join(root, part.id);
    const changedRoot = fault === '根目录更换';
    const copy = fault === '相同内容副本替换原文件';
    const source = changedRoot ? root : path;
    const held = join(workspace, 'held-' + id);
    await rename(source, held);
    let retryAt;
    try {
      if (changedRoot) await mkdir(root, { mode: 0o700 });
      if (copy) await copyFile(held, path);
      await assert.rejects(reclaim(id), reason);
      const pending = await state(id);
      assert.equal(pending.stage, 'REMOVING');
      assert.equal(pending.removedAt, null);
      assert.equal(pending.parts.find((p) => p.id === part.id).removingAt, null);
      assert.deepEqual(await usage(admin), site);
      assert.equal(hash(await readFile(changedRoot ? join(held, part.id) : held)), part.hash);
      if (copy) assert.equal(hash(await readFile(path)), part.hash);
      retryAt = pending.retryAt;
      assert.ok(retryAt);
      assert.equal(await reclaim(id, new Date(+retryAt - 1)), false);
    } finally {
      if (changedRoot || copy) await rename(source, join(workspace, 'replacement-' + id));
      await rename(held, source);
    }
    assert.equal(await reclaim(id, retryAt), true);
    const removed = await state(id);
    assert.equal(removed.stage, 'REMOVED');
    assert.equal(removed.attempts, 2);
    assert.ok(removed.removedAt);
    for (const p of removed.parts) {
      assert.ok(p.removingAt && p.removedAt);
      await assert.rejects(readFile(join(root, p.id)), { code: 'ENOENT' });
    }
    assert.equal(await reclaim(id, retryAt), false);
    assert.equal((await usage(admin)).occupied, site.occupied - row.bytes);
  });
}
