import { lockShared, type Account, type DailyPost, type Prisma, type Tx } from '@artzoo/db/astra';
import { isMemberId } from '@artzoo/domain';
import { stickerLabelText, stickerParts, stickerToken } from '../../../components/stickers/sticker-codec';
import {
  id,
  integer,
  missing,
  reject,
  signed,
  text,
  type Actor,
  type Context,
  type Registry
} from '../contract';
import { imageId, imageUrl, type Variant } from '../media/references';

const pageSize = 5;
const batchSize = 24;
const previewLength = 360;
const byline = { name: true, disabledAt: true } as const;
type Byline = Pick<Account, 'name' | 'disabledAt'> &
  Partial<Pick<Account, 'id' | 'region' | 'world' | 'avatar'>>;
type Contribution = Pick<DailyPost, 'id' | 'version' | 'body' | 'images' | 'createdAt'> & {
  author: Byline;
  likes?: { accountId: string }[];
  _count: { likes: number };
};

function fields(actor: Actor | null) {
  return {
    id: true,
    version: true,
    body: true,
    images: true,
    createdAt: true,
    author: {
      select: { ...byline, ...(actor && { id: true, avatar: true, region: true, world: true }) }
    },
    ...(actor && { likes: { where: { accountId: actor.id }, select: { accountId: true } } })
  } as const;
}

function displayName(person: Byline, actor: Actor | null) {
  if (person.disabledAt) return '已停用成员';
  return actor && person.id === actor.id ? '我' : person.name;
}

function project(row: Contribution, actor: Actor | null, variant: Variant, replyCount: number) {
  const author = row.author;
  return {
    id: row.id,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    author: displayName(author, actor),
    ...(actor &&
      !author.disabledAt && {
        authorId: author.id,
        location: [author.region, author.world].join('·'),
        avatar: author.avatar
      }),
    mine: !!actor && !author.disabledAt && author.id === actor.id,
    liked: !!actor && !!row.likes?.some((like) => like.accountId === actor.id),
    likes: row._count.likes,
    replyCount,
    photos: row.images.map((src, index) => {
      const key = imageId(src);
      return { id: key, url: imageUrl(key, variant), name: '第 ' + (index + 1) + ' 张图片' };
    })
  };
}

// Search operates on accessible labels. The card renders original sticker
// tokens, so keep tokens and Unicode code points intact at both cuts.
function excerpt(body: string, term: string) {
  if (Array.from(body).length <= previewLength) return body;
  const hit = term
    ? new RegExp(term.replace(/[.*+?^{}$()|[\]\\]/g, '\\$&'), 'iu').exec(stickerLabelText(body))
    : null;
  const start = Math.max(0, (hit?.index ?? 0) - 16);
  let offset = 0;
  let result = '';
  let size = 0;
  for (const part of stickerParts(body)) {
    if (typeof part === 'string' && offset + part.length <= start) {
      offset += part.length;
      continue;
    }
    const units = typeof part === 'string' ? part : [stickerToken(part.id)!];
    for (const unit of units) {
      const previous = offset;
      offset += typeof part === 'string' ? unit.length : part.label.length + 2;
      if (offset <= start) continue;
      if (!size && previous) {
        result = '…';
        size = 1;
      }
      size += typeof part === 'string' ? 1 : unit.length;
      if (size > previewLength) return result;
      result += unit;
    }
  }
  return result;
}

function postFields(actor: Actor | null) {
  return {
    ...fields(actor),
    _count: { select: { likes: true, replies: { where: { deletedAt: null } } } }
  } as const;
}

