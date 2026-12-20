import {
  activityNotice,
  activeCount,
  assessment,
  addScore,
  type Delivery,
  deliverNotices,
  enrolled,
  type Activity,
  type Registration,
  type Tx
} from '@artzoo/db/astra';
import { jobMeetsSeat, type SeatRequirement } from '@artzoo/domain';
import {
  assertVersion,
  choice,
  conflict,
  forbidden,
  id,
  missing,
  reject,
  signed,
  text,
  type Context,
  type Registry
} from '../contract';
import { chargeIn } from '../service';
import { calendar, checkGameAccess } from './gate';
import { recruiting, managing } from './series';
import { selection } from './personal';

export function checkRequester(ctx: Context) {
  const actor = signed(ctx);
  if (
    ['actorId', 'accountId', 'creatorId', 'viewerId', 'userId', 'memberId', 'registeredAt'].some((k) =>
      Object.hasOwn(ctx.body, k)
    )
  )
    reject('VALIDATION_ERROR', '本次操作只能由本人完成。');
  if (ctx.body.expectedViewer !== undefined && ctx.body.expectedViewer !== actor.id)
    reject('SESSION_CHANGED', '账号已切换，请在当前账号重新选择。', 409);
  return actor;
}

export async function lockedActivity(tx: Tx, ctx: Context, write = true) {
  const key = id(write ? ctx.body.id : ctx.query.get('id'));
  await calendar(tx, ctx, write);
  checkRequester(ctx);
  const row = await tx.activity.findUnique({ where: { id: key }, include: { ...activeCount, series: true } });
  if (!row) missing();
  if (write) assertVersion(ctx.body.scheduleVersion, row.scheduleVersion);
  if (row.canceledAt) conflict('活动已取消。');
  return row;
}
async function chooseSeat(tx: Tx, ctx: Pick<Context, 'body'>, row: Activity) {
  const { seatId, job } = ctx.body;
  if (row.kind === 'offline') {
    if (seatId !== undefined || job !== undefined) reject('VALIDATION_ERROR', '线下报名无需选择席位或职业。');
    return { seatId: null, seatNumber: null, job: null };
  }
  const seat = await tx.seat.findFirst({
    where: { id: id(seatId, 'seatId'), activityId: row.id, active: true }
  });
  if (!seat) reject('VALIDATION_ERROR', '所选席位不属于本活动。', 400, 'seatId');
  if (row.kind !== 'duty' && job !== undefined)
    reject('VALIDATION_ERROR', '游戏聚会无需选择职业。', 400, 'job');
  const chosen = row.kind === 'duty' ? text(job, 'job', 40) : null;
  if (chosen && !jobMeetsSeat(seat.requirement as SeatRequirement, chosen))
    reject('VALIDATION_ERROR', '请选择符合席位要求的职业。', 400, 'job');
  return { seatId: seat.id, seatNumber: seat.number, job: chosen };
}

export function bookingReceipt(row: Activity, record?: Registration) {
  return {
    id: row.id,
    scheduleVersion: row.scheduleVersion,
    rosterVersion: row.rosterVersion,
    ...(record ? { registration: selection(record) } : {})
  };
}

export function checkRecord(ctx: Pick<Context, 'body'>, record: Registration | null, write = true) {
  if (write) {
    const key = id(ctx.body.registrationId, 'registrationId');
    if (record?.id !== key) missing();
    assertVersion(ctx.body.version, record.version);
  }
  if (!record) missing();
  return record;
}

async function book(tx: Tx, ctx: Context, moving: boolean) {
  const row = await lockedActivity(tx, ctx);
  const commit = await prepareBooking(tx, row, signed(ctx).id, ctx, moving);
  return commit();
}

