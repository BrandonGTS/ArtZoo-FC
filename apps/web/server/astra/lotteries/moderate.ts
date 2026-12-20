import { deliverNotices, type Tx, type Lottery, type Prisma } from '@artzoo/db/astra';
import { forbidden, reject, signed, type Context, type Registry } from '../contract';
import { removeDisplays } from './gallery';
import { managementReason } from '../management/members';
import { detachImages } from '../media/references';
import { monthDays, writable } from './gate';

function confirm(ctx: Context) {
  if (ctx.body.confirmed !== true) reject('VALIDATION_ERROR', '请确认本次操作。', 400, 'confirmed');
}
async function participants(tx: Tx, row: Lottery, now: Date) {
  const lotteryId = row.id;
  const where: Prisma.AccountWhereInput = {
    disabledAt: null,
    ...(row.audience === 'MEMBER' ? { membership: 'MEMBER' } : {})
  };
  if (row.month && row.minDays) {
    const minimum = row.minDays;
    const qualified = await tx.checkin.groupBy({
      by: ['accountId'],
      where: { day: monthDays(row.month), at: { lte: now, lt: row.drawAt } },
      having: { accountId: { _count: { gte: minimum } } }
    });
    where.id = { in: qualified.map((item) => item.accountId) };
    where.lotteryEntries = { none: { lotteryId, leftAt: { not: null } } };
  } else {
    where.lotteryEntries = { some: { lotteryId, leftAt: null, joinedAt: { lte: now } } };
  }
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
      const current = await participants(tx, row, ctx.now);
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
