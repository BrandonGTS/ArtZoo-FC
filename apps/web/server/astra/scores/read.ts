import { activeCount, scoreSummary, type Appeal, type Prisma, type Tx } from '@artzoo/db/astra';
import { id, signed, type Actor, type Context, type Registry } from '../contract';
import { calendar } from '../activities/gate';
import { describe } from '../activities/projection';
import { attendanceDeadline, deadlineFor, mayAppeal, rounds } from './policy';

export function appealInfo(row: Appeal) {
  const { reason, createdAt, status, decidedAt, decisionReason } = row;
  return { reason, createdAt, status, decidedAt, decisionReason };
}
export const recordInclude = {
  activity: { include: activeCount },
  appeals: rounds,
  registration: { select: { attendance: true, appeals: rounds } }
} as const;
type Item = Prisma.ScoreEventGetPayload<{ include: typeof recordInclude }>;
export function recordView(row: Item, viewer: Actor, now: Date) {
  const { id, kind, activity, version, delta, recordedAt, registration } = row;
  const absent = kind === 'ABSENT';
  const mark = registration?.attendance;
  const revoked = !!row.revokedAt;
  const history = absent ? (registration?.appeals ?? []) : row.appeals;
  const last = history[0];
  const deadline = absent && mark ? attendanceDeadline(activity.endsAt, mark) : deadlineFor(row);
  const canAppeal =
    !revoked &&
    mayAppeal(history, deadline, now) &&
    (!absent || (!!mark && activity.endsAt <= now && !activity.canceledAt && mark.status === 'ABSENT'));
  const reason = absent ? '缺席' : kind === 'CANCEL' ? '迟取消' : '迟退出';
  const description = absent
    ? '活动未到场'
    : kind === 'CANCEL'
      ? '距离开始不足 4 小时取消活动'
      : '距离开始不足 2 小时退出报名';
  const status = revoked
    ? '已撤销'
    : last?.status === 'PENDING'
      ? '申诉中'
      : last
        ? '查看结果'
        : canAppeal
          ? absent
            ? '申请更正'
            : '提交申诉'
          : '查看记录';
  return {
    id,
    kind,
    version,
    revoked,
    points: delta,
    activity: describe(activity, viewer, activity._count.registrations),
    createdAt: recordedAt,
    deadline,
    reason,
    description,
    canAppeal,
    status,
    ...(last && { appeal: appealInfo(last) })
  };
}
export function batch(ctx: Context) {
  const key = ctx.query.get('cursor');
  return {
    take: 51,
    orderBy: { seq: 'desc' as const },
    ...(key !== null ? { cursor: { id: id(key, 'cursor') }, skip: 1 } : {})
  };
}
export function collection<T extends { id: string }>(items: T[], extra: boolean) {
  return { items, ...(extra && { next: items.at(-1)?.id }) };
}

async function records(tx: Tx, ctx: Context) {
  const now = await calendar(tx, ctx);
  const actor = signed(ctx);
  const rows = await tx.scoreEvent.findMany({
    where: { accountId: actor.id, delta: { gt: 0 }, recordedAt: { lte: now } },
    ...batch(ctx),
    include: recordInclude
  });
  return collection(
    rows.slice(0, 50).map((row) => recordView(row, actor, now)),
    rows.length > 50
  );
}
export const scoreReads: Registry = {
  scores: {
    access: 'user',
    async run(tx, ctx) {
      await calendar(tx, ctx);
      return scoreSummary(tx, signed(ctx).id, ctx.now);
    }
  },
  'scores/records': { access: 'user', run: records }
};
