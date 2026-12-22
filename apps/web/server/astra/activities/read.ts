import { attendanceProjection } from '../scores/attendance';
import { activeCount, enrolled, type Tx } from '@artzoo/db/astra';
import { id, missing, type Context, type Registry } from '../contract';
import { relatedAlbum } from '../albums/link';
import { originWish } from '../wishes/activity';
import { latest, ownRecord, participantFields, occupant } from './personal';
import { calendar } from './gate';
import { describe } from './projection';
import { windowFor } from './draft';

export const order = [{ startsAt: 'asc' as const }, { id: 'asc' as const }];

async function list(tx: Tx, ctx: Context, upcoming: boolean) {
  const range = upcoming ? null : windowFor(ctx.query);
  const now = await calendar(tx, ctx);
  // A full activity cannot crowd an open one out of the first three.
  // Scan in bounded batches, using the same snapshot under the calendar lock.
  const items: ReturnType<typeof describe>[] = [];
  let after: string | undefined;
  do {
    const rows = await tx.activity.findMany({
      where: range
        ? { startsAt: { lt: range.end }, endsAt: { gt: range.start } }
        : {
            startsAt: { gt: now },
            registrationClosesAt: { gt: now },
            canceledAt: null,
            OR: [{ seriesId: null }, { periodNumber: 1, series: { confirmedAt: null, canceledAt: null } }]
          },
      include: { ...activeCount, series: true },
      orderBy: order,
      ...(after ? { cursor: { id: after }, skip: 1 } : {}),
      take: 64
    });
    for (const row of rows) {
      const count = row._count.registrations;
      if (upcoming && row.capacity !== null && row.capacity <= count) continue;
      items.push(describe(row, ctx.actor, count));
      if (upcoming && items.length === 3) break;
    }
    after = rows.length === 64 ? rows.at(-1)?.id : undefined;
  } while (after && (!upcoming || items.length < 3));
  return { items, now: now.getTime() };
}
async function detail(tx: Tx, ctx: Context) {
  const key = id(ctx.query.get('id'));
  await calendar(tx, ctx);
  const row = await tx.activity.findUnique({
    where: { id: key },
    include: { ...activeCount, series: true, seats: { where: { active: true }, orderBy: { number: 'asc' } } }
  });
  if (!row) missing();
  const personal = ctx.actor
    ? await tx.registration.findFirst({
        ...latest(ctx.actor.id),
        where: { accountId: ctx.actor.id, activityId: key }
      })
    : undefined;
  const activity = {
    wish: await originWish(tx, row),
    album: await relatedAlbum(tx, row, ctx.actor),
    ...describe(row, ctx.actor, row._count.registrations),
    ...(ctx.actor ? ownRecord(personal ?? undefined) : {})
  };
  if (row.kind === 'offline') return activity;
  const registrations = await tx.registration.findMany({
    where: enrolled(key),
    select: { seatId: true, job: true, account: ctx.actor ? participantFields : false }
  });
  const occupied = new Map(registrations.map((r) => [r.seatId, r]));
  const registrationSeats = row.seats.map((seat) => {
    const entry = occupied.get(seat.id);
    return {
      ...(ctx.actor ? { id: seat.id, ...(entry?.account ? { member: occupant(entry) } : {}) } : {}),
      groupKey: seat.groupKey,
      requirement: seat.requirement,
      occupied: Boolean(entry)
    };
  });
  return {
    ...activity,
    registrationSeats,
    ...(await attendanceProjection(tx, row, ctx.actor, row._count.registrations, ctx.now))
  };
}
export const activityReads: Registry = {
  activities: { access: 'public', run: (tx, ctx) => list(tx, ctx, false) },
  'activities/upcoming': { access: 'public', run: (tx, ctx) => list(tx, ctx, true) },
  'activities/detail': { access: 'public', run: detail }
};
