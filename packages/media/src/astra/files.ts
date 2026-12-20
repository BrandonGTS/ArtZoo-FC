import { createHash, randomUUID } from 'node:crypto';
import { constants, fstatSync, lstatSync, unlinkSync, type BigIntStats } from 'node:fs';
import { link, lstat, open, stat, type FileHandle } from 'node:fs/promises';
import { PHOTO_RULES } from '../photo-contract.js';
import { boundHash, trustedMediaDirectoryIdentity } from '../directory-identity.js';

export type FileProof = {
  id: string;
  generation: string;
  bytes: number;
  hash: string;
  identity: string;
};
type Part = Omit<FileProof, 'identity'>;
type Root = { path: string; dir: FileHandle; prefix: string; identity: string };

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const digest = (s: string) => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s);
const maxBytes = 2 * PHOTO_RULES.maxBytes;
const flags = constants.O_NOFOLLOW | constants.O_NONBLOCK;
function requirePart({ id, generation, bytes, hash }: Part): Part {
  if (
    typeof id !== 'string' ||
    !uuid.test(id) ||
    typeof generation !== 'string' ||
    !uuid.test(generation) ||
    id === generation ||
    !Number.isSafeInteger(bytes) ||
    bytes <= 0 ||
    bytes > maxBytes ||
    !digest(hash)
  )
    throw Error('ASTRA_MEDIA_PART');
  return { id, generation, bytes, hash };
}

function physical(s: BigIntStats) {
  return [String(s.dev), String(s.ino), String(s.uid), String(s.birthtimeNs)];
}

function sameFile(a: BigIntStats, b: BigIntStats) {
  return a.dev === b.dev && a.ino === b.ino && a.uid === b.uid && a.birthtimeNs === b.birthtimeNs;
}

async function checkRoot(root: Root) {
  const trusted = await trustedMediaDirectoryIdentity(root.path);
  const held = await root.dir.stat({ bigint: true });
  const pinned = await stat(root.prefix, { bigint: true });
  if (
    process.env.ASTRA_MEDIA_ROOT !== root.path ||
    !pinned.isDirectory() ||
    !sameFile(held, pinned) ||
    trusted.some((field, index) => field !== physical(held)[index]) ||
    boundHash(['astra-root-v1', root.path, ...physical(held)]) !== root.identity
  )
    throw Error('ASTRA_MEDIA_ROOT_CHANGED');
}

async function inRoot<T>(expected: string | null, work: (root: Root) => Promise<T>) {
  const path = process.env.ASTRA_MEDIA_ROOT;
  if (!path || process.platform !== 'linux') throw Error('ASTRA_MEDIA_ROOT');
  await trustedMediaDirectoryIdentity(path);
  const dir = await open(path, constants.O_RDONLY | constants.O_DIRECTORY | flags);
  try {
    const identity = boundHash(['astra-root-v1', path, ...physical(await dir.stat({ bigint: true }))]);
    if (expected !== null && expected !== identity) throw Error('ASTRA_MEDIA_ROOT_CHANGED');
    // Keep lookups beneath the checked directory even if its configured pathname is replaced.
    const root = { path, dir, identity, prefix: '/proc/self/fd/' + dir.fd };
    await checkRoot(root);
    return await work(root);
  } finally {
    await dir.close();
  }
}

export async function rootIdentity(): Promise<string> {
  return inRoot(null, async (root) => root.identity);
}

function regular(info: BigIntStats, links = 1n) {
  if (
    !info.isFile() ||
    info.nlink !== links ||
    info.uid !== BigInt(process.getuid!()) ||
    (info.mode & 0o022n) !== 0n
  )
    throw Error('ASTRA_MEDIA_UNTRUSTED_FILE');
}

function unchanged(a: BigIntStats, b: BigIntStats) {
  if (!sameFile(a, b) || a.size !== b.size || a.ctimeNs !== b.ctimeNs || a.mtimeNs !== b.mtimeNs)
    throw Error('ASTRA_MEDIA_FILE_CHANGED');
}

function identify(part: Part, root: Root, s: BigIntStats): FileProof {
  const identity = boundHash([
    'astra-part-v1',
    root.identity,
    part.id,
    part.generation,
    part.bytes,
    part.hash,
    ...physical(s),
    String(s.mtimeNs)
  ]);
  return Object.freeze({ ...part, identity });
}

// Keep the final descriptor / leaf check and unlink together in one event-loop turn.
// No general atomic compare-and-unlink exists here. The namespace is private and ids are never reused.
function atLeaf(file: FileHandle, path: string, links = 1n) {
  const held = fstatSync(file.fd, { bigint: true });
  const named = lstatSync(path, { bigint: true });
  regular(held, links);
  regular(named, links);
  unchanged(held, named);
  return held;
}

async function verify(root: Root, file: FileHandle, path: string, part: Part, collect: boolean) {
  const start = atLeaf(file, path);
  if (start.size !== BigInt(part.bytes)) throw Error('ASTRA_MEDIA_SIZE');
  const hash = createHash('sha256');
  const buffer = Buffer.alloc(collect ? part.bytes : Math.min(65536, part.bytes));
  for (let offset = 0; offset < part.bytes;) {
    const index = collect ? offset : 0;
    const count = Math.min(buffer.length, part.bytes - offset);
    const { bytesRead } = await file.read(buffer, index, count, offset);
    if (!bytesRead) throw Error('ASTRA_MEDIA_SHORT_READ');
    hash.update(buffer.subarray(index, index + bytesRead));
    offset += bytesRead;
  }
  if (hash.digest('hex') !== part.hash) throw Error('ASTRA_MEDIA_CONTENT');
  await checkRoot(root);
  unchanged(start, atLeaf(file, path));
  return { proof: identify(part, root, start), start, buffer };
}

