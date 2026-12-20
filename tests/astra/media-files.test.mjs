import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID, createHash } from 'node:crypto';
import {
  chmod,
  link,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  symlink,
  unlink,
  writeFile
} from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  filePartMissing,
  inspectFilePart,
  readFilePart,
  removeFilePart,
  rootIdentity,
  writeFilePart
} from '../../packages/media/src/astra/files.ts';

const base = fileURLToPath(new URL('../../.local/astra', import.meta.url));
const sample = Buffer.alloc(136721, 78);
const hash = (data) => createHash('sha256').update(data).digest('hex');
async function fixture(t) {
  await mkdir(base, { recursive: true, mode: 0o700 });
  const workspace = await mkdtemp(join(base, 'media-files-'));
  t.after(async () => {
    delete process.env.ASTRA_MEDIA_ROOT;
    assert.equal(dirname(workspace), base);
    await rm(workspace, { recursive: true, force: true });
  });
  const root = join(workspace, 'parts');
  await mkdir(root, { mode: 0o700 });
  process.env.ASTRA_MEDIA_ROOT = root;
  const key = await rootIdentity(),
    id = randomUUID(),
    generation = randomUUID();
  const path = join(root, id);
  const write = (onPrepared) => writeFilePart(id, generation, sample, key, onPrepared);
  return { workspace, root, path, key, id, generation, write };
}

test('prepare precedes publication and its proof remains valid after hard-link publication and retryable deletion', async (t) => {
  const { root, path, key, id, generation, write } = await fixture(t);
  let prepared;
  const proof = await write(async (item) => {
    prepared = item;
    assert.ok(Object.isFrozen(item));
    assert.equal(await filePartMissing(id, key), true);
    const names = await readdir(root);
    assert.equal(names.length, 1);
    assert.match(names[0], /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/);
    assert.notEqual(names[0], id);
    assert.equal(hash(await readFile(join(root, names[0]))), hash(sample));
  });
  assert.deepEqual(proof, prepared);
  assert.deepEqual(proof, {
    id,
    generation,
    bytes: sample.length,
    hash: hash(sample),
    identity: proof.identity
  });
  assert.match(proof.identity, /^[a-f0-9]{64}$/);
  assert.equal(await rootIdentity(), key);
  assert.deepEqual(await readdir(root), [id]);
  assert.equal((await lstat(path)).nlink, 1);
  assert.equal((await lstat(path)).mode & 0o777, 0o600);
  assert.equal(await filePartMissing(id, key), false);
  assert.equal(hash(await readFilePart(prepared, key)), proof.hash);
  assert.deepEqual(await inspectFilePart(proof, key), proof);
  assert.equal(await removeFilePart(proof, key), 'removed');
  assert.equal(await filePartMissing(id, key), true);
  assert.equal(await removeFilePart(proof, key), 'missing');
  await assert.rejects(readFilePart(proof, key));
  await assert.rejects(inspectFilePart(proof, key));
  assert.deepEqual(await readdir(root), []);
});

test('only canonical, pre-existing trusted directories are accepted', async (t) => {
  const { workspace, root } = await fixture(t);
  delete process.env.ASTRA_MEDIA_ROOT;
  await assert.rejects(rootIdentity());
  const absent = join(workspace, 'absent');
  const alias = join(workspace, 'alias');
  await symlink(root, alias);
  for (const invalid of ['.', '/', absent, root + '/', root + '/../parts', alias]) {
    process.env.ASTRA_MEDIA_ROOT = invalid;
    await assert.rejects(rootIdentity());
  }
  await assert.rejects(lstat(absent), { code: 'ENOENT' });
  process.env.ASTRA_MEDIA_ROOT = root;
  await chmod(root, 0o770);
  await assert.rejects(rootIdentity());
  await chmod(root, 0o700);
  await chmod(workspace, 0o777);
  await assert.rejects(rootIdentity());
});

test('unsafe file IDs, generations, digest shapes and sizes fail before any filesystem mutation', async (t) => {
  const { root, id, generation, key } = await fixture(t);
  for (const raw of ['', '../' + id, id + '/x', id + '\0', 'A' + id.slice(1), 'not-a-uuid']) {
    await assert.rejects(writeFilePart(raw, generation, sample, key));
    await assert.rejects(writeFilePart(id, raw, sample, key));
    await assert.rejects(filePartMissing(raw, key));
  }
  await assert.rejects(writeFilePart(id, id, sample, key));
  await assert.rejects(writeFilePart(id, generation, Buffer.alloc(0), key));
  await assert.rejects(writeFilePart(id, generation, sample, '0'.repeat(64)));
  const expected = { id, generation, hash: hash(sample), bytes: sample.length };
  for (const invalid of [
    { hash: 'bad' },
    { bytes: 0 },
    { bytes: 0.1 },
    { bytes: Number.MAX_SAFE_INTEGER },
    { id: '..' }
  ]) {
    await assert.rejects(inspectFilePart({ ...expected, ...invalid }, key));
    await assert.rejects(removeFilePart({ ...expected, identity: hash(sample), ...invalid }, key));
  }
  await assert.rejects(removeFilePart({ ...expected, identity: '' }, key));
  assert.deepEqual(await readdir(root), []);
});

test('a failing prepare callback leaves neither a published name nor a private temporary file', async (t) => {
  const { root, write } = await fixture(t);
  await assert.rejects(
    write(async () => {
      throw Error('metadata not committed');
    }),
    /metadata not committed/
  );
  assert.deepEqual(await readdir(root), []);
});

