import { scoreWeek, type Appeal, type Attendance, type ScoreEvent } from '@artzoo/db/astra';
import { reject, text } from '../contract';
export const rounds = { orderBy: { seq: 'desc' as const }, take: 2 };
export const deadlineFor = (event: ScoreEvent) => new Date(event.recordedAt.getTime() + scoreWeek);
export function attendanceDeadline(endsAt: Date, mark: Attendance) {
  return new Date(Math.max(endsAt.getTime(), mark.recordedAt.getTime()) + scoreWeek);
}
export function mayAppeal(rows: Appeal[], deadline: Date, now: Date) {
  return now < deadline && rows.length < 2 && rows.every((row) => row.status === 'REJECTED');
}
export function explanation(raw: unknown) {
  const reason = text(raw, 'reason', 1000);
  if (/[\p{Cc}\p{Cf}]/u.test(reason.replace(/\r?\n/g, '')))
    reject('VALIDATION_ERROR', '请删除理由中的不可见字符。', 400, 'reason');
  return reason;
}
