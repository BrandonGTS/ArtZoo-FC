import {
  activityNotice,
  scheduleQq,
  addScore,
  assessment,
  cancelActivity,
  deliverNotices,
  enrolled,
  type Delivery,
  type Activity,
  type Tx
} from '@artzoo/db/astra';
import {
  assertVersion,
  conflict,
  forbidden,
  id,
  missing,
  reject,
  type Context,
  type Registry
} from '../contract';
import { createForHost, requestedAlbum } from '../albums/link';
import { claimWish, bindWish } from '../wishes/activity';
import { setImages } from '../media/references';
import { chargeIn } from '../service';
import { parseDraft, schedule, type Plan } from './draft';
import { jobMeetsSeat } from '@artzoo/domain';
import { checkRequester, bookingReceipt, checkEstimate } from './booking';
import { formSeries, managing, revisePeriod } from './series';
import { calendar, checkGameAccess } from './gate';

async function attach(tx: Tx, activity: Activity) {
  const { id: targetId, creatorId: ownerId, coverUrl } = activity;
  await setImages(
    tx,
    { subject: 'activity', targetId, ownerId, kind: 'activity', audience: 'PUBLIC' },
    coverUrl ? [coverUrl] : []
  );
}

export async function writeSeats(tx: Tx, activityId: string, plan: Plan, editing = false) {
  const prior = editing ? await tx.seat.findMany({ where: { activityId }, orderBy: { number: 'asc' } }) : [];
  const entries = plan.seats.map((slot, index) => ({ activityId, number: index + 1, active: true, ...slot }));
  if (entries.length > prior.length) await tx.seat.createMany({ data: entries.slice(prior.length) });
  if (prior.length > entries.length)
    await tx.seat.updateMany({
      where: { activityId, active: true, number: { gt: entries.length } },
      data: { active: false }
    });
  for (const row of prior) {
    const next = entries[row.number - 1];
    if (!next) break;
    if (
      row.active &&
      row.groupKey === next.groupKey &&
      JSON.stringify(row.requirement) === JSON.stringify(next.requirement)
    )
      continue;
    await tx.seat.update({ where: { id: row.id }, data: next });
  }
}

function receipt(activity: Activity, ids = [activity.id]) {
  return {
    id: activity.id,
    scheduleVersion: activity.scheduleVersion,
    startsAt: activity.startsAt.toISOString(),
    ids
  };
}

export async function insertActivity(
  tx: Tx,
  creatorId: string,
  plan: Plan,
  startsAt: Date,
  createdAt: Date,
  period?: { seriesId: string; periodNumber: number }
) {
  const activity = await tx.activity.create({
    data: { ...plan.data, ...schedule(plan, startsAt), creatorId, createdAt, ...period }
  });
  await writeSeats(tx, activity.id, plan);
  if (activity.coverUrl) await attach(tx, activity);
  await scheduleQq(tx, activity, 'PUBLISHED', createdAt);
  return activity;
}

async function create(tx: Tx, ctx: Context) {
  const plan = parseDraft(ctx.body.draft);
  const { startsAt, registrationClosesAt } = schedule(plan);
  if (ctx.body.id !== undefined || ctx.body.activityId !== undefined || ctx.body.seriesId !== undefined)
    reject('VALIDATION_ERROR', '请发布新的活动。');
  let now = await calendar(tx, ctx, true);
  const creatorId = checkRequester(ctx).id;
  const wishId = await claimWish(tx, ctx);
  const withAlbum = await requestedAlbum(tx, ctx);
  if (wishId || withAlbum) now = await calendar(tx, ctx, true);
  await checkGameAccess(tx, creatorId, plan.data.kind, now);
  if (startsAt <= now || registrationClosesAt <= now)
    reject('VALIDATION_ERROR', '开始和报名截止时间都应晚于当前时间。', 400, 'startsAt');
  await chargeIn(tx, [{ key: 'activity-create:' + creatorId, limit: 30, seconds: 3600 }]);
  const saved = await publishPeriods(tx, creatorId, plan, startsAt, now);
  const linked = withAlbum ? { ...saved, ...(await createForHost(tx, saved.id)) } : saved;
  return wishId ? { ...linked, ...(await bindWish(tx, ctx, wishId, saved.id)) } : linked;
}

async function publishPeriods(tx: Tx, creatorId: string, plan: Plan, startsAt: Date, now: Date) {
  if (!plan.periods) return receipt(await insertActivity(tx, creatorId, plan, startsAt, now));
  const series = await tx.activitySeries.create({ data: { total: plan.periods.length, createdAt: now } });
  const periods: Activity[] = [];
  for (const start of plan.periods)
    periods.push(
      await insertActivity(tx, creatorId, plan, start, now, {
        seriesId: series.id,
        periodNumber: periods.length + 1
      })
    );
  const first = periods[0];
  if (!first) conflict();
  return {
    ...receipt(
      first,
      periods.map((row) => row.id)
    ),
    seriesId: series.id
  };
}

export async function hostActivity(tx: Tx, ctx: Context) {
  const key = id(ctx.body.id);
  const now = await calendar(tx, ctx, true);
  const actor = checkRequester(ctx);
  const previous = await tx.activity.findUnique({ where: { id: key }, include: { series: true } });
  if (!previous) missing();
  if (previous.creatorId !== actor.id) forbidden();
  assertVersion(ctx.body.scheduleVersion, previous.scheduleVersion);
  if (previous.canceledAt || previous.startsAt <= now) conflict('活动已取消或已经开始。');
  return previous;
}