async function list(tx: Tx, ctx: Context) {
  const { actor, query } = ctx;
  if (query.has('authorId')) signed(ctx);
  const requested = integer(Number(query.get('page') ?? '1'), 'page', 1, 1_000_000);
  const term = text(query.get('q') ?? '', 'q', 100, 0);
  const where: Prisma.DailyPostWhereInput = {
    deletedAt: null,
    ...(query.has('authorId') && { authorId: id(query.get('authorId'), 'authorId') }),
    ...(term && { searchText: { contains: term.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' } })
  };
  await lockShared(tx, 'daily-feed');
  const total = await tx.dailyPost.count({ where });
  const totalPages = Math.ceil(total / pageSize);
  const page = Math.max(1, Math.min(requested, totalPages));
  const rows = await tx.dailyPost.findMany({
    where,
    orderBy: { seq: 'desc' },
    skip: (page - 1) * pageSize,
    take: pageSize,
    select: postFields(actor)
  });
  const items = rows.map((row) => {
    const body = excerpt(row.body, term);
    return { ...project(row, actor, 'thumbnail', row._count.replies), body, truncated: body !== row.body };
  });
  return { items, total, page, totalPages };
}

async function detail(tx: Tx, ctx: Context) {
  const postId = id(ctx.query.get('id'));
  await lockShared(tx, 'daily:' + postId);
  const row = await tx.dailyPost.findFirst({
    where: { id: postId, deletedAt: null },
    select: postFields(ctx.actor)
  });
  if (!row) missing();
  return { ...project(row, ctx.actor, 'preview', row._count.replies), body: row.body, truncated: false };
}

async function replies(tx: Tx, ctx: Context) {
  const { actor, query } = ctx;
  const postId = id(query.get('id'));
  const cursors = ['locate', 'before', 'after'].flatMap((key) =>
    query.getAll(key).map((value) => ({ key, value }))
  );
  if (cursors.length > 1) reject('VALIDATION_ERROR', '一次只能指定一个回复位置。');
  const cursor = cursors[0];

  await lockShared(tx, 'daily:' + postId);
  const post = await tx.dailyPost.findFirst({ where: { id: postId, deletedAt: null }, select: { id: true } });
  if (!post) missing();
  const where = { postId, deletedAt: null };
  const anchor =
    cursor && isMemberId(cursor.value)
      ? await tx.dailyReply.findFirst({ where: { ...where, id: cursor.value }, select: { seq: true } })
      : null;
  if (cursor && cursor.key !== 'locate' && !anchor) missing();

  const total = await tx.dailyReply.count({ where });
  const preceding = anchor ? await tx.dailyReply.count({ where: { ...where, seq: { lt: anchor.seq } } }) : 0;
  const before = cursor?.key === 'before';
  const after = cursor?.key === 'after';
  // Locate reads just one window, including when the requested reply is near
  // the end. Continuing either way uses strict bounds on the stable sequence.
  const skip =
    cursor?.key === 'locate'
      ? Math.min(Math.floor(preceding / batchSize) * batchSize, Math.max(0, total - batchSize))
      : 0;
  const rows = await tx.dailyReply.findMany({
    where: {
      ...where,
      ...(anchor && before && { seq: { lt: anchor.seq } }),
      ...(anchor && after && { seq: { gt: anchor.seq } })
    },
    orderBy: { seq: before ? 'desc' : 'asc' },
    skip,
    take: batchSize,
    select: {
      ...fields(actor),
      depth: true,
      parent: {
        select: { id: true, deletedAt: true, author: { select: { ...byline, ...(actor && { id: true }) } } }
      },
      _count: { select: { likes: true, children: { where: { deletedAt: null } } } }
    }
  });
  if (before) rows.reverse();
  const earlier = before ? preceding - rows.length : after ? preceding + 1 : skip;
  const items = rows.map((row) => ({
    ...project(row, actor, 'preview', row._count.children),
    body: row.body,
    depth: row.depth,
    ...(row.parent &&
      !row.parent.deletedAt && {
        parentId: row.parent.id,
        replyTo: displayName(row.parent.author, actor)
      })
  }));
  return { items, total, earlier, later: total - earlier - items.length, missing: !!cursor && !anchor };
}

export const dailyReads: Registry = {
  daily: { access: 'public', run: list },
  'daily/detail': { access: 'public', run: detail },
  'daily/replies': { access: 'public', run: replies }
};
