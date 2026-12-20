import { lock, lockShared, type Tx } from '@artzoo/db/astra';
import {
  assertVersion,
  choice,
  forbidden,
  id,
  missing,
  signed,
  type Context,
  type Registry
} from '../contract';
import { imageUrl } from '../media/references';
import { catalogLock } from './policy';

const key = 'site';
const online = { deletedAt: null, album: { visibility: 'PUBLIC', deletedAt: null } } as const;
const boardVersion = async (tx: Tx) => (await tx.featuredBoard.findUnique({ where: { key } }))?.version ?? 0;
function advance(tx: Tx) {
  return tx.featuredBoard.upsert({
    where: { key },
    create: { key, version: 1 },
    update: { version: { increment: 1 } },
    select: { version: true }
  });
}
// Caller holds the directory lock. Gaps in the display order are harmless.
export async function withdraw(tx: Tx, albumId: string, ids?: string[]) {
  const removed = await tx.featuredPhoto.deleteMany({
    where: {
      photo: { albumId },
      ...(ids ? { photoId: { in: ids } } : {})
    }
  });
  if (removed.count) await advance(tx);
}

async function list(tx: Tx) {
  await lockShared(tx, catalogLock);
  const entries = await tx.featuredPhoto.findMany({
    where: { photo: online },
    orderBy: { position: 'asc' },
    select: {
      photo: {
        select: {
          id: true,
          name: true,
          albumId: true,
          mediaId: true,
          album: { select: { name: true, _count: { select: { photos: { where: { deletedAt: null } } } } } }
        }
      }
    }
  });
  const items = entries.map(({ photo }) => ({
    albumId: photo.albumId,
    photoId: photo.id,
    key: photo.albumId + ':' + photo.id,
    name: photo.album.name,
    caption: photo.name,
    count: photo.album._count.photos,
    artwork: imageUrl(photo.mediaId),
    thumbnail: imageUrl(photo.mediaId, 'thumbnail')
  }));
  return { items, version: await boardVersion(tx) };
}

async function change(tx: Tx, ctx: Context) {
  const actorId = signed(ctx).id;
  const input = ctx.body;
  const albumId = id(input.albumId, 'albumId');
  const photoId = id(input.photoId, 'photoId');
  const action = choice(input.action, ['add', 'remove', 'up', 'down'] as const, 'action');
  await lock(tx, catalogLock);
  const chosen = await tx.albumPhoto.findFirst({
    where: { id: photoId, albumId, deletedAt: null, album: { deletedAt: null } },
    select: { album: { select: { visibility: true } } }
  });
  if (!chosen) missing();
  if (chosen.album.visibility !== 'PUBLIC') forbidden();
  const version = await boardVersion(tx);
  assertVersion(input.version, version);
  const current = await tx.featuredPhoto.findUnique({ where: { photoId } });
  if (action === 'add') {
    if (current) return { version };
    const tail = await tx.featuredPhoto.findFirst({ orderBy: { position: 'desc' } });
    await tx.featuredPhoto.create({ data: { photoId, position: (tail?.position ?? 0) + 1 } });
  } else if (action === 'remove') {
    if (!current) return { version };
    await tx.featuredPhoto.delete({ where: { photoId } });
  } else {
    if (!current) missing();
    const up = action === 'up';
    const other = await tx.featuredPhoto.findFirst({
      where: { position: up ? { lt: current.position } : { gt: current.position } },
      orderBy: { position: up ? 'desc' : 'asc' }
    });
    if (!other) return { version };
    // Position zero is reserved for the intermediate swap inside this transaction.
    await tx.featuredPhoto.update({ where: { photoId }, data: { position: 0 } });
    await tx.featuredPhoto.update({
      where: { photoId: other.photoId },
      data: { position: current.position }
    });
    await tx.featuredPhoto.update({ where: { photoId }, data: { position: other.position } });
  }
  const next = await advance(tx);
  await tx.audit.create({
    data: {
      actorId,
      action: 'album.feature.' + action,
      targetId: photoId,
      reason: '首页精选管理',
      before: { version },
      after: { albumId, version: next.version }
    }
  });
  return next;
}
export const albumFeatures: Registry = {
  'albums/featured': { access: 'public', run: list },
  'albums/feature': { access: 'admin', write: true, run: change }
};
