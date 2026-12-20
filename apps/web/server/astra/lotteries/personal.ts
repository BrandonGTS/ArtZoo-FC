import type { Lottery, LotteryEntry, Tx } from '@artzoo/db/astra';
import { signed, type Actor, type Registry } from '../contract';
import { gate, identifiers, monthDays } from './gate';

export function admitted(row: Lottery, user: Actor) {
  return row.audience === 'MEMBER_FRIEND' || user.membership === 'MEMBER';
}
// A monthly entry is derived from signed days. A withdrawal persists even when
// a user leaves and later re-enters the eligible membership group.
export async function personalRows(tx: Tx, actor: Actor, rows: Lottery[], now: Date) {
  const accountId = actor.id;
  const entries = await tx.lotteryEntry.findMany({
    where: { accountId, lotteryId: { in: rows.map((row) => row.id) } }
  });
  const byId = new Map(entries.map((item) => [item.lotteryId, item]));
  const months = [...new Set(rows.flatMap((row) => (row.month ? [row.month] : [])))];
  const records = months.length
    ? await tx.checkin.findMany({
        where: { accountId, at: { lte: now }, OR: months.map((month) => ({ day: monthDays(month) })) },
        select: { day: true, at: true },
        orderBy: { at: 'asc' }
      })
    : [];
  return rows.map((row) => personal(actor, row, byId.get(row.id), records));
}
function personal(
  actor: Actor,
  row: Lottery,
  entry: LotteryEntry | undefined,
  records: { day: string; at: Date }[]
) {
  const allowed = admitted(row, actor);
  const days = row.month
    ? records.filter(
        (record) =>
          record.day.slice(0, 7) === row.month &&
          record.at < row.drawAt &&
          (!row.canceledAt || record.at <= row.canceledAt)
      )
    : null;
  const met = days?.[(row.minDays ?? 0) - 1]?.at;
  const auto =
    met && allowed && !row.canceledAt ? new Date(Math.max(row.createdAt.getTime(), met.getTime())) : null;
  const joined = entry?.joinedAt ?? auto;
  const permanent = row.mode === 'AUTO' && !!entry?.leftAt;
  const reason = row.canceledAt
    ? '抽奖已取消，不再开奖。'
    : !allowed
      ? '本场仅限正式成员参加。'
      : permanent
        ? '已放弃本场自动参加资格。'
        : null;
  return {
    id: row.id,
    entryVersion: entry?.version ?? 0,
    isCreator: row.creatorId === actor.id,
    canModerate: actor.role === 'SUPER_ADMIN' && row.creatorId !== actor.id,
    mine: {
      gameNickname: actor.name,
      membership: actor.membership,
      eligible: !reason,
      reason,
      count: days?.length ?? null,
      prize: null,
      state: entry?.leftAt ? 'WITHDRAWN' : joined ? 'ACTIVE' : 'NONE',
      source: joined ? row.mode : null,
      joinedAt: joined?.toISOString() ?? null
    }
  };
}
export const lotteryPersonal: Registry = {
  'lotteries/mine': {
    access: 'user',
    async run(tx, ctx) {
      const now = await gate(tx, ctx);
      const ids = identifiers(ctx.query.get('ids'));
      const rows = ids.length
        ? await tx.lottery.findMany({ where: { id: { in: ids }, removedAt: null } })
        : [];
      const actor = signed(ctx);
      const accountId = actor.id;
      const pending = await tx.lotteryTicket.count({
        where: { accountId, reveal: null, draw: { lottery: { removedAt: null, state: 'DRAWN' } } }
      });
      const drawn = rows.filter((row) => row.state === 'DRAWN').map((row) => row.id);
      // An open entry is not a ticket. Only the sealed snapshot proves participation.
      const tickets = drawn.length
        ? await tx.lotteryTicket.findMany({
            where: { accountId, lotteryId: { in: drawn } },
            select: {
              lotteryId: true,
              membership: true,
              count: true,
              reveal: { select: { seenAt: true } },
              prize: { select: { id: true, name: true } },
              joinedAt: true
            }
          })
        : [];
      const byId = new Map(tickets.map((item) => [item.lotteryId, item]));
      const personal = rows.length ? await personalRows(tx, actor, rows, now) : [];
      const items = personal.map((item, i) => {
        const row = rows[i]!;
        if (row.state !== 'DRAWN') return item;
        const ticket = byId.get(item.id);
        const mine = ticket
          ? {
              ...item.mine,
              membership: ticket.membership,
              count: ticket.count,
              eligible: true,
              reason: null,
              state: 'ACTIVE',
              source: row.mode,
              joinedAt: ticket.joinedAt.toISOString()
            }
          : {
              ...item.mine,
              eligible: false,
              reason: '本场没有参与记录。',
              state: item.mine.state === 'WITHDRAWN' ? 'WITHDRAWN' : 'NONE',
              source: null,
              joinedAt: null
            };
        if (!ticket?.reveal) return { ...item, mine };
        const seen = ticket.reveal.seenAt.getTime();
        if (!ticket.prize) return { ...item, mine, seen };
        return {
          ...item,
          mine: { ...mine, prize: ticket.prize.name },
          seen,
          prizeId: ticket.prize.id,
          claim: row.claim
        };
      });
      return { pending, items, ...(ids.length ? { now: now.getTime() } : {}) };
    }
  }
};
