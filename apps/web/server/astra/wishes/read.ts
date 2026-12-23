import { lockShared, type Tx, type Prisma } from '@artzoo/db/astra';
import { id, integer, missing, reject, signed, type Actor, type Context, type Registry } from '../contract';
import { imageId, imageUrl } from '../media/references';
import { replyWindow } from '../reply-window';

const surfaces = ['vellum', 'rag', 'fold', 'foxed'] as const;
const active = { account: { disabledAt: null } };
const author = { id: true, name: true, disabledAt: true } as const;
const authorFields = (person: { id: string; name: string; disabledAt: Date | null }, actor: Actor | null) => {
  if (person.disabledAt) return { author: '已停用成员', mine: false };
  const mine = actor?.id === person.id;
  return { author: mine ? '我' : person.name, mine, ...(actor ? { authorId: person.id } : {}) };
};

function fields(actor: Actor | null) {
  return {
    id: true,
    title: true,
    version: true,
    category: true,
    time: true,
    body: true,
    coverUrl: true,
    author: { select: author },
    link: { select: { detachedAt: true, activity: { select: { id: true, title: true, canceledAt: true } } } },
    _count: { select: { interests: { where: active } } },
    ...(actor ? { interests: { where: { accountId: actor.id }, select: { accountId: true } } } : {})
  } as const;
}

type Row = Prisma.WishGetPayload<{ select: ReturnType<typeof fields> }>;
function card(row: Row, actor: Actor | null, detail = false) {
  const len = Array.from(row.body).length;
  return {
    id: row.id,
    title: row.title,
    version: row.version,
    time: row.time,
    category: row.category,
    ...authorFields(row.author, actor),
    surface: surfaces[Number.parseInt(row.id.slice(0, 2), 16) % 4],
    size: len > 82 ? 'l' : len > 42 ? 'm' : 's',
    ...(row.coverUrl ? { coverUrl: imageUrl(imageId(row.coverUrl), detail ? 'preview' : 'thumbnail') } : {}),
    ...(row.link && !row.link.detachedAt
      ? {
          activity: {
            id: row.link.activity.id,
            title: row.link.activity.title,
            canceled: !!row.link.activity.canceledAt
          }
        }
      : {}),
    count: row._count.interests,
    interested: !!actor && !!row.interests?.length,
    ...(detail ? { body: row.body } : {})
  };
}

async function list(tx: Tx, { query, actor }: Context) {
  const limit = integer(Number(query.get('limit') ?? 20), 'limit', 1, 40);
  if (query.has('authorId')) signed({ actor });
  const where = {
    deletedAt: null,
    ...(query.has('authorId') ? { authorId: id(query.get('authorId'), 'authorId') } : {})
  };
  await lockShared(tx, 'wish-board');
  const cursor = query.has('cursor')
    ? await tx.wish.findUnique({
        where: { id: id(query.get('cursor'), 'cursor') },
        select: { seq: true, authorId: true }
      })
    : null;
  if (query.has('cursor') && (!cursor || (where.authorId && where.authorId !== cursor.authorId))) missing();
  const total = await tx.wish.count({ where });
  const rows = await tx.wish.findMany({
    where: { ...where, ...(cursor ? { seq: { lt: cursor.seq } } : {}) },
    select: fields(actor),
    take: limit + 1,
    orderBy: { seq: 'desc' }
  });
  const items = rows.slice(0, limit).map((row) => card(row, actor));
  return { items, next: rows.length > limit ? items.at(-1)!.id : null, total };
}

async function cards(tx: Tx, { query, actor }: Context) {
  const keys = query.get('ids')?.split(',') ?? [];
  if (keys.length > 40 || !keys.length) reject('VALIDATION_ERROR', '请选择 1 到 40 张心愿单。');
  const ids = [...new Set(keys.map((key) => id(key, 'ids')))];
  await lockShared(tx, 'wish-board');
  const records = await tx.wish.findMany({
    where: { id: { in: ids }, deletedAt: null },
    select: fields(actor)
  });
  const rows = new Map(records.map((row) => [row.id, card(row, actor)]));
  return { items: ids.flatMap((key) => rows.get(key) ?? []) };
}

async function detail(tx: Tx, { query, actor }: Context) {
  const key = id(query.get('id'));
  await lockShared(tx, 'wish:' + key);
  const row = await tx.wish.findFirst({ where: { id: key, deletedAt: null }, select: fields(actor) });
  return row ? card(row, actor, true) : missing();
}

async function parent(tx: Tx, query: URLSearchParams) {
  const wishId = id(query.get('id'));
  await lockShared(tx, 'wish:' + wishId);
  if (!(await tx.wish.findFirst({ where: { id: wishId, deletedAt: null }, select: { id: true } }))) missing();
  return wishId;
}

async function participants(tx: Tx, { query }: Context) {
  const wishId = await parent(tx, query);
  const where = { wishId, ...active };
  const total = await tx.wishInterest.count({ where });
  const totalPages = Math.ceil(total / 10);
  const page = Math.min(
    integer(Number(query.get('page') ?? 1), 'page', 1, 1_000_000),
    Math.max(totalPages, 1)
  );
  const rows = await tx.wishInterest.findMany({
    where,
    skip: (page - 1) * 10,
    take: 10,
    orderBy: [{ createdAt: 'desc' }, { accountId: 'desc' }],
    select: { account: { select: { id: true, name: true, avatar: true, region: true, world: true } } }
  });
  return {
    items: rows.map(({ account: { id, name, avatar, region, world } }) => ({
      id,
      name,
      avatar,
      location: [region, world]
    })),
    total,
    page,
    totalPages
  };
}

async function replies(tx: Tx, { query, actor }: Context) {
  const wishId = await parent(tx, query);
  const where = { wishId, deletedAt: null };
  const window = await replyWindow(
    query,
    (id) => tx.wishReply.findFirst({ where: { ...where, id }, select: { seq: true } }),
    (seq) => tx.wishReply.count({ where: { ...where, seq } })
  );
  const rows = await tx.wishReply.findMany({
    where: { ...where, ...window.where },
    ...window.options,
    select: {
      id: true,
      version: true,
      author: { select: { ...author, avatar: !!actor } },
      body: true,
      createdAt: true,
      images: true,
      _count: { select: { children: { where: { deletedAt: null } } } },
      parent: { select: { id: true, parentId: true, deletedAt: true, author: { select: author } } }
    }
  });
  return window.page(
    rows.map((r) => ({
      id: r.id,
      version: r.version,
      ...authorFields(r.author, actor),
      ...(actor && !r.author.disabledAt ? { avatar: r.author.avatar } : {}),
      replyCount: r._count.children,
      text: r.body,
      images: r.images,
      createdAt: r.createdAt.toISOString(),
      ...(r.parent && !r.parent.deletedAt
        ? {
            parentId: r.parent.id,
            depth: r.parent.parentId ? 2 : 1,
            replyTo: authorFields(r.parent.author, actor).author
          }
        : {})
    }))
  );
}

export const wishReads: Registry = {
  wishes: { access: 'public', run: list },
  'wishes/cards': { access: 'public', run: cards },
  'wishes/detail': { access: 'public', run: detail },
  'wishes/interested': { access: 'user', run: participants },
  'wishes/replies': { access: 'public', run: replies }
};
