import type { Prisma, Tx } from '@artzoo/db/astra';
import {
  assertVersion,
  id,
  integer,
  missing,
  reject,
  signed,
  type Context,
  type Registry
} from '../contract';
import { gate } from './gate';

const fields = {
  ticketId: true,
  ticket: {
    select: {
      accountId: true,
      lotteryId: true,
      prize: { select: { name: true, imageUrl: true } },
      draw: {
        select: {
          drawnAt: true,
          lottery: {
            select: {
              title: true,
              minDays: true,
              removedAt: true,
              creator: { select: { name: true, disabledAt: true } }
            }
          }
        }
      }
    }
  }
} as const satisfies Prisma.LotteryRevealSelect;
type Saved = Prisma.LotteryRevealGetPayload<{ select: typeof fields }>;
function print(item: Saved, owner: boolean) {
  const {
    ticketId,
    ticket: {
      prize,
      lotteryId,
      draw: { drawnAt, lottery }
    }
  } = item;
  if (lottery.removedAt || !prize) return null;
  const { creator, title, minDays } = lottery;
  // A profile visitor gets the public draw id, never the owner's ticket id.
  return {
    id: owner ? ticketId : lotteryId,
    drawnAt,
    title,
    creator: creator.disabledAt ? '成员' : creator.name,
    prize: prize.name,
    ...(minDays ? { stamps: minDays } : {}),
    ...(prize.imageUrl ? { imageUrl: prize.imageUrl } : {})
  };
}
async function counts(tx: Tx, accountId: string) {
  const where = { accountId, prizeId: { not: null }, reveal: { isNot: null } };
  const available = await tx.lotteryTicket.count({
    where: { ...where, draw: { lottery: { removedAt: null } } }
  });
  const archived = await tx.lotteryTicket.count({
    where: { ...where, draw: { lottery: { removedAt: { not: null } } } }
  });
  return { available, archived };
}
async function display(tx: Tx, ctx: Context) {
  await gate(tx, ctx, 'display');
  const accountId = id(ctx.query.get('memberId'), 'memberId');
  const owner = accountId === signed(ctx).id;
  const account = await tx.account.findFirst({
    where: { id: accountId, disabledAt: null },
    select: {
      gallery: {
        select: {
          version: true,
          slots: { orderBy: { position: 'asc' }, select: { reveal: { select: fields } } }
        }
      }
    }
  });
  if (!account) missing();
  const items =
    account.gallery?.slots.flatMap(({ reveal }) => {
      if (reveal.ticket.accountId !== accountId) return [];
      return print(reveal, owner) ?? [];
    }) ?? [];
  if (!owner) return { items };
  return { items, version: account.gallery?.version ?? 0, ...(await counts(tx, accountId)) };
}
async function collection(tx: Tx, ctx: Context) {
  await gate(tx, ctx);
  const accountId = signed(ctx).id;
  const limit = integer(Number(ctx.query.get('limit') ?? 30), 'limit', 1, 100);
  const where = { ticket: { accountId, prizeId: { not: null } } };
  const cursor = ctx.query.has('cursor') ? id(ctx.query.get('cursor'), 'cursor') : null;
  if (
    cursor &&
    !(await tx.lotteryReveal.findFirst({ where: { ticketId: cursor, ...where }, select: { ticketId: true } }))
  )
    missing();
  const rows = await tx.lotteryReveal.findMany({
    where,
    select: fields,
    orderBy: [{ seenAt: 'desc' }, { ticketId: 'asc' }],
    take: limit + 1,
    ...(cursor ? { cursor: { ticketId: cursor }, skip: 1 } : {})
  });
  const gallery = await tx.lotteryGallery.findUnique({
    where: { accountId },
    select: {
      version: true,
      slots: { orderBy: { position: 'asc' }, select: { ticketId: true } }
    }
  });
  const list = rows.slice(0, limit);
  const items = list.map(
    (item) => print(item, true) ?? { id: item.ticketId, archived: true, drawnAt: item.ticket.draw.drawnAt }
  );
  const { available } = await counts(tx, accountId);
  return {
    items,
    next: rows.length > limit ? list.at(-1)!.ticketId : null,
    version: gallery?.version ?? 0,
    selected: gallery?.slots.map((slot) => slot.ticketId) ?? [],
    available
  };
}
function selection(value: unknown) {
  if (!Array.isArray(value) || value.length > 3) reject('VALIDATION_ERROR', '请选择最多三张纪念券。');
  const ids = value.map((v) => id(v, 'selected'));
  if (new Set(ids).size !== ids.length) reject('VALIDATION_ERROR', '一张纪念券只能展示一次。');
  return ids;
}
async function save(tx: Tx, ctx: Context) {
  await gate(tx, ctx, 'write');
  const accountId = signed(ctx).id;
  const selected = selection(ctx.body.selected);
  const previous = await tx.lotteryGallery.findUnique({ where: { accountId }, select: { version: true } });
  assertVersion(ctx.body.version, previous?.version ?? 0);
  if (selected.length) {
    const count = await tx.lotteryTicket.count({
      where: {
        accountId,
        id: { in: selected },
        prizeId: { not: null },
        reveal: { isNot: null },
        draw: { lottery: { state: 'DRAWN', removedAt: null } }
      }
    });
    if (count !== selected.length) missing();
  }
  const { version } = await tx.lotteryGallery.upsert({
    where: { accountId },
    create: { accountId },
    update: { version: { increment: 1 } },
    select: { version: true }
  });
  await tx.lotterySlot.deleteMany({ where: { accountId } });
  if (selected.length)
    await tx.lotterySlot.createMany({
      data: selected.map((ticketId, index) => ({ accountId, ticketId, position: index + 1 }))
    });
  return { version, selected };
}

// Called from moderation under the same exclusive catalogue lock as save.
// Close gaps without exposing partially cleared galleries to concurrent readers.
export async function removeDisplays(tx: Tx, lotteryId: string) {
  const affected = await tx.lotteryGallery.findMany({
    where: { slots: { some: { reveal: { ticket: { lotteryId } } } } },
    select: {
      accountId: true,
      slots: {
        orderBy: { position: 'asc' },
        select: { ticketId: true, reveal: { select: { ticket: { select: { lotteryId: true } } } } }
      }
    }
  });
  if (!affected.length) return;
  const where = { accountId: { in: affected.map((r) => r.accountId) } };
  const remaining = affected.flatMap(({ accountId, slots }) =>
    slots
      .filter((s) => s.reveal.ticket.lotteryId !== lotteryId)
      .map(({ ticketId }, i) => ({ accountId, ticketId, position: i + 1 }))
  );
  await tx.lotterySlot.deleteMany({ where });
  if (remaining.length) await tx.lotterySlot.createMany({ data: remaining });
  await tx.lotteryGallery.updateMany({ where, data: { version: { increment: 1 } } });
}
export const galleries: Registry = {
  'lotteries/display': { access: 'user', run: display },
  'lotteries/collection': { access: 'user', run: collection },
  'lotteries/display-save': { access: 'user', write: true, run: save }
};