async function edit(tx: Tx, ctx: Context) {
  const previous = await hostActivity(tx, ctx);
  if (previous.series) return receipt(await revisePeriod(tx, ctx, previous));
  const plan = parseDraft(ctx.body.draft);
  if (plan.periods) reject('VALIDATION_ERROR', '单次活动不能改为长期活动。');
  if (plan.data.kind !== previous.kind) reject('VALIDATION_ERROR', '发布后不能更换活动类型。', 400, 'kind');
  const timing = schedule(plan);
  const changesStart = timing.startsAt.getTime() !== previous.startsAt.getTime();
  const changesClose = timing.registrationClosesAt.getTime() !== previous.registrationClosesAt.getTime();
  if (changesStart || changesClose) {
    if (previous.kind === 'offline' && previous.registrationClosesAt <= ctx.now)
      conflict('已截止的线下活动不可改期或重新开放报名。');
    if (timing.startsAt <= ctx.now || timing.registrationClosesAt <= ctx.now)
      reject('VALIDATION_ERROR', '请为报名留出时间。', 400, 'startsAt');
  }
  const participants = await tx.registration.findMany({
    where: enrolled(previous.id),
    select: { accountId: true, seatNumber: true, job: true }
  });
  if (plan.data.capacity !== null && participants.length > plan.data.capacity)
    conflict('人数上限不能低于已报名人数。');
  for (const participant of participants) {
    if (participant.seatNumber === null) continue;
    const slot = plan.seats[participant.seatNumber - 1];
    if (!slot || (participant.job && !jobMeetsSeat(slot.requirement, participant.job)))
      conflict('请保留已有人报名的席位和与职业相符的要求。');
  }
  if (changesStart && participants.length && previous.kind !== 'offline') {
    if (previous.startsAt.getTime() - ctx.now.getTime() < 4 * 3600000)
      conflict('距离原开场不足 4 小时，已有报名时不能改期。');
    await tx.registration.updateMany({
      where: enrolled(previous.id),
      data: { freeWithdrawal: true, version: { increment: 1 } }
    });
  }
  const saved = await tx.activity.update({
    where: { id: previous.id },
    data: {
      ...plan.data,
      ...timing,
      scheduleVersion: { increment: 1 },
      ...(changesStart && { continuedAt: null })
    }
  });
  await writeSeats(tx, previous.id, plan, true);
  if (previous.coverUrl !== saved.coverUrl) await attach(tx, saved);
  await scheduleQq(tx, saved, 'CHANGED', ctx.now);
  if (
    changesStart ||
    changesClose ||
    previous.endsAt.getTime() !== saved.endsAt.getTime() ||
    previous.address !== saved.address ||
    previous.meeting !== saved.meeting
  ) {
    await deliverNotices(
      tx,
      participants.map(({ accountId }) =>
        activityNotice(saved, 'activity-updated', accountId, ctx.now, saved.creatorId)
      )
    );
  }
  return receipt(saved);
}
async function cancel(tx: Tx, ctx: Context) {
  const row = await hostActivity(tx, ctx);
  assertVersion(ctx.body.rosterVersion, row.rosterVersion);
  managing(row);
  if (row.series && ctx.body.agreed !== true) reject('VALIDATION_ERROR', '取消本期前须征得全员同意。');
  const points = assessment(row, await tx.registration.count({ where: enrolled(row.id) }), ctx.now);
  checkEstimate(ctx, points);
  const pending: Delivery[] = [];
  const saved = await cancelActivity(tx, row, ctx.now, 'HOST', pending, row.creatorId);
  if (points)
    await addScore(
      tx,
      {
        kind: 'CANCEL',
        eventKey: 'cancel:' + row.id,
        activityId: row.id,
        accountId: row.creatorId,
        occurredAt: ctx.now
      },
      ctx.now,
      pending
    );
  await deliverNotices(tx, pending);
  return bookingReceipt(saved);
}
async function continueHosting(tx: Tx, ctx: Context) {
  const row = await hostActivity(tx, ctx);
  assertVersion(ctx.body.rosterVersion, row.rosterVersion);
  if (
    row.series ||
    row.kind === 'offline' ||
    row.capacity === null ||
    row.continuedAt ||
    row.registrationClosesAt > ctx.now ||
    (await tx.registration.count({ where: enrolled(row.id) })) >= row.capacity
  )
    conflict('仅可在报名截止后、尚未满员时确认继续一次。');
  const saved = await tx.activity.update({
    where: { id: row.id },
    data: { continuedAt: ctx.now, scheduleVersion: { increment: 1 } }
  });
  await scheduleQq(tx, saved, 'CHANGED', ctx.now);
  return bookingReceipt(saved);
}
async function confirm(tx: Tx, ctx: Context) {
  const first = await hostActivity(tx, ctx);
  return bookingReceipt(await formSeries(tx, ctx, first));
}
export const activityPublishing: Registry = {
  'activities/confirm': { access: 'member', write: true, run: confirm },
  'activities/cancel': { access: 'member', write: true, run: cancel },
  'activities/continue': { access: 'member', write: true, run: continueHosting },
  'activities/create': { access: 'member', write: true, run: create },
  'activities/edit': { access: 'member', write: true, run: edit }
};
