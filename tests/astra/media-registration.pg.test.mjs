import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import { makeAccount } from '../_shared/astra-api.mjs';
import { rootIdentity } from '@artzoo/media/astra/files';
import { hashBytes, persist } from '@artzoo/media/astra/ledger';
import { processImage } from '@artzoo/media/astra/processor';
import { reclaim } from '@artzoo/media/astra/reclaim';
import { checkRegistration, registerRestoredMedia } from '@artzoo/media/astra/registration';

const sharp = createRequire(new URL('../../packages/media/package.json', import.meta.url))('sharp');
const base = fileURLToPath(new URL('../../.local/astra', import.meta.url));
const primary = { name: 'primary' };

async function fixture(t) {
  await mkdir(base, { recursive: true, mode: 0o700 });
  const workspace = await mkdtemp(join(base, 'media-register-'));
  const root = join(workspace, 'parts');
  t.after(async () => {
    delete process.env.ASTRA_MEDIA_ROOT;
    assert.equal(dirname(workspace), base);
    await rm(workspace, { recursive: true, force: true });
  });
  await mkdir(root, { mode: 0o700 });
  process.env.ASTRA_MEDIA_ROOT = root;
  const { db, pool, close } = await createAstraDatabase();
  t.after(close);
  const { account } = await makeAccount(db);
  const input = await sharp({ create: { width: 8, height: 12, channels: 3, background: '#126633' } })
    .png()
    .toBuffer();
  const output = await processImage(input, 'daily', 'png');

  async function upload() {
    const saved = await persist(
      {
        requestId: randomUUID(),
        ownerId: account.id,
        kind: 'daily',
        fingerprint: hashBytes(input),
        uploaded: input.length
      },
      output,
      async () => {}
    );
    return db.mediaAsset.findUniqueOrThrow({ where: { id: saved.id }, include: { parts: true } });
  }

  async function restore() {
    const previous = join(workspace, randomUUID());
    await rename(root, previous);
    await mkdir(root, { mode: 0o700 });
    for (const id of await readdir(previous)) await copyFile(join(previous, id), join(root, id));
  }

  async function snapshot() {
    return {
      root: await db.mediaRoot.findUnique({ where: primary }),
      assets: await db.mediaAsset.findMany({ orderBy: { id: 'asc' } }),
      parts: await db.mediaPart.findMany({ orderBy: { id: 'asc' } })
    };
  }
  return { db, pool, root, workspace, upload, restore, snapshot, ownerId: account.id };
}

test('空站可以核对，离线登记不能自行创建基线或接纳陌生文件', async (t) => {
  const { db, root } = await fixture(t);
  assert.equal((await checkRegistration()).status, 'empty');
  await assert.rejects(registerRestoredMedia, /ASTRA_MEDIA_UNREGISTERED/);
  await writeFile(join(root, randomUUID()), Buffer.from('stray'), { mode: 0o600, flag: 'wx' });
  await assert.rejects(checkRegistration, /ASTRA_MEDIA_UNTRACKED/);
  assert.equal(await db.mediaRoot.count(), 0);
});

test('恢复后只读检查只报告差异，登记只更新物理身份，成功后可独立复查和重跑', async (t) => {
  const { upload, restore, snapshot } = await fixture(t);
  const asset = await upload();
  const before = await snapshot();
  assert.equal((await checkRegistration()).status, 'consistent');
  await restore();
  const diff = await checkRegistration();
  assert.deepEqual(diff, {
    status: 'changed',
    parts: 3,
    changedParts: 3,
    removedParts: 0,
    rootChanged: true,
    bytes: asset.bytes
  });
  assert.deepEqual(await snapshot(), before);
  assert.deepEqual(await registerRestoredMedia(), { ...diff, status: 'registered' });
  const after = await snapshot();
  assert.equal(after.root.identity, await rootIdentity());
  assert.notEqual(after.root.identity, before.root.identity);
  assert.deepEqual(after.assets, before.assets);
  for (const [index, part] of after.parts.entries()) {
    const old = before.parts[index];
    assert.notEqual(part.identity, old.identity);
    assert.deepEqual(part, { ...old, identity: part.identity });
  }
  assert.equal((await checkRegistration()).status, 'consistent');
  assert.equal((await registerRestoredMedia()).changedParts, 0);
  assert.deepEqual(await snapshot(), after);
});

