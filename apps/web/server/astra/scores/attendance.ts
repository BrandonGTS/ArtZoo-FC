import {
  addScore,
  deliverNotices,
  enrolled,
  proceeding,
  recalculate,
  revokeMark,
  type Activity,
  type Delivery,
  type Tx
} from '@artzoo/db/astra';
import {
  assertVersion,
  choice,
  conflict,
  forbidden,
  id,
  missing,
  signed,
  type Actor,
  type Context,
  type Registry
} from '../contract';
import { lockedActivity } from '../activities/booking';
import { attendanceDeadline, mayAppeal, rounds } from './policy';

export async function attendanceProjection(
  tx: Tx,
  row: Activity,
  actor: Actor | null,
  count: number,
  now: Date
) {
  if (!actor || now < row.startsAt || !proceeding(row, count)) return {};
  const host = actor.id === row.creatorId && actor.membership === 'MEMBER';
  const registrations = await tx.registration.findMany({
    where: { ...enrolled(row.id), ...(!host && { accountId: actor.id }) },
    select: { id: true, accountId: true, seatNumber: true, attendance: true, appeals: rounds }
  });
  if (!registrations.length) return {};
  const attendanceSlots = Object.fromEntries(
    registrations.map((r) => {
      const mark = r.attendance;
      const mine = r.accountId === actor.id;
      const deadline = mine && mark ? attendanceDeadline(row.endsAt, mark) : undefined;
      return [
        r.seatNumber,
        {
          registrationId: r.id,
          version: mark?.version ?? 0,
          ...(mark && {
            status: mark.status,
            source: mark.source,
            recordedAt: mark.recordedAt,
            settled: !!mark.settledAt
          }),
          canMark: host && !row.settledAt && !mark?.settledAt && now < row.endsAt,
          canAppeal: !!deadline && now >= row.endsAt && mayAppeal(r.appeals, deadline, now),
          pending: mine && r.appeals[0]?.status === 'PENDING',
          ...(deadline && { deadline })
        }
      ];
    })
  );
  return { attendanceSlots };
}
async function record(tx: Tx, ctx: Context) {
  const row = await lockedActivity(tx, ctx);
  const actorId = signed(ctx).id;
  if (actorId !== row.creatorId) forbidden();
  if (
    row.settledAt ||
    ctx.now < row.startsAt ||
    ctx.now >= row.endsAt ||
    !proceeding(row, row._count.registrations)
  )
    conflict('只能在已成行的单次游戏活动进行中登记。');
  const registrationId = id(ctx.body.registrationId, 'registrationId');
  const status = choice(ctx.body.status, ['PRESENT', 'ABSENT'] as const, 'status');
  const registration = await tx.registration.findFirst({
    where: { ...enrolled(row.id), id: registrationId },
    include: { attendance: true }
  });
  if (!registration) missing();
  const { attendance: prior, accountId } = registration;
  if (prior?.settledAt) conflict('本期出勤已结算。');
  assertVersion(ctx.body.version, prior?.version ?? 0);
  const result = { id: row.id, registrationId, status };
  if (prior?.status === status) return { ...result, version: prior.version };
  if (!row.checkedAt) await tx.activity.update({ where: { id: row.id }, data: { checkedAt: ctx.now } });
  const version = (prior?.version ?? 0) + 1;
  const data = { status, source: 'HOST', recorderId: actorId, version, recordedAt: ctx.now };
  await tx.attendance.upsert({
    where: { registrationId },
    create: { registrationId, ...data },
    update: data
  });
  const pending: Delivery[] = [];
  if (status === 'ABSENT') {
    await addScore(
      tx,
      {
        kind: 'ABSENT',
        accountId,
        activityId: row.id,
        registrationId,
        eventKey: ['mark', registrationId, version].join(':'),
        occurredAt: ctx.now
      },
      ctx.now,
      pending
    );
  } else if (prior) {
    const removed = await revokeMark(tx, registrationId, ctx.now);
    if (removed.count !== 1) conflict('到场记录已更新，请重试。');
    await recalculate(tx, accountId, ctx.now, pending, '到场更正，撤销缺席记点', registrationId);
  }
  await tx.audit.create({
    data: {
      actorId,
      targetId: registrationId,
      action: 'activity.attendance',
      reason: status === 'PRESENT' ? '登记到场' : '登记缺席',
      before: {
        status: prior?.status ?? null,
        version: prior?.version ?? 0,
        recordedAt: prior?.recordedAt.toISOString() ?? null
      },
      after: { status, version, recordedAt: ctx.now.toISOString() }
    }
  });
  await deliverNotices(tx, pending);
  return { ...result, version };
}
export const attendanceCommands: Registry = {
  'activities/attendance': { access: 'member', write: true, run: record }
};
