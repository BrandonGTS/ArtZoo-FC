import type {
  PreviewAttendanceResult,
  PreviewSingleGameActivity
} from '../activities/activities-preview-data';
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
  memberName: string;
  memberAvatar?: string;
  earlier?: Appeal;
  canDecide: boolean;
  points: number;
  next: number;
  version: number;
  record: RecordItem | Attendance;
  appeal: Appeal;
  handler?: string;
  notifiedAt?: number;
};

export const attendanceLabels = { PRESENT: '已到场', ABSENT: '未到场' };

// Queue reads return newest first. A refreshed response contains new objects.
export function earlierRound(list: Review[] | undefined, current: Review) {
  const index = list?.findIndex((r) => r.id === current.id) ?? -1;
  if (index < 0) return;
  return list?.find(
    (r, i) =>
      i > index &&
      r.member === current.member &&
      r.record.id === current.record.id &&
      'seat' in r.record === 'seat' in current.record
  );
}

export function reviewOutcome({ record, appeal }: { record: { id: string }; appeal: Appeal }) {
  if (appeal.status === 'REJECTED') return '已驳回';
  if (appeal.status === 'PENDING') return '待处理';
  return 'seat' in record ? '已更正' : '已撤销';
}
