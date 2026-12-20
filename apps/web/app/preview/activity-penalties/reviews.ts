import {
  previewActivitySeats,
  type PreviewAttendanceResult,
  type PreviewSingleGameActivity
} from '../activities/activities-preview-data';
import type { Notice } from '../messages/inbox';
import { noticeTimestamp } from '../preview-format';
import type { Appeal, RecordItem } from './penalties';

type Attendance = {
  id: string;
  activity: PreviewSingleGameActivity;
  seat: number;
  from: PreviewAttendanceResult;
  requested: PreviewAttendanceResult;
};
export type Review = {
  id: string;
  member: string;
  record: RecordItem | Attendance;
  appeal: Appeal;
  handler?: string;
  notifiedAt?: number;
};

export const attendanceLabels = { PRESENT: '已到场', ABSENT: '未到场' };

export function reviewOutcome({ record, appeal }: Review) {
  if (appeal.status === 'REJECTED') return '已驳回';
  if (appeal.status === 'PENDING') return '待处理';
  return 'seat' in record ? '已更正' : '已撤销';
}

type Result = Review & { notifiedAt: number };

export function resultsFor(list: Review[], member: string | null) {
  return list.filter((r): r is Result => r.member === member && r.notifiedAt !== undefined);
}

export function reviewNotice(r: Result, now: number): Notice {
  return {
    id: r.id,
    type: '系统',
    name: 'seat' in r.record ? '到场申诉' : '处罚申诉',
    text: reviewOutcome(r),
    fresh: true,
    target: 'appeal',
    summary: r.record.activity.title,
    icon: 'calendar',
    ...noticeTimestamp(r.notifiedAt, now)
  };
}

// In the staff dialog the applicant occupies the seat, even if the reviewer is also registered.
export function reviewActivity({ id, record, appeal }: Review, name: string): PreviewSingleGameActivity {
  const activity = {
    ...record.activity,
    id: 'review-' + id,
    creatorId: undefined,
    owned: false,
    initialRegistration: undefined,
    initiallyWithdrawn: undefined
  };
  if (!('seat' in record)) return activity;
  const { seat, from, requested } = record;
  const job = record.activity.initialRegistration?.job;
  const registrationSeats = previewActivitySeats(activity).map((entry, index) =>
    index + 1 === seat ? { ...entry, occupied: true, member: { name, job } } : entry
  );
  const status = appeal.status === 'APPROVED' ? requested : from;
  return {
    ...activity,
    registrationSeats,
    registeredCount: registrationSeats.filter((s) => s.occupied).length,
    attendance: { ...activity.attendance, [seat]: { status } }
  };
}

// Each attempt has its own receipt. Only the latest attempt determines a record's state.
export function latest(list: Review[], member: string, recordId: string) {
  return list.find((r) => r.member === member && r.record.id === recordId);
}

export function attendanceFor(list: Review[], member: string | null, activityId: string, seat: number) {
  const id = 'attendance:' + activityId + ':' + seat;
  const prior = member && latest(list, member, id);
  const approved = list.find((r) => r.record.id === id && r.appeal.status === 'APPROVED');
  return {
    id,
    status: approved && 'seat' in approved.record ? approved.record.requested : undefined,
    pending: !!prior && prior.appeal.status === 'PENDING'
  };
}

export function pointChange(record: Review['record']) {
  if ('seat' in record) return record.requested === 'PRESENT' ? -2 : 2;
  return -record.points;
}
