import type { Activity, Tx } from '@artzoo/db/astra';
import { id, missing, type Actor, type Context, type Registry } from '../contract';
import { calendar } from './gate';
import { minute, windowFor } from './draft';

export const order = [{ startsAt: 'asc' as const }, { id: 'asc' as const }];

export function describe(row: Activity, actor: Actor | null, registeredCount = 0) {
  const {
    id,
    title,
    kind,
    startsAt,
    endsAt,
    registrationClosesAt,
    scheduleVersion,
    rosterVersion,
    capacity,
    canceledAt,
    continuedAt
  } = row;
  const offline = kind === 'offline';
  const privateDetails = actor
    ? {
        creatorId: row.creatorId,
        owned: actor.membership === 'MEMBER' && actor.id === row.creatorId,
        ...(offline ? { location: row.address, meetingInstructions: row.meeting } : {})
      }
    : {};
  return {
    id,
    title,
    scheduleVersion,
    rosterVersion,
    registeredCount,
    startsAt: startsAt.toISOString(),
    durationMinutes: (endsAt.getTime() - startsAt.getTime()) / minute,
    registrationClosesAt: registrationClosesAt.toISOString(),
    registrationLeadMinutes: (startsAt.getTime() - registrationClosesAt.getTime()) / minute,
    scene: offline ? 'OFFLINE' : 'GAME',
    mode: 'SINGLE',
    capacity,
    canceled: !!canceledAt,
    continued: !!continuedAt,
    agenda: row.agenda,
    requirements: row.requirements,
    ...privateDetails,
    ...(!offline ? { location: row.dutyName ?? '游戏内' } : {}),
    ...(row.dutyType
      ? {
          dutyType: row.dutyType,
          composition: row.composition,
          ...(row.dutyId ? { dutyId: row.dutyId } : {})
        }
      : {}),
    ...(row.coverUrl ? { artwork: row.coverUrl } : {})
  };
}
async function list(tx: Tx, ctx: Context, upcoming: boolean) {
  const range = upcoming ? null : windowFor(ctx.query);
  const now = await calendar(tx, ctx);
  const rows = await tx.activity.findMany({
    where: range
      ? { startsAt: { lt: range.end }, endsAt: { gt: range.start } }
      : {
          startsAt: { gt: now },
          registrationClosesAt: { gt: now },
          canceledAt: null
        },
    orderBy: order,
    ...(upcoming && { take: 3 })
  });
  return { items: rows.map((row) => describe(row, ctx.actor)), now: now.getTime() };
}
async function detail(tx: Tx, ctx: Context) {
  const key = id(ctx.query.get('id'));
  await calendar(tx, ctx);
  const row = await tx.activity.findUnique({
    where: { id: key },
    include: { seats: { where: { active: true }, orderBy: { number: 'asc' } } }
  });
  if (!row) missing();
  const activity = describe(row, ctx.actor);
  if (row.kind === 'offline') return activity;
  const registrationSeats = row.seats.map((seat) => ({
    ...(ctx.actor ? { id: seat.id } : {}),
    groupKey: seat.groupKey,
    requirement: seat.requirement,
    occupied: false
  }));
  return { ...activity, registrationSeats };
}
export const activityReads: Registry = {
  activities: { access: 'public', run: (tx, ctx) => list(tx, ctx, false) },
  'activities/upcoming': { access: 'public', run: (tx, ctx) => list(tx, ctx, true) },
  'activities/detail': { access: 'public', run: detail }
};
