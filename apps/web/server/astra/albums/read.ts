import { lockShared, type Prisma, type Tx } from '@artzoo/db/astra';
import { toBeijingParts } from '@artzoo/domain';
import { choice, id, integer, missing, text, type Actor, type Context, type Registry } from '../contract';
import { imageUrl } from '../media/references';
import { calendar } from '../activities/gate';
import { selectable } from './link';
import { catalogLock, categories, permissions, manager } from './policy';

const relations = {
  activity: { select: { title: true, startsAt: true, periodNumber: true } },
  creator: { select: { name: true, disabledAt: true } },
  cover: { select: { mediaId: true, deletedAt: true } },
  _count: { select: { photos: { where: { deletedAt: null } } } }
} as const;
type Row = Prisma.AlbumGetPayload<{ include: typeof relations }>;
function summary(album: Omit<Row, 'description'>, actor: Actor | null) {
  const { month, day } = toBeijingParts(album.createdAt);
  const { id, name, creator, category, version, visibility, uploadMode, uploadsClosed, coverPhotoId, cover } =
    album;
  const active = cover && !cover.deletedAt;
  return {
    id,
    name,
    category,
    ...(album.activity
      ? {
          activityId: album.activityId,
          activityTitle: album.activity.title,
          activityStartsAt: album.activity.startsAt,
          ...(album.activity.periodNumber ? { periodNumber: album.activity.periodNumber } : {})
        }
      : {}),
    version,
    visibility,
    uploadMode,
    uploadsClosed,
    date: month + '月' + day + '日',
    creator: creator.disabledAt ? '已停用成员' : creator.name,
    ...(actor && !creator.disabledAt ? { creatorId: album.creatorId } : {}),
    count: album._count.photos,
    color: 'var(--photo)',
    coverPhotoId: active ? coverPhotoId : null,
    ...(active ? { coverUrl: imageUrl(cover.mediaId, 'thumbnail') } : {})
  };
}
function pageInfo(query: URLSearchParams, total: number, size: number, index?: number) {
  const totalPages = Math.ceil(total / size);
  const requested = integer(Number(query.get('page') ?? 1), 'page', 1, 1_000_000);
  const page =
    index === undefined ? Math.min(requested, Math.max(1, totalPages)) : Math.floor(index / size) + 1;
  return { total, totalPages, page };
}
function visible({ actor, query }: Context) {
  const publicOnly = query.get('publicOnly') === '1';
  return { deletedAt: null, ...(!actor || publicOnly ? { visibility: 'PUBLIC' } : {}) };
}

async function list(tx: Tx, ctx: Context) {
  const { query, actor } = ctx;
  const category = choice(query.get('category') ?? '全部', ['全部', ...categories] as const, 'category');
  const search = text(query.get('q') ?? '', 'q', 100, 0);
  const where: Prisma.AlbumWhereInput = {
    ...visible(ctx),
    ...(category === '全部' ? {} : { category }),
    ...(search ? { name: { contains: search.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' } } : {}),
    ...(query.get('publicOnly') === '1' ? { photos: { some: { deletedAt: null } } } : {})
  };
  await lockShared(tx, catalogLock);
  const stats = pageInfo(query, await tx.album.count({ where }), 12);
  const rows = await tx.album.findMany({
    where,
    orderBy: { seq: 'desc' },
    skip: (stats.page - 1) * 12,
    take: 12,
    omit: { description: true },
    include: relations
  });
  return { ...stats, items: rows.map((row) => summary(row, actor)) };
}
async function detail(tx: Tx, ctx: Context) {
  const key = id(ctx.query.get('id'));
  await calendar(tx, ctx);
  await lockShared(tx, catalogLock);
  const album = await tx.album.findFirst({ where: { ...visible(ctx), id: key }, include: relations });
  if (!album) missing();
  return {
    ...summary(album, ctx.actor),
    description: album.description,
    ...(await permissions(tx, album, ctx.actor))
  };
}

async function photos(tx: Tx, ctx: Context, profile: boolean) {
  const { query, actor } = ctx;
  const size = profile ? 12 : 24;
  const uploaderId = profile ? id(query.get('memberId'), 'memberId') : undefined;
  const albumId = profile ? undefined : id(query.get('id'));
  await lockShared(tx, catalogLock);
  if (
    albumId &&
    !(await tx.album.findFirst({ where: { id: albumId, ...visible(ctx) }, select: { id: true } }))
  )
    missing();
  if (
    uploaderId &&
    !(await tx.account.findFirst({ where: { id: uploaderId, disabledAt: null }, select: { id: true } }))
  )
    missing();
  const where: Prisma.AlbumPhotoWhereInput = { albumId, uploaderId, deletedAt: null, album: visible(ctx) };
  const locate = query.has('locate') ? id(query.get('locate'), 'locate') : undefined;
  const target = locate
    ? await tx.albumPhoto.findFirst({ where: { ...where, id: locate }, select: { seq: true } })
    : null;
  const index = target
    ? await tx.albumPhoto.count({
        where: { ...where, seq: profile ? { gt: target.seq } : { lt: target.seq } }
      })
    : undefined;
  const stats = pageInfo(query, await tx.albumPhoto.count({ where }), size, index);
  const skip = (stats.page - 1) * size;
  const rows = await tx.albumPhoto.findMany({
    where,
    orderBy: { seq: profile ? 'desc' : 'asc' },
    skip,
    take: size,
    select: {
      id: true,
      name: true,
      albumId: true,
      album: { select: { name: true } },
      mediaId: true,
      uploaderId: true,
      uploader: { select: { disabledAt: true } }
    }
  });
  return {
    ...stats,
    missing: !!locate && !target,
    items: rows.map((row, i) => ({
      id: row.id,
      albumId: row.albumId,
      albumName: row.album.name,
      name: row.name,
      position: i + skip + 1,
      url: imageUrl(row.mediaId),
      thumbnail: imageUrl(row.mediaId, 'thumbnail'),
      ...(actor && !row.uploader.disabledAt ? { uploader: row.uploaderId } : {}),
      canDelete: actor?.id === row.uploaderId,
      canModerate: manager(actor) && actor?.id !== row.uploaderId
    }))
  };
}

export const albumReads: Registry = {
  albums: { access: 'public', run: list },
  'albums/detail': { access: 'public', run: detail },
  'albums/photos': { access: 'public', run: (tx, ctx) => photos(tx, ctx, false) },
  'albums/profile': { access: 'user', run: (tx, ctx) => photos(tx, ctx, true) },
  'albums/linkable': {
    access: 'user',
    run: selectable
  }
};
