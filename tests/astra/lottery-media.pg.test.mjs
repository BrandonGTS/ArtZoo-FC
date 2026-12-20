import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { readImage, upload } from '../../apps/web/server/astra/media/http.ts';
import { appOrigin, dataOf, member } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import { imageSample } from '../fixtures/astra-images.mjs';
import {
  base,
  day,
  lotteryDraft,
  createLottery,
  cancel,
  moderate,
  drawDetail,
  writeAt
} from '../fixtures/astra-lotteries.mjs';

let isolated, db, author, other, owner, root, png;
const parent = fileURLToPath(new URL('../../.local/astra', import.meta.url));
before(async () => {
  await mkdir(parent, { recursive: true, mode: 0o700 });
  root = await mkdtemp(join(parent, 'lottery-pg-'));
  process.env.ASTRA_MEDIA_ROOT = root;
  process.env.ASTRA_MEDIA_TOTAL_BYTES = '10000000000';
  process.env.ASTRA_MEDIA_DAY_BYTES = '2000000000';
  isolated = await createAstraDatabase();
  db = isolated.db;
  author = await member(db);
  other = await member(db);
  owner = await member(db, { role: 'SUPER_ADMIN' });
  png = await imageSample();
});
after(async () => {
  try {
    await isolated?.close();
  } finally {
    delete process.env.ASTRA_MEDIA_ROOT;
    delete process.env.ASTRA_MEDIA_TOTAL_BYTES;
    delete process.env.ASTRA_MEDIA_DAY_BYTES;
    if (root) {
      assert.equal(dirname(root), parent);
      await rm(root, { recursive: true, force: true });
    }
  }
});

async function image(actor, kind = 'prize', extra = {}, status = 200) {
  return dataOf(
    await upload(
      new Request(appOrigin + '/api/astra/media?kind=' + kind + '&ext=png', {
        method: 'POST',
        headers: {
          origin: appOrigin,
          cookie: actor.cookie,
          'x-artzoo-request': '1',
          'content-type': 'application/octet-stream',
          'x-astra-viewer': actor.account.id,
          'x-astra-request-id': randomUUID(),
          ...extra
        },
        body: png
      })
    ),
    status
  );
}
async function verify(file, actor, preview, original) {
  for (const variant of ['preview', 'thumbnail', 'original']) {
    const response = await readImage(
      new Request(new URL(file[variant], appOrigin), {
        headers: actor ? { cookie: actor.cookie } : {}
      }),
      { params: Promise.resolve({ id: file.id, variant }) }
    );
    assert.equal(response.status, variant === 'original' ? original : preview);
    assert.match(response.headers.get('cache-control'), /no-store/);
    if (response.ok) assert.ok((await response.arrayBuffer()).byteLength > 0);
  }
}
const asset = (file) => db.mediaAsset.findUniqueOrThrow({ where: { id: file.id }, include: { refs: true } });
const draft = (urls) =>
  lotteryDraft(base + day, { prizes: urls.map((imageUrl) => ({ name: '奖品', quantity: 1, imageUrl })) });
const publish = (urls, status = 200) => createLottery(author, draft(urls), base, { status });

test('每项只允许本人上传的奖品预览图，拒绝外链、原件、缩略图、跨账号和跨用途。混合失败不留公开引用', async () => {
  const own = await image(author),
    foreign = await image(other),
    daily = await image(author, 'daily');
  await image(author, 'prize', { 'content-length': String(30 * 1024 * 1024 + 1) }, 413);
  await image(other, 'prize', { 'x-astra-viewer': author.account.id }, 409);
  await verify(own, null, 404, 404);
  await verify(own, author, 200, 200);
  const before = await asset(own);
  const count = await db.lottery.count();
  for (const url of [
    'https://example.invalid/photo.png',
    'data:image/png;base64,AA==',
    own.thumbnail,
    own.original,
    own.preview + '?x=1'
  ]) {
    await publish([own.preview, url], 400);
  }
  await publish([own.preview, '/api/astra/media/' + randomUUID() + '/preview'], 404);
  await publish([own.preview, foreign.preview], 403);
  await publish([own.preview, daily.preview], 403);
  assert.equal(await db.lottery.count(), count);
  const after = await asset(own);
  assert.deepEqual(after.refs, []);
  assert.deepEqual(after.expiresAt, before.expiresAt);
  assert.deepEqual((await asset(foreign)).refs, []);
  await verify(own, other, 404, 404);
  const event = await publish([own.preview]);
  assert.equal((await drawDetail(null, event, base)).prizes[0].imageUrl, own.preview);
  await verify(own, null, 200, 404);
  await verify(own, owner, 200, 404);
  await verify(own, author, 200, 200);
  await writeAt(author, 'media/discard', { id: own.id }, base + 1, 409);
});

test('同图跨奖项和跨场次均独立引用。取消保留已发布图片，治理仅在最后一个引用移除后关闭全部旧链接', async () => {
  const shared = await image(author);
  const first = await publish([shared.preview, shared.preview]);
  const next = await publish([shared.preview]);
  const one = await drawDetail(null, first, base);
  const two = await drawDetail(null, next, base);
  const prizeIds = [...one.prizes, ...two.prizes].map((item) => item.id);
  assert.equal(new Set(prizeIds).size, 3);
  const initial = await asset(shared);
  assert.deepEqual(initial.refs.map((item) => item.targetId).sort(), prizeIds.sort());
  assert.ok(initial.refs.every((x) => x.audience === 'PUBLIC' && !x.original));
  assert.equal(initial.expiresAt, null);
  const canceled = await cancel(author, first, base + 1);
  await verify(shared, null, 200, 404);
  assert.equal((await asset(shared)).refs.length, 3);
  await moderate(owner, canceled, base + 2);
  await drawDetail(null, first, base + 2, 404);
  const kept = await asset(shared);
  assert.deepEqual(
    kept.refs.map((item) => item.targetId),
    [two.prizes[0].id]
  );
  assert.equal(kept.releasedAt, null);
  await verify(shared, other, 200, 404);
  await moderate(owner, next, base + 3);
  const gone = await asset(shared);
  assert.deepEqual(gone.refs, []);
  assert.ok(gone.releasedAt);
  for (const viewer of [null, other, author, owner]) await verify(shared, viewer, 404, 404);
});

test('二十张分别上传的合成奖图可以一次发布，同号重放不重复绑定，治理同时撤销所有图片', async () => {
  const creator = await member(db);
  const files = [];
  for (let i = 0; i < 20; i++) files.push(await image(creator));
  const input = draft(files.map((item) => item.preview));
  const requestId = randomUUID();
  const event = await createLottery(creator, input, base, { requestId });
  assert.deepEqual(await createLottery(creator, input, base + 1, { requestId }), event);
  const row = await drawDetail(null, event, base + 1);
  assert.deepEqual(
    row.prizes.map((x) => x.imageUrl),
    files.map((x) => x.preview)
  );
  const ids = files.map((item) => item.id);
  const uses = () => db.mediaUse.count({ where: { mediaId: { in: ids } } });
  assert.equal(await uses(), 20);
  await moderate(owner, event, base + 2);
  assert.equal(await uses(), 0);
  assert.equal(await db.mediaAsset.count({ where: { id: { in: ids }, releasedAt: { not: null } } }), 20);
  await verify(files[0], null, 404, 404);
  await verify(files[19], creator, 404, 404);
});
