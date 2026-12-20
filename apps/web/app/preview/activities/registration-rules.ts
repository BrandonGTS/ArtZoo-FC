import { activityStatus, jobMeetsSeat } from '@artzoo/domain';
import {
  previewActivitySeats,
  type PreviewActivity,
  type PreviewGameActivity,
  type PreviewRegistration
} from './activities-preview-data';

export function blockNewGame(
  scene: PreviewActivity['scene'],
  existing: boolean,
  restriction: boolean,
  unavailable: boolean
) {
  return scene === 'GAME' && !existing && (restriction || unavailable);
}

export function nextActivityRefresh(items: readonly PreviewActivity[], now: number) {
  let next: number | undefined;
  const consider = (t: number) => {
    if (t > now && (next === undefined || t < next)) next = t;
  };
  for (const activity of items) {
    if (isCanceledActivity(activity)) continue;
    if (activity.registrationClosesAt) consider(Date.parse(activity.registrationClosesAt));
    const start = Date.parse(activity.startsAt);
    consider(start);
    consider(start + activity.durationMinutes * 60000);
    if (activity.mode === 'SINGLE' && activity.scene === 'GAME') {
      for (const slot of Object.values(activity.attendanceSlots ?? {}))
        if (slot?.canAppeal && slot.deadline) consider(Date.parse(slot.deadline));
    }
  }
  return next;
}

export function isCanceledActivity(activity: PreviewActivity) {
  return !!activity.canceled || (activity.mode === 'SERIES' && !!activity.seriesCanceled);
}

export function previewActivityStatus(activity: PreviewActivity, registeredCount: number, time = Date.now()) {
  if (activity.mode === 'SERIES' && activity.seriesCanceled) return 'SERIES_CANCELED';
  if (activity.canceled) return 'CANCELLED';

  const now = new Date(time);
  const start = new Date(activity.startsAt);
  const end = new Date(start.getTime() + activity.durationMinutes * 60_000);
  const full = activity.capacity !== null && registeredCount >= activity.capacity;
  if (activity.mode === 'SERIES') {
    if (!activity.confirmed) {
      // The worker performs the cancellation. Until it commits, never show
      // an unconfirmed event as in progress, complete or already cancelled.
      if (now >= start) return 'SERIES_PENDING';
      if (activity.period.number > 1) return 'SERIES_WAITING';
      if (!full && activity.registrationClosesAt && time >= Date.parse(activity.registrationClosesAt))
        return 'SERIES_PENDING';
    }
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
  if (isCanceledActivity(activity)) return 'closed';
  if (registration) return 'registered';
  if (activity.mode === 'SERIES' && (activity.period.number !== 1 || activity.confirmed)) return 'closed';
  if (!activity.registrationClosesAt || !(now < Date.parse(activity.registrationClosesAt))) return 'closed';
  if (activity.capacity !== null && activity.registeredCount >= activity.capacity) return 'full';
  return 'open';
}

export function canMovePreviewRegistration(activity: PreviewActivity, now = Date.now()) {
  return (
    activity.scene === 'GAME' &&
    !isCanceledActivity(activity) &&
    (activity.mode === 'SINGLE' || (activity.period.number === 1 && !activity.confirmed)) &&
    Boolean(activity.registrationClosesAt && now < Date.parse(activity.registrationClosesAt))
  );
}

export function previewWithdrawal(
  activity: PreviewActivity,
  now = Date.now()
): { allowed: true } | { allowed: false; reason: string } {
  if (isCanceledActivity(activity)) return { allowed: false, reason: '活动已取消' };
  if (activity.mode === 'SERIES' || activity.scene === 'OFFLINE') {
    if (activity.mode === 'SERIES') {
      if (activity.confirmed) return { allowed: false, reason: '已成团，名单已锁定' };
      if (activity.period.number !== 1) return { allowed: false, reason: '仅首期开放报名' };
    }
    return activity.registrationClosesAt && now < Date.parse(activity.registrationClosesAt)
      ? { allowed: true }
      : { allowed: false, reason: '报名已截止' };
  }
  const startsAt = new Date(activity.startsAt);
  if (now >= startsAt.getTime()) return { allowed: false, reason: '活动已开始' };
  return { allowed: true };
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
