import {
  activityNotice,
  scheduleQq,
  deliverNotices,
  enrolled,
  type Activity,
  type ActivitySeries,
  type Tx
} from '@artzoo/db/astra';
import { assertVersion, choice, conflict, reject, text, type Context } from '../contract';
import { civil, explanation, minute, object } from './draft';

type WithSeries = Activity & { series: ActivitySeries | null };
export function recruiting(row: WithSeries) {
  if (row.series && (row.periodNumber !== 1 || row.series.confirmedAt || row.series.canceledAt))
    conflict('只可在未成团的首期招募。');
}

export function managing(row: WithSeries) {
  if (row.series && (!row.series.confirmedAt || row.series.canceledAt)) conflict('仅可管理已成团的期次。');
}

export async function formSeries(tx: Tx, ctx: Context, first: WithSeries) {
  assertVersion(ctx.body.rosterVersion, first.rosterVersion);
  const series = first.series;
  if (!series) conflict('单次活动无需确认成团。');
  recruiting(first);
  const people = await tx.registration.findMany({
    where: enrolled(first.id),
    orderBy: { seatNumber: 'asc' },
    include: { account: { select: { disabledAt: true } } }
  });
  if (people.length !== first.capacity || people.some((r) => r.account.disabledAt || !r.seatNumber))
    conflict('请在全部席位报满且报名者账号正常时确认成团。');
  const periods = await tx.activity.findMany({
    where: { seriesId: series.id },
    orderBy: { periodNumber: 'asc' },
    include: { seats: { where: { active: true }, orderBy: { number: 'asc' } } }
  });
  if (
    periods.length !== series.total ||
    periods.some((row) => row.canceledAt || row.startsAt <= ctx.now || row.seats.length !== people.length)
  )
    conflict('系列状态已改变，请重新查看。');
  const copies = periods.slice(1).flatMap((period) =>
    people.map((person) => {
      const seat = period.seats[(person.seatNumber ?? 0) - 1];
      if (!seat || seat.number !== person.seatNumber) conflict('席位信息不一致，请重新查看。');
      return {
        activityId: period.id,
        accountId: person.accountId,
        seatId: seat.id,
        seatNumber: seat.number,
        job: person.job,
        registeredAt: ctx.now
      };
    })
  );
  await tx.registration.createMany({ data: copies });
  await tx.activitySeries.update({ where: { id: series.id }, data: { confirmedAt: ctx.now } });
  await tx.activity.updateMany({
    where: { seriesId: series.id },
    data: { scheduleVersion: { increment: 1 }, rosterVersion: { increment: 1 } }
  });
  const saved = await tx.activity.findUniqueOrThrow({ where: { id: first.id } });
  await scheduleQq(tx, saved, 'CHANGED', ctx.now);
  await deliverNotices(
    tx,
    people.map((person) =>
      activityNotice(saved, 'activity-formed', person.accountId, ctx.now, first.creatorId)
    )
  );
  return saved;
}

function sameAgenda(a: Activity['agenda'], next: ReturnType<typeof explanation>['agenda']) {
  if (!Array.isArray(a) || a.length !== next.length) return false;
  return a.every((entry, i) => {
    const item = next[i];
    return (
      item &&
      entry &&
      typeof entry === 'object' &&
      !Array.isArray(entry) &&
      entry.minutesAfterStart === item.minutesAfterStart &&
      entry.description === item.description
    );
  });
}

export async function revisePeriod(tx: Tx, ctx: Context, row: WithSeries) {
  managing(row);
  const raw = object(ctx.body.draft, 'draft');
  choice(raw.mode, ['SERIES'] as const, 'mode');
  const allowed = ['mode', 'startsAt', 'agenda', 'requirements'];
  if (row.kind === 'duty') allowed.push('meeting');
  if (Object.keys(raw).some((key) => !allowed.includes(key)))
    reject('VALIDATION_ERROR', '成团后只能修改本期开始时间和活动说明。');
  const startsAt = civil(raw.startsAt);
  const duration = row.endsAt.getTime() - row.startsAt.getTime();
  const endsAt = new Date(startsAt.getTime() + duration);
  const changes = {
    ...explanation(raw, duration / minute),
    ...('meeting' in raw ? { meeting: text(raw.meeting, 'meeting', 2000, 0) } : {})
  };
  const textChanged =
    !sameAgenda(row.agenda, changes.agenda) ||
    changes.requirements !== row.requirements ||
    (changes.meeting !== undefined && changes.meeting !== (row.meeting ?? ''));
  const moved = startsAt.getTime() !== row.startsAt.getTime();
  if (moved) {
    if (ctx.body.rescheduleAgreed !== true) reject('VALIDATION_ERROR', '改期前须征得全员同意。');
    if (startsAt <= ctx.now || endsAt.getUTCFullYear() > 9999)
      reject('VALIDATION_ERROR', '请选择有效的未来时间。', 400, 'startsAt');
    const collision = await tx.activity.findFirst({
      where: {
        seriesId: row.seriesId,
        id: { not: row.id },
        canceledAt: null,
        startsAt: { lt: endsAt },
        endsAt: { gt: startsAt }
      },
      select: { id: true }
    });
    if (collision) conflict('改期时间不能和同系列其他期次重叠。');
  }
  const siblings = {
    seriesId: row.seriesId,
    id: { not: row.id },
    canceledAt: null,
    startsAt: { gt: ctx.now }
  };
  if (textChanged) {
    await tx.activity.updateMany({
      where: siblings,
      data: { ...changes, scheduleVersion: { increment: 1 } }
    });
  }
  const saved = await tx.activity.update({
    where: { id: row.id },
    data: {
      ...changes,
      startsAt,
      endsAt,
      registrationClosesAt: new Date(startsAt.getTime() - 30 * minute),
      scheduleVersion: { increment: 1 }
    }
  });
  await scheduleQq(tx, saved, 'CHANGED', ctx.now);
  if (textChanged) {
    // Only the selected period announces this edit. A synchronized first period
    // keeps its reminders under its new version. Later periods have none.
    const synchronized = await tx.activity.findMany({ where: siblings });
    for (const other of synchronized) await scheduleQq(tx, other, 'REFRESH', ctx.now);
  }

  if (textChanged || moved) {
    const people = await tx.registration.findMany({ where: enrolled(row.id), select: { accountId: true } });
    await deliverNotices(
      tx,
      people.map((person) =>
        activityNotice(saved, 'activity-updated', person.accountId, ctx.now, row.creatorId)
      )
    );
  }
  return saved;
}
