import type { Prisma, Tx } from '@artzoo/db/astra';
import { conflict, id, missing, signed, type Context, type Registry } from '../contract';
import { gate } from './gate';

const reviewMs = 7 * 86400000;
export function pendingFor(accountId: string, pinned: string[], now: Date): Prisma.LotteryWhereInput {
  const owner: Prisma.LotteryTicketWhereInput = {
    accountId,
    OR: [
      { reveal: null },
      {
        lotteryId: { in: pinned },
        reveal: { isNot: null },
        OR: [{ prizeId: { not: null } }, { reveal: { seenAt: { gt: new Date(now.getTime() - reviewMs) } } }]
      }
    ]
  };
  return { state: 'DRAWN', draw: { tickets: { some: owner } } };
}

async function privateTicket(tx: Tx, ctx: Context, open: boolean) {
  const now = await gate(tx, ctx, open ? 'write' : 'read');
  const lotteryId = id(open ? ctx.body.id : ctx.query.get('id')),
    accountId = signed(ctx).id;
  const ticket = await tx.lotteryTicket.findFirst({
    where: { accountId, lotteryId, draw: { lottery: { state: 'DRAWN', removedAt: null } } },
    select: {
      id: true,
      reveal: { select: { seenAt: true } },
      prize: { select: { id: true, name: true } },
      draw: { select: { processedAt: true, lottery: { select: { claim: true } } } }
    }
  });
  if (!ticket) missing();
  if (!ticket.reveal && !open) return { id: lotteryId, reviewable: true };
  if (now < ticket.draw.processedAt) conflict('开奖记录尚未就绪，请稍后重试。');
  const { seenAt } =
    ticket.reveal ?? (await tx.lotteryReveal.create({ data: { ticketId: ticket.id, seenAt: now } }));
  const { prize } = ticket;
  return {
    id: lotteryId,
    seen: seenAt.getTime(),
    reviewable: !!prize || now.getTime() - seenAt.getTime() < reviewMs,
    ...(prize ? { prizeId: prize.id, prize: prize.name, claim: ticket.draw.lottery.claim } : {})
  };
}

export const lotteryReveals: Registry = {
  'lotteries/ticket': { access: 'user', run: (tx, ctx) => privateTicket(tx, ctx, false) },
  // The immutable reveal itself is the receipt. Recheck access and expiry on
  // every replay; never persist prize details in a generic response cache.
  'lotteries/reveal': {
    access: 'user',
    write: true,
    receipt: false,
    run: (tx, ctx) => privateTicket(tx, ctx, true)
  }
};
