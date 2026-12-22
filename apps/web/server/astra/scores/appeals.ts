import {
  deliverNotices,
  eventData,
  ledger,
  recalculate,
  revokeMark,
  settleActivity,
  type Appeal,
  type Delivery,
  type Prisma,
  type Tx
} from '@artzoo/db/astra';
import {
  assertVersion,
  choice,
  conflict,
  forbidden,
  id,
  missing,
  reject,
  type Context,
  type Registry
} from '../contract';
import { calendar } from '../activities/gate';
import { checkRequester } from '../activities/booking';
import { attendanceDeadline, deadlineFor, explanation, mayAppeal, rounds } from './policy';
import { estimate, mayDecide, reviewInclude } from './reviews';

function validateAttempt(rows: Appeal[], reason: string, deadline: Date, now: Date) {
  if (!mayAppeal(rows, deadline, now)) conflict('当前记录已截止、正在处理或不能重复申诉。');
  if (rows.some((row) => row.reason === reason))
    reject('VALIDATION_ERROR', '请补充与上次不同的理由。', 400, 'reason');
}
const receipt = { id: true, version: true } as const;
async function submit(tx: Tx, ctx: Context) {
  const now = await calendar(tx, ctx, true);
  const applicantId = checkRequester(ctx).id;
  const key = id(ctx.body.id);
  const kind = choice(ctx.body.kind, ['ATTENDANCE', 'PENALTY'] as const, 'kind');
  const reason = explanation(ctx.body.reason);
  const common = { applicantId, reason, createdAt: now };
  if (kind === 'PENALTY') {
    const event = await tx.scoreEvent.findFirst({
      where: { id: key, accountId: applicantId },
      include: { appeals: rounds }
    });
    if (!event) missing();
    if (!['WITHDRAW', 'CANCEL'].includes(event.kind) || ctx.body.requested !== undefined)
      reject('VALIDATION_ERROR', '仅迟退出和迟取消可提交处罚申诉，缺席请申请更正到场。');
    assertVersion(ctx.body.version, event.version);
    if (event.revokedAt || event.recordedAt > now) conflict();
    validateAttempt(event.appeals, reason, deadlineFor(event), now);
    return tx.appeal.create({
      data: { ...common, eventId: key, sourceVersion: event.version },
      select: receipt
    });
  }
  const requested = choice(ctx.body.requested, ['PRESENT', 'ABSENT'] as const, 'requested');
  const r = await tx.registration.findFirst({
    where: { id: key, accountId: applicantId, endedAt: null },
    include: { attendance: true, activity: true, appeals: rounds }
  });
  if (!r) missing();
  const { activity, attendance } = r;
  if (!attendance || activity.canceledAt || activity.endsAt > now || attendance.recordedAt > now)
    conflict('活动结束且有到场记录后才可申请更正。');
  assertVersion(ctx.body.version, attendance.version);
  if (requested === attendance.status)
    reject('VALIDATION_ERROR', '更正结果应与当前登记不同。', 400, 'requested');
  validateAttempt(r.appeals, reason, attendanceDeadline(activity.endsAt, attendance), now);
  if (!activity.settledAt) await settleActivity(tx, activity.id, now);
  const stored = await tx.attendance.findUnique({ where: { registrationId: key } });
  if (!stored?.settledAt || stored.version !== attendance.version) conflict();
  return tx.appeal.create({
    data: {
      ...common,
      registrationId: key,
      original: attendance.status,
      requested,
      originalRecorderId: attendance.recorderId,
      sourceVersion: attendance.version
    },
    select: receipt
  });
}

