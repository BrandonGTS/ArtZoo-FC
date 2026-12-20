import type { Prisma, Tx } from '@artzoo/db/astra';
import { choice, id, integer, missing, signed, text, type Registry } from '../contract';
import { gate, identifiers } from './gate';

const fields = {
  id: true,
  title: true,
  kind: true,
  mode: true,
  audience: true,
  month: true,
  minDays: true,
  drawAt: true,
  revision: true,
  state: true,
  createdAt: true,
  draw: {
    select: {
      drawnAt: true,
      processedAt: true,
      participants: true,
      unassigned: true,
      tickets: {
        where: { prizeId: { not: null } },
        orderBy: { number: 'asc' },
        select: { number: true, prize: { select: { name: true } } }
      }
    }
  },
  creator: { select: { id: true, name: true, disabledAt: true } },
  prizes: { select: { id: true, name: true, quantity: true, imageUrl: true }, orderBy: { position: 'asc' } }
} as const satisfies Prisma.LotterySelect;
type Item = Prisma.LotteryGetPayload<{ select: typeof fields }>;
function project(row: Item, now: Date, signedIn: boolean) {
  const { creator, prizes, draw, ...fields } = row;
  return {
    ...fields,
    serverNow: now.toISOString(),
    result: draw
      ? {
          drawnAt: draw.drawnAt,
          processedAt: draw.processedAt,
          participants: draw.participants,
          unassigned: draw.unassigned,
          winners: draw.tickets.map((ticket) => ({
            gameNickname: '本场 ' + String(ticket.number).padStart(3, '0') + ' 号',
            prize: ticket.prize!.name
          }))
        }
      : null,
    creator: {
      id: signedIn && !creator.disabledAt ? creator.id : '',
      displayName: creator.disabledAt ? null : creator.name
    },
    prizes: prizes.map(({ imageUrl, ...item }) => ({ ...item, ...(imageUrl ? { imageUrl } : {}) }))
  };
}
type Where = Prisma.LotteryWhereInput;
// Rank a deep link in the *filtered* result without materializing earlier pages.
async function locate(
  tx: Tx,
  where: Where,
  target: string,
  home: boolean,
  descending: boolean,
  size: number
) {
  const row = await tx.lottery.findFirst({
    where: { AND: [where, { id: target }] },
    select: { drawAt: true, kind: true }
  });
  if (!row) return 1;
  const ahead: Where[] = [
    { drawAt: descending ? { gt: row.drawAt } : { lt: row.drawAt } },
    { drawAt: row.drawAt, id: { lt: target } }
  ];
  const rank: Where = home
    ? { OR: [{ kind: { lt: row.kind } }, { kind: row.kind, OR: ahead }] }
    : { OR: ahead };
  return 1 + Math.floor((await tx.lottery.count({ where: { AND: [where, rank] } })) / size);
}
export const lotteryReads: Registry = {
  'lotteries/detail': {
    access: 'public',
    async run(tx, ctx) {
      const now = await gate(tx, ctx);
      const row = await tx.lottery.findFirst({
        where: { id: id(ctx.query.get('id')), removedAt: null },
        select: fields
      });
      if (!row) missing();
      return project(row, now, !!ctx.actor);
    }
  },
  'lotteries/page': {
    access: 'public',
    async run(tx, ctx) {
      const now = await gate(tx, ctx);
      const query = ctx.query;
      const category = choice(
        query.get('category') ?? 'ongoing',
        ['home', 'ongoing', 'completed', 'pending'] as const,
        'category'
      );
      const home = category === 'home',
        pending = category === 'pending',
        past = category === 'completed' || pending;
      if (pending) {
        signed(ctx);
        identifiers(query.get('pinned'), 200);
      }
      const pageSize = home ? 50 : 5;
      const requested = integer(Number(query.get('page') ?? 1), 'page', 1, 1_000_000);
      const target = query.has('target') ? id(query.get('target'), 'target') : null;
      const q = text(query.get('q') ?? '', 'q', 80, 0).replace(/[\\%_]/g, '\\$&');
      const where: Where = {
        removedAt: null,
        ...(q ? { title: { contains: q, mode: 'insensitive' } } : {}),
        ...(pending
          ? { state: 'DRAWN', draw: { tickets: { some: { accountId: signed(ctx).id } } } }
          : past
            ? { state: { in: ['DRAWN', 'CANCELLED'] } }
            : { state: 'OPEN' })
      };
      const total = await tx.lottery.count({ where });
      const totalPages = Math.max(1, Math.ceil(total / pageSize));
      const page = target
        ? await locate(tx, where, target, home, past, pageSize)
        : Math.min(requested, totalPages);
      const orderBy: Prisma.LotteryOrderByWithRelationInput[] = [
        { drawAt: past ? 'desc' : 'asc' },
        { id: 'asc' }
      ];
      if (home) orderBy.unshift({ kind: 'asc' });
      const rows = await tx.lottery.findMany({
        where,
        select: fields,
        orderBy,
        take: pageSize,
        skip: (page - 1) * pageSize
      });
      return {
        items: rows.map((row) => project(row, now, !!ctx.actor)),
        page,
        total,
        totalPages,
        pageSize,
        now: now.getTime()
      };
    }
  }
};
