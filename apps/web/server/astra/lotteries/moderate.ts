import { deliverNotices, type Tx, type Lottery, type Prisma } from '@artzoo/db/astra';
import { forbidden, reject, signed, type Context, type Registry } from '../contract';
import { removeDisplays } from './gallery';
import { managementReason } from '../management/members';
import { detachImages } from '../media/references';
import { monthDays, writable } from './gate';

function confirm(ctx: Context) {
  if (ctx.body.confirmed !== true) reject('VALIDATION_ERROR', '请确认本次操作。', 400, 'confirmed');
}
async function freezeParticipants(tx: Tx, row: Lottery, now: Date) {
  const lotteryId = row.id;
  const where: Prisma.AccountWhereInput = {
    disabledAt: null,
    ...(row.audience === 'MEMBER' ? { membership: 'MEMBER' } : {})
  };
  if (row.month && row.minDays) {
    // Freeze the very same participants we notify. Once cancelled, the database
    // forbids changes to this list. Later signs and role changes cannot reopen it.
    const signedDays = { day: monthDays(row.month), at: { lte: now, lt: row.drawAt } };
    const candidates = await tx.account.findMany({
      where: {
        ...where,
        checkins: { some: signedDays },
        lotteryEntries: { none: { lotteryId, leftAt: { not: null } } }
      },
      select: {
        id: true,
        checkins: {
          where: signedDays,
          orderBy: { at: 'asc' },
          skip: row.minDays - 1,
          take: 1,
          select: { at: true }
        }
      }
    });
    const active = candidates.flatMap(({ id, checkins }) => {
      const met = checkins[0]?.at;
      return met ? [{ accountId: id, lotteryId, joinedAt: met < row.createdAt ? row.createdAt : met }] : [];
    });
    if (active.length) await tx.lotteryEntry.createMany({ data: active });
    return active.map(({ accountId: id }) => ({ id }));
  }
  where.lotteryEntries = { some: { lotteryId, leftAt: null, joinedAt: { lte: now } } };
  return tx.account.findMany({ where, select: { id: true } });
}
export const lotteryControls: Registry = {
  'lotteries/cancel': {
    access: 'user',
    write: true,
    async run(tx, ctx) {
      const row = await writable(tx, ctx);
      const actorId = signed(ctx).id;
      if (actorId !== row.creatorId) forbidden();
      confirm(ctx);
      const current = await freezeParticipants(tx, row, ctx.now);
      const canceled = await tx.lottery.update({
        where: { id: row.id },
        data: { state: 'CANCELLED', canceledAt: ctx.now, revision: { increment: 1 } },
        select: { id: true, revision: true }
      });
      await deliverNotices(
        tx,
        current.map(({ id: recipientId }) => ({
          actorId,
          recipientId,
          type: '抽奖',
          source: 'lottery-canceled',
          eventKey: 'lottery-canceled:' + row.id,
          subjectId: row.id,
          createdAt: ctx.now
        }))
      );
      return canceled;
    }
  },
  'lotteries/moderate': {
    access: 'owner',
    write: true,
    async run(tx, ctx) {
      const row = await writable(tx, ctx, false);
      const actorId = signed(ctx).id;
      if (row.creatorId === actorId) forbidden();
      confirm(ctx);
      const reason = managementReason(ctx.body.reason);
      const removed = await tx.lottery.update({
        where: { id: row.id },
        data: { removedAt: ctx.now, revision: { increment: 1 } },
        select: { id: true, revision: true }
      });
      const images = await tx.lotteryPrize.findMany({
        where: { lotteryId: row.id, imageUrl: { not: null } },
        select: { id: true }
      });
      if (row.state === 'DRAWN')
        await tx.lotteryDelivery.updateMany({
          where: { lotteryId: row.id, sentAt: null, skippedAt: null },
          data: { skippedAt: ctx.now }
        });
      await removeDisplays(tx, row.id);
      await detachImages(
        tx,
        'lottery-prize',
        images.map((x) => x.id)
      );
      await tx.audit.create({
        data: {
          actorId,
          action: 'lottery.remove',
          targetId: row.id,
          createdAt: ctx.now,
          reason,
          before: { state: row.state, revision: row.revision },
          after: { removed: true, revision: removed.revision }
        }
      });
      return removed;
    }
  }
};
