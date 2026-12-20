import { lockShared, type Prisma, type Tx } from '@artzoo/db/astra';
import { choice, id, integer, missing, signed, type Context } from '../contract';
import { noticeFields, projectNotice } from './projection';
import { filterTypes, groups } from './scope';

const pageSize = 7;

export async function listInbox(tx: Tx, ctx: Context) {
  const actor = signed(ctx);
  const { query, now } = ctx;
  const types = filterTypes(query.get('category'), query.get('type'));
  const only = choice(query.get('only') ?? '0', ['0', '1'], 'only') === '1';
  const requested = integer(Number(query.get('page') ?? '1'), 'page', 1, 1_000_000);
  const pin = query.has('pin') ? id(query.get('pin'), 'pin') : undefined;

  await lockShared(tx, 'inbox:' + actor.id);
  const inbox = { recipientId: actor.id, deletedAt: null };
  const where: Prisma.NotificationWhereInput = {
    ...inbox,
    type: { in: types },
    // A newly read row remains in its original place while its dialog is open.
    // Pinning can bypass only the unread condition, never ownership or category.
    ...(only && (pin ? { OR: [{ readAt: null }, { id: pin }] } : { readAt: null }))
  };

  const summary = await tx.notification.aggregate({
    where: inbox,
    _count: { _all: true },
    _max: { seq: true }
  });
  const counts = await tx.notification.groupBy({
    by: ['type'],
    where: { ...inbox, readAt: null },
    _count: { _all: true }
  });
  const unread = counts.reduce((sum, item) => sum + item._count._all, 0);
  const unreadIn = (selected: string[]) =>
    counts.reduce((sum, item) => sum + (selected.includes(item.type) ? item._count._all : 0), 0);
  const categories = Object.fromEntries(
    Object.entries(groups).map(([key, values]) => [key, unreadIn(values)])
  );
  const scopeUnread = unreadIn(types);
  const matches = only && !pin ? scopeUnread : await tx.notification.count({ where });
  const totalPages = Math.ceil(matches / pageSize);
  const page = Math.max(1, Math.min(totalPages, requested));
  const orderBy = { seq: 'desc' } as const;
  const rows = await tx.notification.findMany({
    where,
    select: noticeFields,
    orderBy,
    skip: (page - 1) * pageSize,
    take: pageSize
  });
  const bell = await tx.notification.findMany({
    where: inbox,
    select: noticeFields,
    orderBy,
    take: 5
  });

  // Project overlapping rows once so the list and bell always show the same source.
  const notices = new Map<string, Awaited<ReturnType<typeof projectNotice>>>();
  for (const row of [...rows, ...bell])
    if (!notices.has(row.id)) notices.set(row.id, await projectNotice(tx, actor, row, now));
  return {
    rows: rows.map((row) => notices.get(row.id)!),
    bell: bell.map((row) => notices.get(row.id)!),
    total: summary._count._all,
    unread,
    categories,
    scopeUnread,
    page,
    totalPages,
    watermark: String(summary._max.seq ?? 0n)
  };
}

export async function getNotice(tx: Tx, ctx: Context) {
  const actor = signed(ctx);
  const noticeId = id(ctx.query.get('id'));
  await lockShared(tx, 'inbox:' + actor.id);
  const row = await tx.notification.findFirst({
    where: { id: noticeId, recipientId: actor.id, deletedAt: null },
    select: noticeFields
  });
  if (!row) missing();
  return projectNotice(tx, actor, row, ctx.now);
}
