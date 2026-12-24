import { opendir } from 'node:fs/promises';
import { isOfflineTool, getDatabase, lock, Prisma, type Tx } from '@artzoo/db/astra';
import { inspectFilePart, rootIdentity, type FileProof } from './files.js';

const kinds = new Set([
  'avatar',
  'cover',
  'daily',
  'daily-reply',
  'album',
  'album-reply',
  'wish',
  'wish-reply',
  'activity',
  'prize'
]);
const maxParts = 10_000;
const maxBytes = 10_000_000_000;
const timeout = 240_000;
const pageSize = 128;
const digest = (value: string | null): value is string => value !== null && /^[a-f0-9]{64}$/.test(value);

function requireMaintenance() {
  const env = process.env;
  if (isOfflineTool(env)) return;
  if (env.ARTZOO_DEPLOYMENT_ENV !== 'local' || env.SSH_CLIENT || env.SSH_CONNECTION || env.SSH_TTY)
    throw Error('ASTRA_MEDIA_LOCAL_ONLY');
}

// A completed removal is immutable history. Validate every receipt in PostgreSQL,
// including failed uploads that never acquired an identity. Only live files need registration.
async function archivedParts(tx: Tx) {
  const [history] = await tx.$queryRaw<{ parts: bigint; invalid: boolean }[]>`
    SELECT COALESCE(SUM(n), 0)::bigint AS parts, COALESCE(bool_or(broken), false) AS invalid
    FROM (
      SELECT COUNT(p.id) AS n, (
        a."removedAt" IS NULL OR a."retryAt" IS NOT NULL
        OR a.kind NOT IN (${Prisma.join([...kinds])})
        OR EXISTS (SELECT 1 FROM "MediaUse" r WHERE r."mediaId" = a.id)
        OR COUNT(p.id) <> 3 OR COUNT(DISTINCT p.variant) <> 3 OR SUM(p.bytes) <> a.bytes
        OR bool_or(p."removedAt" IS NULL OR p."removingAt" IS NULL
          OR p.variant NOT IN ('original', 'preview', 'thumbnail')
          OR p.bytes <= 0 OR p.hash::text !~ '^[a-f0-9]{64}$'
          OR (p.identity IS NOT NULL AND p.identity::text !~ '^[a-f0-9]{64}$'))
      ) AS broken
      FROM "MediaAsset" a LEFT JOIN "MediaPart" p ON p."mediaId" = a.id
      WHERE a.stage = 'REMOVED'
      GROUP BY a.id
    ) receipts
  `;
  if (!history || history.invalid || !Number.isSafeInteger(Number(history.parts)))
    throw Error('ASTRA_MEDIA_REMOVAL_CONFLICT');
  return Number(history.parts);
}

async function manifest(tx: Tx) {
  const marker = await tx.astraSystem.findUnique({ where: { marker: 'astra' } });
  if (!marker || marker.version < 1) throw Error('ASTRA_MEDIA_SCHEMA');
  const root = await tx.mediaRoot.findUnique({ where: { name: 'primary' } });
  const removedParts = await archivedParts(tx);
  const total = await tx.mediaPart.count({ where: { media: { stage: 'READY' } } });
  const count = await tx.mediaAsset.count({ where: { stage: 'READY' } });
  if (total > maxParts || count * 3 > maxParts) throw Error('ASTRA_MEDIA_REGISTER_LIMIT');
  if (total !== count * 3) throw Error('ASTRA_MEDIA_INCOMPLETE');
  if (root ? !digest(root.identity) : count > 0 || removedParts > 0) throw Error('ASTRA_MEDIA_UNREGISTERED');
  const pending = await tx.mediaAsset.findFirst({
    where: { stage: { notIn: ['READY', 'REMOVED'] } },
    select: { id: true }
  });
  if (pending) throw Error('ASTRA_MEDIA_PENDING');
  const parts = new Map<string, FileProof>();
  const assets = new Map<string, { remaining: number; variants: Set<string> }>();
  let bytes = 0;
  let after: string | undefined;
  for (;;) {
    const rows = await tx.mediaPart.findMany({
      where: { media: { stage: 'READY' }, ...(after && { id: { gt: after } }) },
      orderBy: { id: 'asc' },
      take: pageSize,
      include: {
        media: {
          select: {
            kind: true,
            bytes: true,
            stage: true,
            generation: true,
            removedAt: true,
            retryAt: true
          }
        }
      }
    });
    if (!rows.length) break;
    for (const part of rows) {
      const { media, mediaId, id, identity, hash, variant } = part;
      if (!kinds.has(media.kind) || !digest(hash) || part.bytes <= 0)
        throw Error('ASTRA_MEDIA_INVALID_RECORD');
      const group = assets.get(mediaId) ?? {
        remaining: media.bytes,
        variants: new Set(['original', 'preview', 'thumbnail'])
      };
      if (!group.variants.delete(variant)) throw Error('ASTRA_MEDIA_INCOMPLETE');
      group.remaining -= part.bytes;
      assets.set(mediaId, group);
      if (media.stage !== 'READY' || media.removedAt || media.retryAt || part.removingAt || part.removedAt)
        throw Error('ASTRA_MEDIA_PENDING');
      if (!digest(identity)) throw Error('ASTRA_MEDIA_IDENTITY_MISSING');
      bytes += part.bytes;
      if (bytes > maxBytes) throw Error('ASTRA_MEDIA_REGISTER_LIMIT');
      parts.set(id, { id, hash, bytes: part.bytes, generation: media.generation, identity });
    }
    after = rows.at(-1)!.id;
    if (rows.length < pageSize) break;
  }
  if (parts.size !== total || assets.size !== count) throw Error('ASTRA_MEDIA_INCOMPLETE');
  for (const asset of assets.values())
    if (asset.remaining || asset.variants.size) throw Error('ASTRA_MEDIA_LEDGER');
  return { root, parts, bytes, removedParts };
}

