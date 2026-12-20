import { getDatabase, lock, transaction, type MediaPart, type Prisma } from '@artzoo/db/astra';
import { filePartMissing, inspectFilePart, removeFilePart } from './files.js';
import { proof, registeredRoot } from './ledger.js';

export function dueMedia(now: Date): Prisma.MediaAssetWhereInput {
  return {
    stage: { not: 'REMOVED' },
    refs: { none: {} },
    expiresAt: { lte: now },
    OR: [{ retryAt: null }, { retryAt: { lte: now } }]
  };
}
export function reclaimable(now: Date) {
  return getDatabase().mediaAsset.findMany({
    where: dueMedia(now),
    orderBy: [{ expiresAt: 'asc' }, { id: 'asc' }],
    select: { id: true },
    take: 50
  });
}

async function claim(id: string, now: Date) {
  return transaction(async (tx) => {
    await lock(tx, 'media:' + id);
    const row = await tx.mediaAsset.findFirst({ where: { id, ...dueMedia(now) }, include: { parts: true } });
    if (!row) return null;
    if (row.parts.length !== 3) throw Error('MEDIA_INCOMPLETE');
    const root = await registeredRoot(tx);
    const lease = { id, stage: 'REMOVING' as const, retryAt: new Date(now.getTime() + 600000) };
    await tx.mediaAsset.update({
      where: { id },
      data: { stage: lease.stage, retryAt: lease.retryAt, attempts: { increment: 1 } }
    });
    return { row, root, lease };
  });
}

async function removePart(task: NonNullable<Awaited<ReturnType<typeof claim>>>, part: MediaPart, now: Date) {
  if (part.removedAt) return;
  const { row, lease, root } = task;
  const db = getDatabase();
  const where = { id: part.id, removedAt: null, media: lease };
  const absent = await filePartMissing(part.id, root);
  if (!part.removingAt) {
    // An externally missing published file is not evidence of a successful deletion.
    if (absent && row.stage !== 'WRITING' && part.identity) throw Error('MEDIA_MISSING_BEFORE_REMOVAL');
    if (!absent && !part.identity) throw Error('MEDIA_UNBOUND');
    if (!absent) {
      const expected = proof(part, row.generation);
      if ((await inspectFilePart(expected, root)).identity !== expected.identity)
        throw Error('MEDIA_IDENTITY_CHANGED');
    }
    await db.mediaPart.update({ where, data: { removingAt: now } });
  }
  if (!absent) {
    const result = await removeFilePart(proof(part, row.generation), root);
    if (result !== 'removed' && !part.removingAt) throw Error('MEDIA_DELETE_UNCERTAIN');
  }
  if (!(await filePartMissing(part.id, root))) throw Error('MEDIA_DELETE_UNCERTAIN');
  await db.mediaPart.update({ where, data: { removedAt: new Date() } });
}

// Never release the asset's capacity until all three tombstones are durable.
export async function reclaim(id: string, now = new Date()) {
  const task = await claim(id, now);
  if (!task) return false;
  const { row, lease } = task;
  try {
    for (const part of row.parts) await removePart(task, part, now);
    await transaction(async (tx) => {
      await lock(tx, 'media:' + id);
      await tx.mediaAsset.update({
        where: { ...lease, refs: { none: {} }, parts: { every: { removedAt: { not: null } } } },
        data: { stage: 'REMOVED', removedAt: new Date(), retryAt: null }
      });
    });
    return true;
  } catch (error) {
    const seconds = Math.min(3600, 30 * 2 ** Math.min(row.attempts, 7));
    await getDatabase().mediaAsset.updateMany({
      where: lease,
      data: { retryAt: new Date(now.getTime() + seconds * 1000) }
    });
    throw error;
  }
}