type Case = Prisma.AppealGetPayload<{ include: typeof reviewInclude }>;
function checkSource(row: Case) {
  const r = row.registration;
  if (r) {
    const mark = r.attendance;
    if (
      !mark?.settledAt ||
      r.accountId !== row.applicantId ||
      r.endedAt ||
      r.activity.canceledAt ||
      row.sourceVersion !== mark.version ||
      row.original !== mark.status ||
      row.originalRecorderId !== mark.recorderId
    )
      conflict('到场结果已变化，请重新核对。');
  } else {
    const event = row.event;
    if (
      !event ||
      event.accountId !== row.applicantId ||
      row.sourceVersion !== event.version ||
      event.revokedAt ||
      !['CANCEL', 'WITHDRAW'].includes(event.kind)
    )
      conflict('处罚记录已变化，请重新核对。');
  }
}

async function approve(tx: Tx, row: Case, handlerId: string, now: Date, pending: Delivery[]) {
  const r = row.registration;
  const reason = r ? '到场申诉已更正' : '处罚申诉已撤销记点';
  if (r && row.requested) {
    const removed = await revokeMark(tx, r.id, now);
    if (removed.count !== 1) conflict();
    await tx.attendance.update({
      where: { registrationId: r.id },
      data: {
        status: row.requested,
        version: { increment: 1 },
        source: 'REVIEW',
        recorderId: handlerId,
        recordedAt: now
      }
    });
    await tx.scoreEvent.create({
      data: eventData(
        {
          activityId: r.activityId,
          accountId: row.applicantId,
          registrationId: r.id,
          kind: row.requested === 'PRESENT' ? 'COMPLETE' : 'ABSENT',
          occurredAt: r.activity.endsAt,
          eventKey: 'review:' + row.id
        },
        now
      )
    });
  } else if (row.event) {
    await tx.scoreEvent.update({
      where: { id: row.event.id },
      data: { revokedAt: now, version: { increment: 1 } }
    });
  } else conflict();
  await recalculate(tx, row.applicantId, now, pending, reason, row.id);
}

async function decide(tx: Tx, ctx: Context) {
  const now = await calendar(tx, ctx, true);
  const actor = checkRequester(ctx);
  const approved = ctx.body.approved;
  if (typeof approved !== 'boolean') reject('VALIDATION_ERROR', '请选择同意或驳回。');
  const decisionReason = explanation(ctx.body.reason);
  const row = await tx.appeal.findUnique({ where: { id: id(ctx.body.id) }, include: reviewInclude });
  if (!row) missing();
  if (row.status !== 'PENDING' || row.createdAt > now) conflict('该申诉状态已改变。');
  if (!mayDecide(row, actor)) forbidden();
  assertVersion(ctx.body.version, row.version);
  checkSource(row);
  const { points, next } = estimate(row, await ledger(tx, row.applicantId), now);
  const after = approved ? next : points;
  if (ctx.body.expectedPoints !== points || ctx.body.expectedNext !== after)
    conflict('申诉处理后的点数有变化，请重新核对。');
  const pending: Delivery[] = [];
  if (approved) await approve(tx, row, actor.id, now, pending);
  const status = approved ? 'APPROVED' : 'REJECTED';
  const result = await tx.appeal.update({
    where: { id: row.id },
    data: {
      version: { increment: 1 },
      status,
      decidedAt: now,
      handlerId: actor.id,
      decisionReason,
      pointsBefore: points,
      pointsAfter: after
    },
    select: receipt
  });
  await tx.audit.create({
    data: {
      actorId: actor.id,
      targetId: row.id,
      action: 'activity.appeal',
      reason: decisionReason,
      before: { status: row.status, version: row.version, points, attendance: row.original },
      after: {
        status,
        version: result.version,
        points: after,
        attendance: approved ? row.requested : row.original
      }
    }
  });
  pending.push({
    recipientId: row.applicantId,
    subjectId: row.id,
    eventKey: 'outcome:' + row.id,
    type: '系统',
    source: 'appeal-result',
    createdAt: now
  });
  await deliverNotices(tx, pending);
  return result;
}
export const appealWrites: Registry = {
  'scores/appeal': { access: 'user', write: true, run: submit },
  'scores/decide': { access: 'admin', write: true, run: decide }
};
