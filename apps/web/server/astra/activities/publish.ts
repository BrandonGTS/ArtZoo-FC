import { type Activity, type Tx } from '@artzoo/db/astra';
import {
  assertVersion,
  conflict,
  forbidden,
  id,
  missing,
  reject,
  signed,
  type Context,
  type Registry
} from '../contract';
import { setImages } from '../media/references';
import { chargeIn } from '../service';
import { parseDraft, schedule, type Plan } from './draft';
import { calendar } from './gate';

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

export async function insertActivity(tx: Tx, creatorId: string, plan: Plan, startsAt: Date, createdAt: Date) {
  const activity = await tx.activity.create({
    data: { ...plan.data, ...schedule(plan, startsAt), creatorId, createdAt }
  });
  await writeSeats(tx, activity.id, plan);
  if (activity.coverUrl) await attach(tx, activity);
  return activity;
}

async function create(tx: Tx, ctx: Context) {
  const plan = parseDraft(ctx.body.draft);
  const { startsAt, registrationClosesAt } = schedule(plan);
  const now = await calendar(tx, ctx, true);
  const creatorId = signed(ctx).id;
  if (startsAt <= now || registrationClosesAt <= now)
    reject('VALIDATION_ERROR', '开始和报名截止时间都应晚于当前时间。', 400, 'startsAt');
  await chargeIn(tx, [{ key: 'activity-create:' + creatorId, limit: 30, seconds: 3600 }]);
  return receipt(await insertActivity(tx, creatorId, plan, startsAt, now));
}

export async function hostActivity(tx: Tx, ctx: Context) {
  const key = id(ctx.body.id);
  const now = await calendar(tx, ctx, true);
  const actor = signed(ctx);
  const previous = await tx.activity.findUnique({ where: { id: key } });
  if (!previous) missing();
  if (previous.creatorId !== actor.id) forbidden();
  assertVersion(ctx.body.scheduleVersion, previous.scheduleVersion);
  if (previous.canceledAt || previous.startsAt <= now) conflict('活动已取消或已经开始。');
  return previous;
}

async function edit(tx: Tx, ctx: Context) {
  const previous = await hostActivity(tx, ctx);
  const plan = parseDraft(ctx.body.draft);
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
  return receipt(saved);
}
export const activityPublishing: Registry = {
  'activities/create': { access: 'member', write: true, run: create },
  'activities/edit': { access: 'member', write: true, run: edit }
};