test('同内容替换单个文件时目录不变，字节篡改、缺件或未跟踪文件导致整批拒绝', async (t) => {
  const { upload, root, workspace, snapshot } = await fixture(t);
  const { parts } = await upload();
  const before = await snapshot();
  const file = join(root, parts[0].id);
  const held = join(workspace, 'held');
  await rename(file, held);
  await assert.rejects(registerRestoredMedia, /ASTRA_MEDIA_MISSING/);
  await copyFile(held, file);
  const diff = await checkRegistration();
  assert.equal(diff.changedParts, 1);
  assert.equal(diff.rootChanged, false);
  const bytes = await readFile(join(root, parts[1].id));
  bytes[0] ^= 1;
  await writeFile(join(root, parts[1].id), bytes);
  await assert.rejects(checkRegistration, /ASTRA_MEDIA_CONTENT/);
  await assert.rejects(registerRestoredMedia, /ASTRA_MEDIA_CONTENT/);
  await writeFile(join(root, randomUUID()), Buffer.from('extra'), { mode: 0o600, flag: 'wx' });
  await assert.rejects(registerRestoredMedia, /ASTRA_MEDIA_UNTRACKED/);
  assert.deepEqual(await snapshot(), before);
});

test('删除完成的历史跳过，不要求恢复文件，也不再变更其身份、额度或原记录', async (t) => {
  const { db, upload, restore } = await fixture(t);
  const archived = await upload();
  assert.equal(await reclaim(archived.id, new Date(archived.expiresAt.getTime() + 1)), true);
  const history = () =>
    db.mediaAsset.findUniqueOrThrow({
      where: { id: archived.id },
      include: { parts: { orderBy: { id: 'asc' } } }
    });
  const removed = await history();
  assert.equal(removed.stage, 'REMOVED');
  const live = await upload();
  await restore();
  const report = await registerRestoredMedia();
  assert.equal(report.removedParts, 3);
  assert.equal(report.changedParts, 3);
  assert.equal(report.bytes, live.bytes);
  assert.deepEqual(await history(), removed);
  assert.equal((await checkRegistration()).status, 'consistent');
});

test('未完成写入或删除、状态矛盾、未知类型、字节不符和身份缺失都不能靠重登记修复', async (t) => {
  const { db, upload, restore, snapshot } = await fixture(t);
  const asset = await upload();
  await restore();
  const where = { id: asset.id };
  const part = asset.parts[0];
  const fixAsset = (data) => db.mediaAsset.update({ where, data });
  const fixPart = (data) => db.mediaPart.update({ where: { id: part.id }, data });
  for (const [change, reset, expected] of [
    [{ stage: 'WRITING' }, { stage: 'READY' }, /PENDING/],
    [{ stage: 'REMOVING' }, { stage: 'READY' }, /PENDING/],
    [{ stage: 'REMOVED', removedAt: new Date() }, { stage: 'READY', removedAt: null }, /REMOVAL_CONFLICT/],
    [{ kind: 'unknown' }, { kind: 'daily' }, /INVALID_RECORD/],
    [{ bytes: asset.bytes + 1 }, { bytes: asset.bytes }, /LEDGER/]
  ]) {
    await fixAsset(change);
    const original = await snapshot();
    await assert.rejects(registerRestoredMedia, expected);
    assert.deepEqual(await snapshot(), original);
    await fixAsset(reset);
  }
  await fixPart({ removingAt: new Date() });
  await assert.rejects(registerRestoredMedia, /PENDING/);
  await fixPart({ removingAt: null, identity: null });
  await assert.rejects(registerRestoredMedia, /IDENTITY_MISSING/);
  await fixPart({ identity: part.identity });
  await db.mediaRoot.delete({ where: primary });
  await assert.rejects(checkRegistration, /UNREGISTERED/);
  await assert.rejects(registerRestoredMedia, /UNREGISTERED/);
});