test('competing publication cannot overwrite a winner or delete any file it did not create', async (t) => {
  const { id, key, root, write } = await fixture(t);
  const other = Buffer.from('second writer');
  let winner;
  await assert.rejects(
    write(async () => {
      winner = await writeFilePart(id, randomUUID(), other, key);
    }),
    { code: 'EEXIST' }
  );
  assert.deepEqual(await readdir(root), [id]);
  assert.deepEqual(await readFilePart(winner, key), other);
  await assert.rejects(write());
  assert.deepEqual(await readFilePart(winner, key), other);
});

test('wrong generation, hash, size and identity never authorize a read or a delete', async (t) => {
  const { write, key, path } = await fixture(t);
  const proof = await write();
  for (const patch of [
    { generation: randomUUID() },
    { hash: '0'.repeat(64) },
    { bytes: proof.bytes + 1 },
    { identity: 'f'.repeat(64) }
  ]) {
    const altered = { ...proof, ...patch };
    await assert.rejects(readFilePart(altered, key));
    await assert.rejects(removeFilePart(altered, key));
    assert.equal(hash(await readFile(path)), proof.hash);
  }
  const tampered = Buffer.alloc(sample.length, 1);
  await writeFile(path, tampered);
  await assert.rejects(readFilePart(proof, key));
  await assert.rejects(removeFilePart(proof, key));
  await assert.rejects(inspectFilePart(proof, key));
  assert.equal(hash(await readFile(path)), hash(tampered));
});

test('an identical copy at the same path requires explicit offline re-registration', async (t) => {
  const { write, key, path, workspace } = await fixture(t);
  const prior = await write();
  await rename(path, join(workspace, 'prior'));
  await writeFile(path, sample, { mode: 0o600 });
  await assert.rejects(readFilePart(prior, key));
  await assert.rejects(removeFilePart(prior, key));
  const { id, generation, bytes, hash: expected } = prior;
  const renewed = await inspectFilePart({ id, generation, bytes, hash: expected }, key);
  assert.notEqual(renewed.identity, prior.identity);
  assert.equal(hash(await readFilePart(renewed, key)), expected);
  assert.equal(await removeFilePart(renewed, key), 'removed');
});

test('symbolic links, dangling links, hard links, unsafe permissions and directories never count as absent', async (t) => {
  const { write, key, path, workspace, id } = await fixture(t);
  const proof = await write();
  async function reject() {
    assert.equal(await filePartMissing(id, key), false);
    await assert.rejects(readFilePart(proof, key));
    await assert.rejects(removeFilePart(proof, key));
    await assert.rejects(inspectFilePart(proof, key));
  }
  const alias = join(workspace, 'alias');
  await link(path, alias);
  await reject();
  await unlink(alias);
  await chmod(path, 0o660);
  await reject();
  await rename(path, alias);
  await symlink(alias, path);
  await reject();
  assert.equal(hash(await readFile(alias)), proof.hash);
  await unlink(path);
  await symlink(join(workspace, 'absent'), path);
  await reject();
  await unlink(path);
  await mkdir(path);
  await reject();
  assert.ok((await lstat(path)).isDirectory());
});

test('a missing or replaced root cannot authorize any access, including a missing-file acknowledgement', async (t) => {
  const { root, workspace, path, key, id, write } = await fixture(t);
  const proof = await write();
  await rename(root, join(workspace, 'previous-root'));
  await assert.rejects(removeFilePart(proof, key));
  await assert.rejects(filePartMissing(id, key));
  await mkdir(root, { mode: 0o700 });
  const fresh = await rootIdentity();
  assert.notEqual(fresh, key);
  await assert.rejects(filePartMissing(id, key));
  await assert.rejects(removeFilePart(proof, key));
  await assert.rejects(write());
  await writeFile(path, sample, { mode: 0o600 });
  await assert.rejects(readFilePart(proof, fresh));
  await assert.rejects(removeFilePart(proof, fresh));
  await assert.rejects(inspectFilePart(proof, key));
  assert.notEqual((await inspectFilePart(proof, fresh)).identity, proof.identity);
  assert.equal(hash(await readFile(path)), proof.hash);
});

test('replacing the directory during prepare leaves its replacement untouched', async (t) => {
  const { workspace, root, write } = await fixture(t);
  const moved = join(workspace, 'moved');
  let reserved;
  const sentinel = Buffer.from('belongs to replacement directory');
  await assert.rejects(
    write(async () => {
      [reserved] = await readdir(root);
      await rename(root, moved);
      await mkdir(root, { mode: 0o700 });
      await writeFile(join(root, reserved), sentinel);
    })
  );
  assert.deepEqual(await readdir(root), [reserved]);
  assert.deepEqual(await readFile(join(root, reserved)), sentinel);
  assert.deepEqual(await readdir(moved), []);
});

test('a replacement at the temporary pathname is never published or cleaned up as ours', async (t) => {
  const { workspace, root, write } = await fixture(t);
  const replacement = Buffer.from('different inode');
  let reserved;
  await assert.rejects(
    write(async () => {
      [reserved] = await readdir(root);
      const path = join(root, reserved);
      await rename(path, join(workspace, 'ours'));
      await writeFile(path, replacement, { mode: 0o600 });
    })
  );
  assert.deepEqual(await readdir(root), [reserved]);
  assert.deepEqual(await readFile(join(root, reserved)), replacement);
});

test('mutating or hard-linking a staged file during prepare prevents publication', async (t) => {
  const { workspace, root, write } = await fixture(t);
  for (const action of ['mutate', 'link']) {
    await assert.rejects(
      write(async () => {
        const [name] = await readdir(root);
        const temp = join(root, name);
        if (action === 'mutate') await writeFile(temp, Buffer.alloc(sample.length, 11));
        else await link(temp, join(workspace, 'extra'));
      })
    );
    assert.deepEqual(await readdir(root), []);
  }
  assert.equal(hash(await readFile(join(workspace, 'extra'))), hash(sample));
});
