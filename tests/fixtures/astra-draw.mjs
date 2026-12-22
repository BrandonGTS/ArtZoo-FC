import { drawLottery, deliverLottery } from '@artzoo/db/astra';
import { apply, preview, updatePath } from './astra-lifecycle.mjs';
import { day, lotteryDraft, createLottery, join, writeAt } from './astra-lotteries.mjs';

const key = (event) => ({ lotteryId: event.id });
export const accountId = (actor) => actor.account.id;
export const draw = (db, event, at) => db.$transaction((tx) => drawLottery(tx, event.id, new Date(at)));
export const deliver = (db, event, at) => db.$transaction((tx) => deliverLottery(tx, event.id, new Date(at)));
export const summary = (db, event) => db.lotteryDraw.findUnique({ where: key(event) });
export const tickets = (db, event) =>
  db.lotteryTicket.findMany({ where: key(event), orderBy: { number: 'asc' } });
export const deliveries = (db, event) =>
  db.lotteryDelivery.findMany({ where: key(event), orderBy: { accountId: 'asc' } });
export const notices = (db, event) =>
  db.notification.findMany({
    where: { subjectId: event.id, source: 'lottery-drawn' },
    orderBy: { recipientId: 'asc' }
  });
export const current = (db, event) =>
  db.lottery.findUniqueOrThrow({
    where: { id: event.id },
    select: { id: true, revision: true, state: true, removedAt: true }
  });
export async function snapshot(db, event) {
  return {
    event: await current(db, event),
    result: await summary(db, event),
    tickets: await tickets(db, event),
    deliveries: await deliveries(db, event),
    notices: await notices(db, event)
  };
}
export async function openDraw(creator, actors, at, patch = {}, publishAt = at - day) {
  const event = await createLottery(creator, lotteryDraft(at, patch), publishAt);
  for (const actor of actors) await join(actor, event, publishAt + 1);
  return event;
}
export async function membership(owner, actor, membership, at, role = actor.account.role) {
  const { id, version } = await preview(owner, actor, at);
  return writeAt(
    owner,
    updatePath,
    {
      id,
      version,
      role,
      disabled: false,
      membership: membership === 'MEMBER' ? '正式成员' : '其他亲友',
      reason: '调整成员身份和职责',
      expectedViewer: accountId(owner)
    },
    at
  );
}
export async function disable(owner, actor, at) {
  return apply(owner, await preview(owner, actor, at), at);
}
