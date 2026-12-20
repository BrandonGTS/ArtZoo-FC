import { lock, lockAll, type Tx, type Album } from '@artzoo/db/astra';
import {
  assertVersion,
  conflict,
  forbidden,
  id,
  missing,
  reject,
  text,
  type Context,
  type Registry
} from '../contract';
import { imageId, imageUrl, setImages, detachImages } from '../media/references';
import { removal } from '../content';
import { catalogLock, permissions, settings, audience } from './policy';
import { calendar } from '../activities/gate';
import { claimPeriod, albumName, expectAlbumActor } from './link';
import { withdraw } from './featured';

const receipt = { id: true, version: true } as const;
const subject = 'album-photo';
const increment = { increment: 1 };
async function current(tx: Tx, ctx: Context) {
  const albumId = id(ctx.body.id);
  await lock(tx, catalogLock);
  const album = await tx.album.findFirst({ where: { id: albumId, deletedAt: null } });
  return album ?? missing();
}

async function create(tx: Tx, ctx: Context) {
  const creatorId = expectAlbumActor(ctx).id;
  const row = ctx.body.activityId !== undefined ? await claimPeriod(tx, ctx) : undefined;
  const data = settings(ctx.body, row ? { id: row.id, name: albumName(row.title) } : undefined);
  if (!row) await lock(tx, catalogLock);
  return tx.album.create({
    data: { ...data, activityId: row?.id, creatorId, createdAt: ctx.now },
    select: receipt
  });
}

async function edit(tx: Tx, ctx: Context) {
  const actorId = expectAlbumActor(ctx).id;
  const album = await current(tx, ctx);
  if (actorId !== album.creatorId) forbidden();
  assertVersion(ctx.body.version, album.version);
  if (
    album.activityId &&
    (ctx.body.activityId !== album.activityId ||
      ctx.body.uploadMode !== 'activity' ||
      ctx.body.category !== album.category)
  )
    forbidden();
  const data = settings(ctx.body, album.activityId ? { id: album.activityId, name: album.name } : undefined);
  if (data.visibility !== album.visibility) {
    const photos = await tx.albumPhoto.findMany({
      where: { albumId: album.id, deletedAt: null },
      select: { id: true, mediaId: true }
    });
    await lockAll(
      tx,
      photos.map((p) => 'media:' + p.mediaId)
    );
    for (let i = 0; i < photos.length; i += 400) {
      const ids = photos.slice(i, i + 400).map((p) => p.id);
      const result = await tx.mediaUse.updateMany({
        where: { subject, targetId: { in: ids } },
        data: { audience: audience(data.visibility) }
      });
      if (result.count !== ids.length) conflict('请先检查相册照片是否齐全。');
    }
    if (data.visibility !== 'PUBLIC') await withdraw(tx, album.id);
    await tx.audit.create({
      data: {
        actorId,
        action: 'album.visibility',
        targetId: album.id,
        reason: '修改可见范围',
        before: { visibility: album.visibility },
        after: { visibility: data.visibility }
      }
    });
  }
  return tx.album.update({ where: { id: album.id }, data: { ...data, version: increment }, select: receipt });
}

function files(input: unknown) {
  if (!Array.isArray(input) || !input.length || input.length > 10)
    reject('VALIDATION_ERROR', '每批请选择 1 到 10 张照片。', 400, 'photos');
  const items = input.map((item: unknown) => {
    if (!item || typeof item !== 'object' || !('name' in item) || !('url' in item))
      reject('VALIDATION_ERROR', '请选择照片。', 400, 'photos');
    const name = text(item.name, 'name', 180);
    if (/[\\/\r\n\u202a-\u202e\u2066-\u2069]/u.test(name))
      reject('VALIDATION_ERROR', '请检查照片文件名。', 400, 'name');
    return { name, mediaId: imageId(item.url) };
  });
  if (new Set(items.map((x) => x.mediaId)).size !== items.length)
    reject('VALIDATION_ERROR', '请不要重复选择同一张照片。', 400, 'photos');
  return items;
}
async function upload(tx: Tx, ctx: Context) {
  await calendar(tx, ctx);
  const actor = expectAlbumActor(ctx);
  const album = await current(tx, ctx);
  if (!(await permissions(tx, album, actor)).canUpload) forbidden();
  assertVersion(ctx.body.version, album.version);
  const pending = files(ctx.body.photos);
  const media = pending.map((p) => p.mediaId);
  await lockAll(
    tx,
    media.map((key) => 'media:' + key)
  );
  const assets = await tx.mediaAsset.findMany({
    where: { id: { in: media } },
    select: { ownerId: true, kind: true, albumPhoto: { select: { id: true } } }
  });
  if (assets.length !== media.length) missing();
  if (assets.some((row) => row.ownerId !== actor.id || row.kind !== 'album')) forbidden();
  if (assets.some((row) => row.albumPhoto)) conflict('照片已经使用过，请重新选择照片。');
  const photoIds: string[] = [];
  for (const entry of pending) {
    const photo = await tx.albumPhoto.create({
      data: { ...entry, albumId: album.id, uploaderId: actor.id, createdAt: ctx.now },
      select: { id: true }
    });
    await setImages(
      tx,
      { subject, targetId: photo.id, ownerId: actor.id, kind: 'album', audience: audience(album.visibility) },
      [imageUrl(entry.mediaId)]
    );
    photoIds.push(photo.id);
  }
  const saved = await tx.album.update({
    where: { id: album.id },
    data: { version: increment, coverPhotoId: album.coverPhotoId ?? photoIds[0] },
    select: receipt
  });
  return { ...saved, photoIds };
}
async function cover(tx: Tx, ctx: Context) {
  const actorId = expectAlbumActor(ctx).id;
  const album = await current(tx, ctx);
  if (album.creatorId !== actorId) forbidden();
  assertVersion(ctx.body.version, album.version);
  const photoId = id(ctx.body.photoId, 'photoId');
  if (
    !(await tx.albumPhoto.findFirst({
      where: { id: photoId, albumId: album.id, deletedAt: null },
      select: { id: true }
    }))
  )
    missing();
  return tx.album.update({
    where: { id: album.id },
    data: { version: increment, coverPhotoId: photoId },
    select: receipt
  });
}

