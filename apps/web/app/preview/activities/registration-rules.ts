import { activityStatus, activityWithdrawalPenalty, jobMeetsSeat } from '@artzoo/domain';
import {
  previewActivitySeats,
  type PreviewActivity,
  type PreviewGameActivity,
  type PreviewRegistration
} from './activities-preview-data';

export function previewActivityStatus(activity: PreviewActivity, registeredCount: number, time = Date.now()) {
  if (activity.mode === 'SERIES' && activity.seriesCanceled) return 'SERIES_CANCELED';
  if (activity.canceled) return 'CANCELLED';

  const now = new Date(time);
  const start = new Date(activity.startsAt);
  const end = new Date(start.getTime() + activity.durationMinutes * 60_000);
  const full = activity.capacity !== null && registeredCount >= activity.capacity;
  if (activity.mode === 'SERIES') {
    if (!activity.confirmed && activity.period.number > 1) return 'SERIES_WAITING';
    if (now < start && activity.confirmed) return 'SERIES_FORMED';
    if (now < start && full) return 'SERIES_READY';
  }
  if (activity.mode === 'SINGLE' && activity.scene === 'GAME' && activity.continued && now < start)
    return 'CONTINUED';
  return activityStatus(
    start,
    end,
    now,
    full,
    activity.registrationClosesAt ? new Date(activity.registrationClosesAt) : undefined
  );
}

export function previewSeatMember(activity: PreviewGameActivity, index: number) {
  return previewActivitySeats(activity)[index]?.member;
}

export function previewRegistrationStatus(
  activity: PreviewActivity,
  registration?: PreviewRegistration,
  now = Date.now()
): 'registered' | 'closed' | 'full' | 'open' {
  if (activity.canceled) return 'closed';
  if (registration) return 'registered';
  if (activity.mode === 'SERIES' && (activity.period.number !== 1 || activity.confirmed)) return 'closed';
  if (!activity.registrationClosesAt || now >= Date.parse(activity.registrationClosesAt)) return 'closed';
  if (activity.capacity !== null && activity.registeredCount >= activity.capacity) return 'full';
  return 'open';
}

export function canMovePreviewRegistration(activity: PreviewActivity, now = Date.now()) {
  return (
    activity.scene === 'GAME' &&
    !activity.canceled &&
    (activity.mode === 'SINGLE' || (activity.period.number === 1 && !activity.confirmed)) &&
    Boolean(activity.registrationClosesAt && now < Date.parse(activity.registrationClosesAt))
  );
}

export function previewWithdrawal(
  activity: PreviewActivity,
  freeWithdrawal = false,
  now = Date.now()
): { allowed: true; points: 0 | 1 } | { allowed: false; reason: string } {
  if (activity.canceled) return { allowed: false, reason: '活动已取消' };
  if (activity.mode === 'SERIES' || activity.scene === 'OFFLINE') {
    if (activity.mode === 'SERIES') {
      if (activity.confirmed) return { allowed: false, reason: '已成团，名单已锁定' };
      if (activity.period.number !== 1) return { allowed: false, reason: '仅首期开放报名' };
    }
    return activity.registrationClosesAt && now < Date.parse(activity.registrationClosesAt)
      ? { allowed: true, points: 0 }
      : { allowed: false, reason: '报名已截止' };
  }
  const startsAt = new Date(activity.startsAt);
  if (now >= startsAt.getTime()) return { allowed: false, reason: '活动已开始' };
  return { allowed: true, points: activityWithdrawalPenalty(startsAt, new Date(now), freeWithdrawal) };
}

export function isPreviewRegistrationValid(activity: PreviewActivity, registration: PreviewRegistration) {
  if (activity.scene === 'OFFLINE') return registration.scene === 'OFFLINE';
  if (registration.scene !== 'GAME') return false;
  const seat = previewActivitySeats(activity)[registration.seatNumber - 1];
  if (!seat || seat.occupied) return false;
  return activity.dutyType
    ? !!registration.job && jobMeetsSeat(seat.requirement, registration.job)
    : registration.job === undefined;
}
