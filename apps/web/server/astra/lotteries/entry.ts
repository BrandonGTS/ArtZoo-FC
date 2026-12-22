import type { Tx } from '@artzoo/db/astra';
import { assertVersion, conflict, forbidden, signed, type Context, type Registry } from '../contract';
import { writable } from './gate';
import { admitted, personalRows } from './personal';

async function enroll(tx: Tx, ctx: Context, joining: boolean) {
  const row = await writable(tx, ctx);
  const actor = signed(ctx),
    accountId = actor.id;
  const [own] = await personalRows(tx, actor, [row], ctx.now);
  if (!own) conflict();
  const { entryVersion, mine } = own;
  assertVersion(ctx.body.entryVersion, entryVersion);
  if (joining) {
    if (row.mode !== 'MANUAL') conflict('本场签到达标后自动参加。');
    if (!admitted(row, actor)) forbidden();
    if (mine.state === 'ACTIVE') conflict('已经参加本场。');
  } else if (mine.state !== 'ACTIVE' || !mine.joinedAt) conflict('当前未参加本场。');
  const lotteryId = row.id,
    leftAt = joining ? null : ctx.now;
  const joinedAt = joining ? ctx.now : new Date(mine.joinedAt!);
  if (joinedAt > ctx.now) conflict();
  const saved = entryVersion
    ? await tx.lotteryEntry.update({
        where: { lotteryId_accountId: { lotteryId, accountId }, version: entryVersion },
        data: { version: { increment: 1 }, joinedAt, leftAt }
      })
    : await tx.lotteryEntry.create({ data: { accountId, lotteryId, joinedAt, leftAt } });
  return {
    id: row.id,
    revision: row.revision,
    entryVersion: saved.version,
    state: joining ? 'ACTIVE' : 'WITHDRAWN'
  };
}
export const lotteryEntries: Registry = {
  'lotteries/join': { access: 'user', write: true, run: (tx, ctx) => enroll(tx, ctx, true) },
  'lotteries/leave': { access: 'user', write: true, run: (tx, ctx) => enroll(tx, ctx, false) }
};
