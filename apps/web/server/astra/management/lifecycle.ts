import {
  activityNotice,
  cancelActivity,
  deliverNotices,
  eligibilityKey,
  qqKey,
  lock,
  lockShared,
  proceeding,
  recalculate,
  recordEligibility,
  revokeMark,
  type Delivery,
  type Tx
} from '@artzoo/db/astra';
import { conflict, forbidden, id, missing, reject, type Context, type Registry } from '../contract';
import { calendar } from '../activities/gate';
import { accountStatus, expectOwner, managedTarget, managementReason } from './members';
import { affectedRegistrations, impact, unsettledAbsence, type Impact } from './impact';

async function preview(tx: Tx, ctx: Context) {
  const actorId = expectOwner(ctx).id;
  const targetId = id(ctx.query.get('id'));
  if (actorId === targetId) forbidden();
  await lockShared(tx, 'account:' + targetId);
  const target = await tx.account.findUnique({
    where: { id: targetId },
    select: { id: true, version: true, authVersion: true, role: true, disabledAt: true }
  });
  if (!target) missing();
  if (target.role === 'SUPER_ADMIN') forbidden();
  await calendar(tx, ctx);
  await lockShared(tx, qqKey);
  const now = ctx.clock?.() ?? new Date();
  const { data, signature } = await impact(tx, target, actorId, now);
  return { ...data, fingerprint: signature };
}

async function closeActivities(tx: Tx, plan: Impact, now: Date, pending: Delivery[]) {
  const targetId = plan.data.id;
  const seriesIds = new Set<string>();
  const announced = new Set<string>();
  const corrections = new Set<string>();
  for (const row of plan.rows) {
    const affected = affectedRegistrations(row, targetId);
    for (const r of affected.filter(unsettledAbsence)) {
      const revoked = await revokeMark(tx, r.id, now);
      if (revoked.count !== 1) conflict('出勤记录已变化，请重新查看影响。');
      corrections.add(r.accountId);
    }
    if (row.creatorId === targetId) {
      if (row.seriesId && !row.series?.confirmedAt) seriesIds.add(row.seriesId);
      // The impact plan is ordered by start time and excludes completed periods.
      const announce = !row.seriesId || !announced.has(row.seriesId);
      if (row.seriesId) announced.add(row.seriesId);
      await cancelActivity(tx, row, now, 'DISABLED', pending, undefined, announce);
    } else {
      const record = affected[0];
      if (!record || affected.length !== 1) conflict();
      await tx.registration.update({
        where: { id: record.id, endedAt: null, version: record.version },
        data: { exit: 'DISABLED', endedAt: now, version: { increment: 1 } }
      });
      // Preserve a full game's start even if this member leaves before
      // checkStart's first tick. Other players remain eligible to finish.
      const started = !row.checkedAt && row.startsAt <= now && proceeding(row, row.registrations.length);
      const updated = await tx.activity.update({
        where: { id: row.id },
        data: { rosterVersion: { increment: 1 }, ...(started && { checkedAt: now }) }
      });
      pending.push(activityNotice(updated, 'activity-disabled', row.creatorId, now));
    }
  }
  if (seriesIds.size)
    await tx.activitySeries.updateMany({
      where: { id: { in: [...seriesIds] }, confirmedAt: null, canceledAt: null },
      data: { canceledAt: now }
    });
  for (const accountId of corrections)
    await recalculate(tx, accountId, now, pending, '活动或报名取消，撤销本期未结缺席', targetId);
}

async function changeStatus(tx: Tx, ctx: Context) {
  const actorId = expectOwner(ctx).id;
  const targetId = id(ctx.body.id);
  const target = await managedTarget(tx, ctx, targetId);
  const { disabled, confirmed, fingerprint } = ctx.body;
  if (
    typeof disabled !== 'boolean' ||
    confirmed !== true ||
    typeof fingerprint !== 'string' ||
    !fingerprint.trim()
  )
    reject('VALIDATION_ERROR', '请先查看影响范围并明确确认。');
  if (disabled === !!target.disabledAt) conflict('账号状态已变化，请重新查看。');
  const reason = managementReason(ctx.body.reason);
  await calendar(tx, ctx, true);
  await lock(tx, eligibilityKey);
  await lock(tx, qqKey);
  const now = ctx.clock?.() ?? new Date();
  const plan = await impact(tx, target, actorId, now);
  if (fingerprint !== plan.signature) conflict('影响范围已变化，请重新查看并确认。');
  const updated = await tx.account.update({
    where: { id: targetId, version: target.version },
    data: {
      version: { increment: 1 },
      authVersion: { increment: 1 },
      disabledAt: disabled ? now : null
    },
    select: { version: true, disabledAt: true, membership: true, role: true }
  });
  await recordEligibility(tx, targetId, target, updated, now);
  const pending: Delivery[] = [];
  if (disabled) {
    await tx.qqCode.updateMany({
      where: { accountId: targetId, usedAt: null, canceledAt: null },
      data: { canceledAt: now }
    });
    await tx.qqBinding.updateMany({
      where: { accountId: targetId, revokedAt: null },
      data: { revokedAt: now, version: { increment: 1 } }
    });
    await tx.session.updateMany({
      where: { accountId: targetId, revokedAt: null },
      data: { revokedAt: now }
    });
    await closeActivities(tx, plan, now, pending);
  }
  await tx.audit.create({
    data: {
      actorId,
      targetId,
      reason,
      action: disabled ? 'MEMBER_DISABLED' : 'MEMBER_RESTORED',
      createdAt: now,
      before: { ...accountStatus(target), impact: plan.data },
      after: accountStatus(updated)
    }
  });
  await deliverNotices(tx, pending);
  return { id: targetId, version: updated.version, disabled };
}

export const lifecycle: Registry = {
  'management/members/impact': { access: 'owner', run: preview },
  'management/members/status': { access: 'owner', run: changeStatus, write: true }
};