// Both callers hold the calendar and have just validated the acting identity.
// Keep every denial before the first registration write. A caller can report a
// declined command, but any error during the commit must abort the transaction.
export async function prepareBooking(
  tx: Tx,
  row: Awaited<ReturnType<typeof lockedActivity>>,
  accountId: string,
  ctx: Pick<Context, 'body' | 'now'>,
  moving = false
) {
  recruiting(row);
  if (!moving) await checkGameAccess(tx, accountId, row.kind, ctx.now);
  if (row.registrationClosesAt <= ctx.now) conflict('报名已截止。');
  if (moving && row.kind === 'offline') conflict('线下活动不需要换位。');
  const where = enrolled(row.id);
  const current = await tx.registration.findFirst({ where: { ...where, accountId } });
  if (!moving && current) conflict('你已经报名，刷新后可以换位。');
  const previous = moving ? checkRecord(ctx, current) : null;
  const slot = await chooseSeat(tx, ctx, row);
  if (previous && previous.seatId === slot.seatId) {
    if (previous.job !== slot.job) conflict('不能留在原席位更改职业。');
    return () => bookingReceipt(row, previous);
  }
  if (!moving && row.capacity !== null && row._count.registrations >= row.capacity) conflict('名额已满。');
  if (
    slot.seatId &&
    (await tx.registration.findFirst({ where: { ...where, seatId: slot.seatId }, select: { id: true } }))
  )
    conflict('这个席位已有人报名，请重新选择。');
  await chargeIn(tx, [{ key: 'activity-book:' + accountId, limit: 120, seconds: 900 }]);
  return async () => {
    const record = previous
      ? await tx.registration.update({
          where: { id: previous.id },
          data: { ...slot, version: { increment: 1 } }
        })
      : await tx.registration.create({
          data: { activityId: row.id, accountId, ...slot, registeredAt: ctx.now }
        });
    const saved = await tx.activity.update({
      where: { id: row.id },
      data: { rosterVersion: { increment: 1 } }
    });
    if (!moving) {
      const notices = [activityNotice(saved, 'activity-joined', row.creatorId, ctx.now, accountId)];
      if ((row.kind === 'offline' || row.series) && accountId !== row.creatorId)
        notices.push(activityNotice(saved, 'activity-enrolled', accountId, ctx.now));
      await deliverNotices(tx, notices);
    }
    return bookingReceipt(saved, record);
  };
}

export async function eligibleWithdrawal(
  tx: Tx,
  ctx: Context,
  row: Awaited<ReturnType<typeof lockedActivity>>,
  write: boolean
) {
  recruiting(row);
  if (row.series && row.registrationClosesAt <= ctx.now) conflict('首期报名已截止。');
  if (row.startsAt <= ctx.now) conflict('活动已经开始。');
  if (row.kind === 'offline' && row.registrationClosesAt <= ctx.now) conflict('线下活动报名已截止。');
  const record = await tx.registration.findFirst({
    where: { ...enrolled(row.id), accountId: signed(ctx).id }
  });
  return checkRecord(ctx, record, write);
}

// An earlier preview cannot authorize a different amount after a time boundary.
export function checkEstimate(ctx: Context, points: number) {
  if (!Object.hasOwn(ctx.body, 'expectedPoints')) reject('VALIDATION_ERROR', '请先查看本次操作的影响。');
  if (ctx.body.expectedPoints !== points) conflict('本次操作的影响已变化，请重新确认。');
}

export async function effect(tx: Tx, ctx: Context) {
  const action = choice(ctx.query.get('action'), ['withdraw', 'cancel'] as const, 'action');
  const row = await lockedActivity(tx, ctx, false);
  const actor = signed(ctx);
  if (action === 'cancel' && (actor.id !== row.creatorId || actor.membership !== 'MEMBER')) forbidden();
  if (row.startsAt <= ctx.now) conflict('活动已开始。');
  if (action === 'cancel') managing(row);
  const record = action === 'withdraw' ? await eligibleWithdrawal(tx, ctx, row, false) : null;
  return {
    ...bookingReceipt(row),
    points: assessment(row, row._count.registrations, ctx.now, record),
    ...(record ? { registrationId: record.id, version: record.version } : {})
  };
}
async function withdraw(tx: Tx, ctx: Context) {
  const row = await lockedActivity(tx, ctx);
  const record = await eligibleWithdrawal(tx, ctx, row, true);
  const points = assessment(row, row._count.registrations, ctx.now, record);
  checkEstimate(ctx, points);
  await tx.registration.update({
    where: { id: record.id },
    data: { exit: 'WITHDRAWN', endedAt: ctx.now, version: { increment: 1 } }
  });
  const saved = await tx.activity.update({
    where: { id: row.id },
    data: { rosterVersion: { increment: 1 } }
  });
  const pending: Delivery[] = [
    activityNotice(saved, 'activity-withdrawn', row.creatorId, ctx.now, record.accountId)
  ];
  if (points)
    await addScore(
      tx,
      {
        kind: 'WITHDRAW',
        eventKey: 'withdraw:' + record.id,
        activityId: row.id,
        registrationId: record.id,
        accountId: record.accountId,
        occurredAt: ctx.now
      },
      ctx.now,
      pending
    );
  await deliverNotices(tx, pending);
  return bookingReceipt(saved);
}

export const activityBookings: Registry = {
  'activities/register': { access: 'user', write: true, run: (tx, ctx) => book(tx, ctx, false) },
  'activities/move': { access: 'user', write: true, run: (tx, ctx) => book(tx, ctx, true) },
  'activities/withdraw': { access: 'user', write: true, run: withdraw },
  'activities/effect': { access: 'user', run: effect }
};