async function findLeaf(path: string) {
  try {
    return await lstat(path, { bigint: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return undefined;
  }
}

async function confirmMissing(root: Root, path: string) {
  await root.dir.sync();
  const missing = !(await findLeaf(path));
  await checkRoot(root);
  return missing;
}

export async function filePartMissing(id: string, expectedRoot: string): Promise<boolean> {
  if (typeof id !== 'string' || !uuid.test(id) || !digest(expectedRoot)) throw Error('ASTRA_MEDIA_PART');
  return inRoot(expectedRoot, async (root) => {
    const path = root.prefix + '/' + id;
    if (await findLeaf(path)) {
      await checkRoot(root);
      return false;
    }
    return confirmMissing(root, path);
  });
}

async function openPart<T>(
  part: Part,
  expectedRoot: string,
  work: (root: Root, file: FileHandle, path: string) => Promise<T>,
  missing?: () => T
): Promise<T> {
  if (!digest(expectedRoot)) throw Error('ASTRA_MEDIA_ROOT');
  return inRoot(expectedRoot, async (root) => {
    const path = root.prefix + '/' + part.id;
    const found = await findLeaf(path);
    if (!found) {
      if (missing && (await confirmMissing(root, path))) return missing();
      throw Error('ASTRA_MEDIA_MISSING');
    }
    regular(found);
    const file = await open(path, constants.O_RDONLY | flags);
    try {
      unchanged(found, atLeaf(file, path));
      return await work(root, file, path);
    } finally {
      await file.close();
    }
  });
}

export async function inspectFilePart(expected: Part, expectedRoot: string): Promise<FileProof> {
  const part = requirePart(expected);
  return openPart(
    part,
    expectedRoot,
    async (root, file, path) => (await verify(root, file, path, part, false)).proof
  );
}

export async function readFilePart(proof: FileProof, expectedRoot: string): Promise<Buffer> {
  const part = requirePart(proof),
    { identity } = proof;
  if (!digest(identity)) throw Error('ASTRA_MEDIA_IDENTITY');
  return openPart(part, expectedRoot, async (root, file, path) => {
    const read = await verify(root, file, path, part, true);
    if (read.proof.identity !== identity) throw Error('ASTRA_MEDIA_IDENTITY');
    return read.buffer;
  });
}

export async function removeFilePart(proof: FileProof, expectedRoot: string): Promise<'removed' | 'missing'> {
  const part = requirePart(proof),
    { identity } = proof;
  if (!digest(identity)) throw Error('ASTRA_MEDIA_IDENTITY');
  return openPart<'removed' | 'missing'>(
    part,
    expectedRoot,
    async (root, file, path) => {
      const read = await verify(root, file, path, part, false);
      if (read.proof.identity !== identity) throw Error('ASTRA_MEDIA_IDENTITY');
      unchanged(read.start, atLeaf(file, path));
      unlinkSync(path);
      const gone = await file.stat({ bigint: true });
      if (gone.nlink !== 0n || !sameFile(gone, read.start)) throw Error('ASTRA_MEDIA_DELETE_UNCERTAIN');
      await root.dir.sync();
      await checkRoot(root);
      if (await findLeaf(path)) throw Error('ASTRA_MEDIA_DELETE_UNCERTAIN');
      return 'removed';
    },
    () => 'missing'
  );
}

export async function writeFilePart(
  id: string,
  generation: string,
  data: Buffer,
  expectedRoot: string,
  onPrepared?: (proof: FileProof) => Promise<void>
): Promise<FileProof> {
  if (!Buffer.isBuffer(data) || !data.length || data.length > maxBytes || !digest(expectedRoot))
    throw Error('ASTRA_MEDIA_PART');
  const part = requirePart({
    id,
    generation,
    bytes: data.length,
    hash: createHash('sha256').update(data).digest('hex')
  });
  return inRoot(expectedRoot, async (root) => {
    const target = root.prefix + '/' + part.id;
    const temporary = root.prefix + '/' + randomUUID();
    if (temporary === target || (await findLeaf(target))) throw Error('ASTRA_MEDIA_EXISTS');
    const file = await open(
      temporary,
      flags | constants.O_CREAT | constants.O_EXCL | constants.O_RDWR,
      0o600
    );
    let clean = true;
    try {
      await file.writeFile(data);
      await file.sync();
      await root.dir.sync();
      const { proof, start } = await verify(root, file, temporary, part, false);
      if (onPrepared) await onPrepared(proof);
      await checkRoot(root);
      unchanged(start, atLeaf(file, temporary));
      // Hard linking is an atomic no-replace publication. Only this pair may have two links.
      await link(temporary, target);
      const published = atLeaf(file, target, 2n);
      unchanged(published, atLeaf(file, temporary, 2n));
      unlinkSync(temporary);
      clean = false;
      await root.dir.sync();
      await checkRoot(root);
      if (identify(part, root, atLeaf(file, target)).identity !== proof.identity)
        throw Error('ASTRA_MEDIA_FILE_CHANGED');
      return proof;
    } finally {
      try {
        if (clean) {
          // A failed callback or competing publisher can never authorize deleting a replacement.
          const named = lstatSync(temporary, { bigint: true, throwIfNoEntry: false });
          if (named && named.isFile() && sameFile(named, fstatSync(file.fd, { bigint: true }))) {
            unlinkSync(temporary);
            await root.dir.sync();
          }
        }
      } finally {
        await file.close();
      }
    }
  });
}
