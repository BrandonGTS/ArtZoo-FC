import { randomUUID } from 'node:crypto';
import { base, day, hour, getAt, writeAt, moderate } from './astra-lotteries.mjs';
import { accountId, current, draw, openDraw, tickets } from './astra-draw.mjs';

export const due = base + day;
export const now = due + hour;
export const week = 7 * day;
export const ticketPath = 'lotteries/ticket';
export const revealPath = 'lotteries/reveal';
export const displayPath = 'lotteries/display';
export const savePath = 'lotteries/display-save';
export const secret = '领奖时请出示专属说明';
export const prize = '特别纪念奖';
export const ids = (items) => items.map((x) => x.id);
const viewer = (actor) => (actor ? { expectedViewer: accountId(actor) } : {});
export function ticket(actor, event, at = now, status = 200, extra = {}) {
  return getAt(actor, ticketPath, { ...viewer(actor), id: event.id, ...extra }, at, status);
}
export function reveal(actor, event, at = now, { status = 200, requestId = randomUUID(), ...extra } = {}) {
  return writeAt(actor, revealPath, { ...viewer(actor), id: event.id, requestId, ...extra }, at, status);
}
export const statusOf = (actor, at = now) => getAt(actor, 'lotteries/mine', viewer(actor), at);
export const pendingPage = (actor, at = now, query = {}, status = 200) =>
  getAt(actor, 'lotteries/page', { category: 'pending', ...viewer(actor), ...query }, at, status);
export const display = (actor, target = actor, at = now, status = 200, extra = {}) =>
  getAt(
    actor,
    displayPath,
    {
      ...viewer(actor),
      memberId: accountId(target),
      ...extra
    },
    at,
    status
  );
export const collection = (actor, at = now, query = {}, status = 200) =>
  getAt(actor, 'lotteries/collection', { ...viewer(actor), ...query }, at, status);
export const save = (
  actor,
  version,
  selected,
  at = now,
  { status = 200, requestId = randomUUID(), ...extra } = {}
) =>
  writeAt(
    actor,
    savePath,
    {
      ...viewer(actor),
      version,
      selected,
      requestId,
      ...extra
    },
    at,
    status
  );
export const slots = (db, actor) =>
  db.lotterySlot.findMany({
    where: { accountId: accountId(actor) },
    orderBy: { position: 'asc' },
    select: { position: true, ticketId: true }
  });
export const revealed = (db, row) => db.lotteryReveal.findUnique({ where: { ticketId: row.id } });
export async function remove(db, owner, event, at) {
  return moderate(owner, await current(db, event), at);
}
export async function issue(db, creator, people, patch = {}, at = due) {
  const event = await openDraw(
    creator,
    people,
    at,
    { claim: secret, prizes: [{ name: prize, quantity: 1 }], ...patch },
    base
  );
  await draw(db, event, at + 1);
  const rows = await tickets(db, event);
  return { event, rows, forActor: (actor) => rows.find((row) => row.accountId === accountId(actor)) };
}
export async function ownWin(db, creator, actor, title, at = now) {
  const {
    event,
    rows: [row]
  } = await issue(db, creator, [actor], { title });
  const result = await reveal(actor, event, at);
  return { event, row, result };
}
