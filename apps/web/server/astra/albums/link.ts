import { lock, lockShared, type Activity, type Tx } from '@artzoo/db/astra';
import { calendar } from '../activities/gate';
import { conflict, forbidden, id, missing, reject, signed, type Actor, type Context } from '../contract';
import { catalogLock } from './policy';

export const albumName = (title: string) => '活动关联 - ' + title;
export const albumCategory = (kind: string) => (kind === 'offline' ? '线下' : '活动');
export function expectAlbumActor(ctx: Context) {
  const actor = signed(ctx);
  if (ctx.body.expectedViewer !== undefined && ctx.body.expectedViewer !== actor.id)
    reject('SESSION_CHANGED', '账号已切换，请重新查看相册。', 409);
  return actor;
}

export async function requestedAlbum(tx: Tx, ctx: Context) {
  const selected = ctx.body.createAlbum;
  if (selected === undefined || selected === false) return false;
  if (selected !== true) reject('VALIDATION_ERROR', '请选择是否同时建册。');
  await lock(tx, catalogLock);
  return true;
}

// Called after a successful activity creation in the very same transaction.
// Private by default. In a series this always refers to the first period.
export async function createForHost(tx: Tx, id: string) {
  const row = await tx.activity.findUniqueOrThrow({
    where: { id },
    select: { creatorId: true, title: true, kind: true, createdAt: true }
  });
  const album = await tx.album.create({
    data: {
      creatorId: row.creatorId,
      activityId: id,
      name: albumName(row.title),
      category: albumCategory(row.kind),
      visibility: 'MEMBERS',
      uploadMode: 'activity',
      createdAt: row.createdAt
    },
    select: { id: true }
  });
  return { albumId: album.id };
}

export async function selectable(tx: Tx, ctx: Context) {
  const actor = signed(ctx);
  if (actor.membership !== 'MEMBER') return { items: [] };
  await calendar(tx, ctx);
  await lockShared(tx, catalogLock);
  const cursor = ctx.query.get('cursor');
  const rows = await tx.activity.findMany({
    where: { creatorId: actor.id, canceledAt: null, album: null },
    select: { id: true, title: true, kind: true, startsAt: true, periodNumber: true },
    orderBy: [{ startsAt: 'desc' }, { id: 'desc' }],
    ...(cursor !== null ? { cursor: { id: id(cursor, 'cursor') }, skip: 1 } : {}),
    take: 101
  });
  const items = rows.slice(0, 100).map((r) => ({
    id: r.id,
    title: r.title,
    scene: r.kind === 'offline' ? 'OFFLINE' : 'GAME',
    startsAt: r.startsAt,
    ...(r.periodNumber ? { periodNumber: r.periodNumber } : {})
  }));
  return { items, ...(rows.length > 100 ? { next: items.at(-1)?.id } : {}) };
}

export async function claimPeriod(tx: Tx, ctx: Context) {
  const actor = expectAlbumActor(ctx);
  if (actor.membership !== 'MEMBER') forbidden();
  const key = id(ctx.body.activityId, 'activityId');
  await calendar(tx, ctx);
  await lock(tx, catalogLock);
  const row = await tx.activity.findUnique({
    where: { id: key },
    select: {
      id: true,
      title: true,
      kind: true,
      creatorId: true,
      canceledAt: true,
      album: { select: { id: true } }
    }
  });
  if (!row) missing();
  if (row.creatorId !== actor.id) forbidden();
  if (row.canceledAt || row.album) conflict('该场次已取消或已有关联相册。');
  if (ctx.body.category !== albumCategory(row.kind) || ctx.body.uploadMode !== 'activity')
    reject('VALIDATION_ERROR', '请选择与活动对应的分类和有效报名上传。');
  return row;
}

export async function relatedAlbum(tx: Tx, row: Activity, viewer: Actor | null) {
  await lockShared(tx, catalogLock);
  return (
    (await tx.album.findFirst({
      where: { activityId: row.id, deletedAt: null, ...(!viewer ? { visibility: 'PUBLIC' } : {}) },
      select: { id: true, name: true }
    })) ?? undefined
  );
}
