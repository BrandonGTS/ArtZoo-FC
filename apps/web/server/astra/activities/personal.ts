import { activeCount, enrolled, type Prisma, type Registration, type Tx } from '@artzoo/db/astra';
import { choice, id, integer, missing, signed, type Context, type Registry } from '../contract';
import { calendar } from './gate';
import { describe } from './projection';

export const latest = (accountId: string) => ({
  where: { accountId },
  orderBy: [
    { endedAt: { sort: 'desc' as const, nulls: 'first' as const } },
    { registeredAt: 'desc' as const },
    { id: 'desc' as const }
  ],
  take: 1
});

export function selection(record: Registration) {
  const { id, version, seatNumber, job } = record;
  return {
    id,
    version,
    ...(seatNumber === null ? { scene: 'OFFLINE' } : { scene: 'GAME', seatNumber, ...(job ? { job } : {}) })
  };
}

export function ownRecord(record?: Registration) {
  return {
    wasRegistered: Boolean(record),
    withdrawn: record?.exit === 'WITHDRAWN',
    ...(record && !record.endedAt
      ? { registration: selection(record), freeWithdrawal: record.freeWithdrawal }
      : {})
  };
}

function paging(ctx: Context, total: number, size: number) {
  const totalPages = Math.max(1, Math.ceil(total / size));
  const page = Math.min(totalPages, integer(Number(ctx.query.get('page') ?? 1), 'page', 1, 2147483647));
  return { info: { total, totalPages, page }, range: { skip: (page - 1) * size, take: size } };
}

async function mine(tx: Tx, ctx: Context) {
  const period = choice(ctx.query.get('period') ?? 'current', ['current', 'history'] as const, 'period');
  const category = choice(
    ctx.query.get('category') ?? '全部',
    ['全部', '我报名的', '我发起的'] as const,
    'category'
  );
  const now = await calendar(tx, ctx);
  const actor = signed(ctx);
  const past = period === 'history';
  const by = { creatorId: actor.id },
    joined = { registrations: { some: { accountId: actor.id, ...(!past && { endedAt: null }) } } };
  const scope = category === '我发起的' ? by : category === '我报名的' ? joined : { OR: [by, joined] };
  const where: Prisma.ActivityWhereInput = {
    AND: [
      scope,
      past
        ? { OR: [{ canceledAt: { not: null } }, { endsAt: { lte: now } }] }
        : { canceledAt: null, endsAt: { gt: now } }
    ]
  };
  const { info, range } = paging(ctx, await tx.activity.count({ where }), 10);
  const direction = past ? 'desc' : 'asc';
  const rows = await tx.activity.findMany({
    where,
    ...range,
    orderBy: [{ startsAt: direction }, { id: direction }],
    include: { ...activeCount, series: true, registrations: latest(actor.id) }
  });
  return {
    ...info,
    now: now.getTime(),
    items: rows.map((row) => ({
      ...describe(row, actor, row._count.registrations),
      ...ownRecord(row.registrations[0])
    }))
  };
}

export function occupant(
  record: Pick<Registration, 'job'> & { account: { disabledAt: Date | null; name: string } }
) {
  return {
    name: record.account.disabledAt ? '已停用成员' : record.account.name,
    ...(record.job ? { job: record.job } : {})
  };
}
export const participantFields = { select: { name: true, disabledAt: true } } as const;

async function roster(tx: Tx, ctx: Context) {
  const key = id(ctx.query.get('id'));
  await calendar(tx, ctx);
  if (!(await tx.activity.findUnique({ where: { id: key }, select: { id: true } }))) missing();
  const where = enrolled(key);
  const { info, range } = paging(ctx, await tx.registration.count({ where }), 20);
  const rows = await tx.registration.findMany({
    where,
    ...range,
    orderBy: [{ seatNumber: 'asc' }, { registeredAt: 'asc' }, { id: 'asc' }],
    include: { account: participantFields }
  });
  return {
    ...info,
    items: rows.map((row) => ({
      ...occupant(row),
      ...(row.seatNumber ? { seatNumber: row.seatNumber } : {})
    }))
  };
}
export const activityPeople: Registry = {
  'activities/mine': { access: 'user', run: mine },
  'activities/roster': { access: 'user', run: roster }
};
