import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, stat, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import { makeAccount } from '../_shared/astra-api.mjs';
import { hashBytes, persist, usage } from '@artzoo/media/astra/ledger';
import { processImage } from '@artzoo/media/astra/processor';
import { transaction } from '@artzoo/db/astra';

test('loss of session before completion leaves hidden accounted files, same request resumes once', async (t) => {
  const base = fileURLToPath(new URL('../../.local/astra', import.meta.url));
  await mkdir(base, { recursive: true, mode: 0o700 });
  const root = await mkdtemp(join(base, 'retry-'));
  process.env.ASTRA_MEDIA_ROOT = root;
  t.after(async () => {
    assert.equal(dirname(root), base);
    delete process.env.ASTRA_MEDIA_ROOT;
    await rm(root, { recursive: true, force: true });
  });
  const isolated = await createAstraDatabase();
  t.after(() => isolated.close());
  const { db } = isolated;
  const { account } = await makeAccount(db);
  const input = await readFile(new URL('../../apps/web/public/artzoo/logo-mask.png', import.meta.url));
  const output = await processImage(input, 'daily', 'png');
  const key = {
    ownerId: account.id,
    kind: 'daily',
    fingerprint: hashBytes(input),
    uploaded: input.length,
    requestId: randomUUID()
  };
  let visits = 0;
  await assert.rejects(
    persist(key, output, async () => {
      if (++visits === 2) throw Error('SESSION_LOST');
    }),
    /SESSION_LOST/
  );
  const row = await db.mediaAsset.findFirstOrThrow({ include: { parts: true, refs: true } });
  assert.equal(row.stage, 'WRITING');
  assert.equal(row.refs.length, 0);
  assert.equal(row.parts.length, 3);
  assert.equal((await readdir(root)).length, 3);
  const files = () => Promise.all(row.parts.map(async (p) => (await stat(join(root, p.id))).ino));
  const before = await files();
  const cost = () => transaction((tx) => usage(tx, account.id, new Date()));
  const previous = await cost();
  assert.equal(previous.uploaded, input.length);
  assert.equal(previous.occupied, output.original.length + output.preview.length + output.thumbnail.length);
  const repeat = await persist(key, output, async () => {});
  assert.equal(repeat.id, row.id);
  assert.equal(repeat.stage, 'READY');
  assert.deepEqual(await files(), before);
  assert.deepEqual(await cost(), previous);
  assert.equal(await db.mediaAsset.count(), 1);
});