async function confirmDirectory(expected: string, parts: Map<string, FileProof>) {
  if ((await rootIdentity()) !== expected) throw Error('ASTRA_MEDIA_ROOT_CHANGED');
  const directory = await opendir(/* turbopackIgnore: true */ process.env.ASTRA_MEDIA_ROOT!);
  let seen = 0;
  for await (const entry of directory) {
    if (!entry.isFile() || !parts.has(entry.name)) throw Error('ASTRA_MEDIA_UNTRACKED');
    seen++;
  }
  if (seen !== parts.size) throw Error('ASTRA_MEDIA_MISSING');
  if ((await rootIdentity()) !== expected) throw Error('ASTRA_MEDIA_ROOT_CHANGED');
}

async function run(register: boolean) {
  requireMaintenance();
  return getDatabase().$transaction(
    async (tx) => {
      const deadline = performance.now() + timeout;
      if (!register) await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      await tx.$executeRaw`SET LOCAL idle_in_transaction_session_timeout = '240s'`;
      await lock(tx, 'media:budget');
      // Refuse to proceed if a writer is still active. Freeze the full ledger, including reference changes.
      if (register)
        await tx.$executeRaw`LOCK TABLE "MediaRoot", "MediaAsset", "MediaPart", "MediaUse" IN SHARE ROW EXCLUSIVE MODE NOWAIT`;
      const { root, parts, bytes, removedParts } = await manifest(tx);
      if (register && !root) throw Error('ASTRA_MEDIA_UNREGISTERED');
      const current = await rootIdentity();
      const inspect = (part: FileProof) => {
        if (performance.now() >= deadline) throw Error('ASTRA_MEDIA_REGISTER_TIMEOUT');
        return inspectFilePart(part, current);
      };
      const rootChanged = Boolean(root && root.identity !== current);
      const changed = new Map<string, string>();
      await confirmDirectory(current, parts);
      for (const part of parts.values()) {
        const actual = await inspect(part);
        if (actual.identity !== part.identity) changed.set(part.id, actual.identity);
      }
      await confirmDirectory(current, parts);
      const report = { parts: parts.size, bytes, removedParts, rootChanged, changedParts: changed.size };
      if (!root) return { ...report, status: 'empty' as const };
      if (!rootChanged && !changed.size) return { ...report, status: 'consistent' as const };
      if (!register) return { ...report, status: 'changed' as const };

      for (const [id, identity] of changed) {
        const old = parts.get(id)!;
        const written = await tx.mediaPart.update({
          where: {
            id,
            identity: old.identity,
            hash: old.hash,
            bytes: old.bytes,
            removingAt: null,
            removedAt: null,
            media: { generation: old.generation, stage: 'READY' }
          },
          data: { identity },
          select: { identity: true, hash: true, bytes: true }
        });
        if (written.identity !== identity || written.bytes !== old.bytes || written.hash !== old.hash)
          throw Error('ASTRA_MEDIA_LEDGER');
      }
      if (rootChanged) {
        const saved = await tx.mediaRoot.update({ where: root, data: { identity: current } });
        if (saved.identity !== current) throw Error('ASTRA_MEDIA_ROOT_CHANGED');
      }

      // A second read of every part, including unchanged ones, precedes the single commit.
      for (const part of parts.values()) {
        const actual = await inspect(part);
        if (actual.identity !== (changed.get(part.id) ?? part.identity))
          throw Error('ASTRA_MEDIA_FILE_CHANGED');
      }
      await confirmDirectory(current, parts);
      return { ...report, status: 'registered' as const };
    },
    { isolationLevel: 'ReadCommitted', timeout, maxWait: 5000 }
  );
}

export async function checkRegistration() {
  return run(false);
}

/** Offline maintenance only. Never call from a web request, startup, or the worker. */
export async function registerRestoredMedia() {
  return run(true);
}
