import { beijingDateKey, beijingMonthKey } from '@artzoo/domain';
import { conflict, reject, signed, type Registry } from '../contract';
import { gate, monthDays } from './gate';

export function calendarMonth(value: unknown) {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-(0[1-9]|1[0-2])$/.test(value) ||
    value < '2020-01' ||
    value > '2100-12'
  )
    reject('VALIDATION_ERROR', '请选择有效的签到月份。', 400, 'month');
  return value;
}
export const checkins: Registry = {
  checkins: {
    access: 'user',
    async run(tx, ctx) {
      const now = await gate(tx, ctx);
      const { id: accountId, membership } = signed(ctx);
      const today = beijingDateKey(now),
        current = beijingMonthKey(now);
      const month = calendarMonth(ctx.query.get('month') ?? current);
      if (month > current) reject('VALIDATION_ERROR', '尚未进入这个月份。', 400, 'month');
      const where = { accountId, at: { lte: now } };
      const records = await tx.checkin.findMany({
        where: { ...where, day: monthDays(month) },
        orderBy: { at: 'asc' },
        select: { at: true, day: true }
      });
      const earliest = await tx.checkin.findFirst({ where, orderBy: { day: 'asc' }, select: { day: true } });
      const done =
        month === current
          ? records.some((r) => r.day === today)
          : !!(await tx.checkin.findFirst({ where: { ...where, day: today }, select: { at: true } }));
      const joined =
        records.length === 0
          ? 0
          : await tx.lottery.count({
              where: {
                month,
                removedAt: null,
                state: 'OPEN',
                drawAt: { gt: now },
                createdAt: { lte: now },
                minDays: { lte: records.length },
                ...(membership === 'MEMBER' ? {} : { audience: 'MEMBER_FRIEND' }),
                entries: { none: { accountId, leftAt: { not: null } } }
              }
            });
      return {
        today,
        month,
        earliest: earliest?.day.slice(0, 7) ?? current,
        days: records.map((r) => r.at.getTime()),
        done,
        joined,
        now: now.getTime()
      };
    }
  },
  'checkins/sign': {
    access: 'user',
    write: true,
    async run(tx, ctx) {
      const now = await gate(tx, ctx, 'sign');
      const accountId = signed(ctx).id,
        requestId = ctx.requestId;
      const day = beijingDateKey(now);
      const prior = await tx.checkin.findUnique({ where: { accountId_requestId: { accountId, requestId } } });
      if (prior) return { day: prior.day, at: prior.at.getTime() };
      if ('today' in ctx.body && ctx.body.today !== day) conflict('已跨过北京零点，请刷新后重新签到。');
      const saved =
        (await tx.checkin.findUnique({ where: { accountId_day: { accountId, day } } })) ??
        (await tx.checkin.create({ data: { accountId, day, at: now, requestId } }));
      return { day: saved.day, at: saved.at.getTime() };
    }
  }
};
