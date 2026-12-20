import { randomInt, randomUUID } from 'node:crypto';
import { lock, lockShared, type Prisma, type Tx } from './astra-client.js';
import { eligibilityKey } from './astra-eligibility.js';
import { lotteryCatalog } from './astra-lottery.js';
import { drawRoster } from './astra-roster.js';
import { deliverNotices } from './astra-notices.js';

export function dueLotteries(now: Date): Prisma.LotteryWhereInput {
  return { state: 'OPEN', removedAt: null, drawAt: { lt: now } };
}
const unprocessed = { sentAt: null, skippedAt: null } as const;
export const pendingDrawNotices: Prisma.LotteryWhereInput = {
  state: 'DRAWN',
  removedAt: null,
  draw: { tickets: { some: { delivery: { is: unprocessed } } } }
};
function shuffle<T>(items: T[]) {
  for (let end = items.length - 1; end > 0; end--) {
    const next = randomInt(end + 1);
    const item = items[next]!;
    items[next] = items[end]!;
    items[end] = item;
  }
  return items;
}
async function guard(tx: Tx) {
  await lockShared(tx, eligibilityKey);
  await lock(tx, lotteryCatalog);
}

export async function drawLottery(tx: Tx, lotteryId: string, now: Date) {
  await guard(tx);
  const row = await tx.lottery.findUnique({
    where: { id: lotteryId },
    include: { draw: true, prizes: { orderBy: { position: 'asc' } } }
  });
  if (!row || row.removedAt || row.state === 'CANCELLED') return null;
  if (row.state === 'DRAWN') return row.draw;
  if (row.drawAt >= now) return null;
  const people = shuffle(await drawRoster(tx, row));
  const units = shuffle(
    row.prizes.flatMap((p) => Array.from({ length: p.quantity }, (_, i) => ({ prizeId: p.id, unit: i + 1 })))
  );
  const participants = people.length,
    awarded = Math.min(units.length, participants);
  // Numbers are independent of join order, account ids and prize selection.
  const numbers = shuffle(Array.from({ length: participants }, (_, i) => i + 1));
  const result = await tx.lotteryDraw.create({
    data: {
      lotteryId,
      drawnAt: row.drawAt,
      processedAt: now,
      participants,
      awarded,
      unassigned: units.length - awarded
    }
  });
  for (let i = 0; i < participants; i += 500) {
    const tickets = people.slice(i, i + 500).map((person, n) => ({
      id: randomUUID(),
      lotteryId,
      ...person,
      number: numbers[i + n]!,
      ...units[i + n]
    }));
    await tx.lotteryTicket.createMany({ data: tickets });
    await tx.lotteryDelivery.createMany({ data: tickets.map(({ accountId }) => ({ lotteryId, accountId })) });
  }
  await tx.lottery.update({
    where: { id: lotteryId, revision: row.revision },
    data: { revision: { increment: 1 }, state: 'DRAWN' }
  });
  return result;
}

// Call in a separate transaction after the result has committed. Neither
// retries nor deleted inbox messages can change the lottery or send twice.
export async function deliverLottery(tx: Tx, lotteryId: string, now: Date) {
  await guard(tx);
  const row = await tx.lottery.findFirst({
    where: { id: lotteryId, state: 'DRAWN', removedAt: null },
    select: { id: true }
  });
  if (!row) return;
  const where = { lotteryId, ...unprocessed };
  const scheduled = await tx.lotteryDelivery.findMany({
    where,
    select: { accountId: true, ticket: { select: { account: { select: { disabledAt: true } } } } }
  });
  const toSend = scheduled.filter((item) => !item.ticket.account.disabledAt).map((item) => item.accountId);
  await deliverNotices(
    tx,
    toSend.map((recipientId) => ({
      recipientId,
      eventKey: 'lottery-drawn:' + lotteryId,
      subjectId: lotteryId,
      type: '抽奖',
      source: 'lottery-drawn',
      createdAt: now
    }))
  );
  if (toSend.length)
    await tx.lotteryDelivery.updateMany({
      where: { ...where, accountId: { in: toSend } },
      data: { sentAt: now }
    });
  if (scheduled.length !== toSend.length)
    await tx.lotteryDelivery.updateMany({ where, data: { skippedAt: now } });
}
