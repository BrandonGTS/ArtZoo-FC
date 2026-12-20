import {
  previewActivitySeats,
  type PreviewAttendanceResult,
  type PreviewSingleGameActivity
} from '../activities/activities-preview-data';
import type { Notice } from '../../../apps/web/app/preview/messages/inbox';
import { noticeTimestamp } from '../../../apps/web/app/preview/preview-format';
import { reviewOutcome } from '../../../apps/web/app/preview/activity-penalties/reviews';
import {
  penalties,
  pendingAppeal,
  previewNow,
  submitAppeal,
  validExplanation,
  type Appeal,
  type RecordItem,
  type Scenario
} from './penalties';

export { reviewOutcome };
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
  example?: boolean;
  handler?: string;
  notifiedAt?: number;
};

// Switching the penalty preview scenario must not duplicate its sample cases.
export function reviewQueue(list: Review[], admin: boolean, scenarios: Record<string, Scenario>) {
  if (!admin) return [];
  const time = (r: Review) => r.notifiedAt ?? Date.parse(r.appeal.decidedAt ?? r.appeal.createdAt);
  return list
    .filter(
      (r) =>
        !r.example ||
        r.notifiedAt !== undefined ||
        'seat' in r.record ||
        r.record.scenario === (scenarios[r.member] ?? 'normal')
    )
    .sort((a, b) => time(b) - time(a));
}

function append(
  list: Review[],
  member: string,
  record: Review['record'],
  appeal: Appeal,
  example = false
): Review[] {
  return [{ id: 'appeal-' + (list.length + 1), member, record, appeal, example }, ...list];
}

export function includeExamples(list: Review[], member: string, scenario: Scenario) {
  for (const item of penalties(scenario, {}).items) {
    if (item.appeal && !latest(list, member, item.id)) list = append(list, member, item, item.appeal, true);
  }
  return list;
}

function submissions(list: Review[], member: string) {
  const entries: Record<string, Appeal> = {};
  for (const r of list) if (r.member === member) entries[r.record.id] ??= r.appeal;
  return entries;
}

export function requestPenalty(list: Review[], member: string, item: RecordItem, reason: string) {
  const current = submissions(list, member);
  const next = submitAppeal(current, item, reason);
  return next === current ? list : append(list, member, item, next[item.id]!);
}

export function requestAttendance(
  list: Review[],
  member: string,
  activity: PreviewSingleGameActivity,
  seat: number,
  from: PreviewAttendanceResult,
  reason: string
) {
  const { id, status, pending } = attendanceFor(list, member, activity.id, seat);
  const requested = from === 'PRESENT' ? 'ABSENT' : 'PRESENT';
  const end = Date.parse(activity.startsAt) + activity.durationMinutes * 60000;
  const absent = activity.continued || activity.registeredCount + 1 >= activity.capacity;
  const current = status ?? activity.attendance?.[seat]?.status ?? (absent ? 'ABSENT' : undefined);
  if (
    !validExplanation(reason) ||
    activity.canceled ||
    !Number.isInteger(seat) ||
    seat < 1 ||
    seat > activity.capacity ||
    activity.initialRegistration?.seatNumber !== seat ||
    !activity.registrationPreviewTime ||
    !(Date.parse(activity.registrationPreviewTime) >= end) ||
    from !== current ||
    pending
  )
    return list;
  return append(list, member, { id, activity, seat, from, requested }, pendingAppeal(reason));
}

export function decide(
  list: Review[],
  id: string,
  admin: boolean,
  handler: string,
  approved: boolean,
  explanation: string,
  now: number
) {
  const entry = list.find((r) => r.id === id);
  if (
    !admin ||
    !entry ||
    entry.appeal.status !== 'PENDING' ||
    latest(list, entry.member, entry.record.id) !== entry ||
    !validExplanation(explanation)
  )
    return list;
  const appeal: Appeal = {
    ...entry.appeal,
    status: approved ? 'APPROVED' : 'REJECTED',
    decisionReason: explanation.trim(),
    decidedAt: previewNow.toISOString()
  };
  return list.map((r) => (r === entry ? { ...r, appeal, handler, notifiedAt: now } : r));
}

export function standingFor(list: Review[], member: string, scenario: Scenario) {
  // Pending cases must come from the shared queue, never from opening the member's screen.
  const standing = penalties(scenario, submissions(list, member), false);
  // A correction changes the existing attendance result. Sending or rejecting a request costs nothing.
  const adjustment = list.reduce(
    (sum, r) =>
      r.member === member && 'seat' in r.record && r.appeal.status === 'APPROVED'
        ? sum + pointChange(r.record)
        : sum,
    0
  );
  const balance = standing.points + adjustment;
  const points = Math.max(0, balance);
  return { ...standing, adjustment, balance, points, restricted: points >= 3 };
}

export function initialReviews(demo: boolean) {
  let list = includeExamples([], 'owner', 'normal');
  if (!demo) return list;
  const [fishing, , treasure, raid] = penalties('normal', {}).items;
  if (!fishing || !treasure || !raid) return list;
  // Each request in the comparison can be followed through to a selectable member's inbox.
  list = append(list, 'friend', treasure, {
    ...pendingAppeal('当晚服务器临时维护，和已经报名的队员商量后取消了活动。能否撤销这次记点？'),
    createdAt: '2026-12-05T19:36:00+08:00'
  });
  const activity: PreviewSingleGameActivity = {
    ...raid.activity,
    id: 'attended-raid',
    registrationSeats: previewActivitySeats(raid.activity).map((s, i) => ({ ...s, occupied: i !== 5 })),
    initialRegistration: { scene: 'GAME', seatNumber: 6 },
    registeredCount: raid.activity.capacity - 1,
    initiallyWithdrawn: undefined
  };
  list = requestAttendance(
    list,
    'owner',
    activity,
    6,
    'ABSENT',
    '当晚在第 6 号位，进本后一直在队里。麻烦核对一下当晚的队伍记录。'
  );
  return requestPenalty(
    list,
    'guest',
    fishing,
    '集合时间临时提前了，赶不上新的船次。退出前已经和发起人确认过，也找到了补位的朋友。请帮忙核对。'
  );
}

// Only the historical preview assertions use these simulated seats, point deltas and notices.
// The actual client reads authoritative scores and a specific receipt (tests/astra/score-client.test.mjs).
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