test('登记最后一步数据库失败时，此前全部文件身份更新一并回滚', async (t) => {
  const { pool, upload, restore, snapshot } = await fixture(t);
  await upload();
  await restore();
  const before = await snapshot();
  await pool.query(
    'CREATE SEQUENCE root_write_attempt; ALTER TABLE "MediaRoot" ' +
      "ADD CONSTRAINT reject_register CHECK (nextval('root_write_attempt') < 0) NOT VALID"
  );
  await assert.rejects(registerRestoredMedia);
  assert.equal((await pool.query('SELECT is_called FROM root_write_attempt')).rows[0].is_called, true);
  assert.deepEqual(await snapshot(), before);
  assert.equal((await checkRegistration()).status, 'changed');
});

test('跨页核对并限制总量，不能用多页绕过 10 GB 或一万部件上限', async (t) => {
  const { db, ownerId, upload, restore } = await fixture(t);
  const stamp = new Date();
  const tombstone = { removingAt: stamp, removedAt: stamp };
  const root = await rootIdentity();
  await db.mediaRoot.create({ data: { ...primary, identity: root } });
  async function add(count, removed) {
    const assets = Array.from({ length: count }, () => ({
      id: randomUUID(),
      ownerId,
      requestId: randomUUID(),
      fingerprint: 'a'.repeat(64),
      kind: 'daily',
      stage: removed ? 'REMOVED' : 'READY',
      day: '2000-01-01',
      uploaded: 1,
      bytes: 90 * 1024 ** 2,
      mime: 'image/png',
      width: 8,
      height: 12,
      frames: 1,
      generation: randomUUID(),
      removedAt: removed ? stamp : null
    }));
    await db.mediaAsset.createMany({ data: assets });
    await db.mediaPart.createMany({
      data: assets.flatMap(({ id: mediaId }) =>
        ['original', 'preview', 'thumbnail'].map((variant) => ({
          mediaId,
          variant,
          hash: 'b'.repeat(64),
          identity: 'c'.repeat(64),
          bytes: 30 * 1024 ** 2,
          ...(removed && tombstone)
        }))
      )
    });
  }
  // 106 × 90 MiB crosses 10,000,000,000 bytes on page three, before any disk reads.
  await add(106, false);
  await assert.rejects(registerRestoredMedia, /REGISTER_LIMIT/);
  await db.mediaAsset.updateMany({ data: { stage: 'REMOVED', removedAt: stamp } });
  await db.mediaPart.updateMany({ data: tombstone });
  const report = await checkRegistration();
  assert.equal(report.removedParts, 318);
  assert.equal(report.bytes, 0);
  // Completed removals stay in history without consuming live slots or occupied bytes.
  for (let n = 3334 - 106; n > 0; n -= 500) await add(Math.min(500, n), true);
  assert.equal(await db.mediaPart.count(), 10002);
  const previous = await db.mediaPart.findFirstOrThrow();
  const live = await upload();
  await restore();
  const oldRoot = await db.mediaRoot.findUniqueOrThrow({ where: primary });
  await db.mediaPart.update({ where: { id: previous.id }, data: { bytes: 1 } });
  await assert.rejects(registerRestoredMedia, /REMOVAL_CONFLICT/);
  await db.mediaPart.update({ where: { id: previous.id }, data: { bytes: previous.bytes } });
  const stale = await db.mediaUse.create({
    data: { mediaId: previous.mediaId, targetId: randomUUID(), subject: 'stale', audience: 'OWNER' }
  });
  await assert.rejects(registerRestoredMedia, /REMOVAL_CONFLICT/);
  await db.mediaUse.delete({ where: { id: stale.id } });
  assert.deepEqual(await db.mediaRoot.findUniqueOrThrow({ where: primary }), oldRoot);
  const restored = await registerRestoredMedia();
  assert.equal(restored.removedParts, 10002);
  assert.equal(restored.parts, 3);
  assert.equal(restored.changedParts, 3);
  assert.equal(restored.bytes, live.bytes);
  assert.equal((await checkRegistration()).status, 'consistent');

  // The same set of entries as live parts must trip the hard component limit.
  await db.mediaAsset.updateMany({ data: { stage: 'READY', removedAt: null, bytes: 3 } });
  await db.mediaPart.updateMany({ data: { removedAt: null, removingAt: null, bytes: 1 } });
  await assert.rejects(registerRestoredMedia, /REGISTER_LIMIT/);
  assert.equal((await db.mediaRoot.findUniqueOrThrow({ where: primary })).identity, await rootIdentity());
});