function selection(input: unknown) {
  if (input === undefined) return;
  if (!Array.isArray(input) || !input.length || input.length > 24)
    reject('VALIDATION_ERROR', '请选择 1 到 24 张照片。', 400, 'photoIds');
  const ids = input.map((key) => id(key, 'photoIds'));
  if (new Set(ids).size !== ids.length)
    reject('VALIDATION_ERROR', '不能多次选择同一张照片。', 400, 'photoIds');
  return ids;
}

async function remove(tx: Tx, ctx: Context) {
  const actor = expectAlbumActor(ctx);
  const album = await current(tx, ctx);
  const ids = selection(ctx.body.photoIds);
  const photos = await tx.albumPhoto.findMany({
    where: { albumId: album.id, deletedAt: null, ...(ids ? { id: { in: ids } } : {}) },
    select: { id: true, uploaderId: true }
  });
  if (ids && photos.length !== ids.length) missing();
  const other = photos.find((p) => p.uploaderId !== actor.id);
  const ownerId = ids ? (other?.uploaderId ?? actor.id) : album.creatorId;
  const { intent, reason } = removal(actor, ownerId, ctx.body, { max: 500 });
  if (!ids && intent === 'delete' && (await permissions(tx, album, actor)).hasContributors)
    conflict('有人为这本相册上传过照片，不能删除整本相册。');
  assertVersion(ctx.body.version, album.version);
  await withdraw(tx, album.id, ids);
  await tx.albumPhoto.updateMany({
    where: { albumId: album.id, deletedAt: null, ...(ids ? { id: { in: ids } } : {}) },
    data: { deletedAt: ctx.now }
  });
  await detachImages(
    tx,
    subject,
    photos.map((p) => p.id),
    0
  );
  const coverPhotoId = ids ? await fallback(tx, album, ids) : null;
  const saved = await tx.album.update({
    where: { id: album.id },
    data: {
      version: increment,
      coverPhotoId,
      ...(!ids && { deletedAt: ctx.now })
    },
    select: receipt
  });
  const targets = ids ? photos : [{ id: album.id, uploaderId: album.creatorId }];
  await tx.audit.createMany({
    data: targets.map((target) => ({
      actorId: actor.id,
      targetId: target.id,
      reason,
      action: (ids ? 'album.photo.' : 'album.') + (target.uploaderId === actor.id ? 'delete' : intent),
      before: { albumId: album.id, authorId: target.uploaderId, version: album.version },
      after: { version: saved.version, removed: photos.length }
    }))
  });
  return saved;
}
async function fallback(tx: Tx, album: Album, ids: string[]) {
  if (album.coverPhotoId && !ids.includes(album.coverPhotoId)) return album.coverPhotoId;
  const first = await tx.albumPhoto.findFirst({
    where: { albumId: album.id, deletedAt: null },
    orderBy: { seq: 'asc' },
    select: { id: true }
  });
  return first?.id ?? null;
}

export const albumWrites: Registry = {
  'albums/create': { access: 'user', write: true, run: create },
  'albums/edit': { access: 'user', write: true, run: edit },
  'albums/upload': { access: 'user', write: true, run: upload },
  'albums/cover': { access: 'user', write: true, run: cover },
  'albums/remove': { access: 'user', write: true, run: remove }
};
