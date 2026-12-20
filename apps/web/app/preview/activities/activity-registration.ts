import { isMemberId } from '@artzoo/domain';
import { AccountApiError } from '../../../components/account/api';
import { apiWrite } from '../client';
import type { PreviewActivity, PreviewRegistration } from './activities-preview-data';
import { previewManagementAvailability } from './activity-session';
import {
  previewWithdrawal,
  canMovePreviewRegistration,
  previewRegistrationStatus,
  isPreviewRegistrationValid
} from './registration-rules';

export type ActivityAction = 'register' | 'move' | 'withdraw' | 'continue' | 'cancel' | 'confirm';
export type ActivityEffect = {
  id: string;
  scheduleVersion: number;
  rosterVersion: number;
  points: 0 | 1 | 2;
  registrationId?: string;
  version?: number;
};
type Result = Pick<PreviewActivity, 'id' | 'scheduleVersion' | 'rosterVersion' | 'registration'>;
type Write = (path: string, body: object, requestId: string) => Promise<Result>;
const validVersion = (version?: number) => Number.isSafeInteger(version) && version! >= 0;

export function effectMatches(
  activity: PreviewActivity,
  action: ActivityAction,
  effect?: ActivityEffect
): effect is ActivityEffect {
  if (
    !effect ||
    !validVersion(effect.scheduleVersion) ||
    !validVersion(effect.rosterVersion) ||
    effect.id !== activity.id ||
    effect.scheduleVersion !== activity.scheduleVersion ||
    effect.rosterVersion !== activity.rosterVersion ||
    (effect.points !== 0 &&
      (activity.mode !== 'SINGLE' ||
        activity.scene !== 'GAME' ||
        effect.points !== (action === 'withdraw' ? 1 : 2)))
  )
    return false;
  if (action === 'cancel') return true;
  const current = activity.registration;
  return (
    action === 'withdraw' &&
    !!current &&
    effect.registrationId === current.id &&
    effect.version === current.version
  );
}

// These times only schedule another server estimate. The browser never
// decides whether a withdrawal or cancellation is exempt.
export function nextEffectRefresh(activity: PreviewActivity, action: ActivityAction | 'view', now: number) {
  if (
    activity.canceled ||
    activity.mode !== 'SINGLE' ||
    activity.scene !== 'GAME' ||
    (action !== 'withdraw' && action !== 'cancel')
  )
    return;
  const start = Date.parse(activity.startsAt);
  const values = [start - (action === 'withdraw' ? 2 : 4) * 3_600_000 + 1, start];
  if (action === 'cancel') values.push(Date.parse(activity.registrationClosesAt));
  return values.filter((t) => t > now).sort((a, b) => a - b)[0];
}

// The snapshot belongs to the open confirmation. A refresh may change what is
// displayed but cannot grant permission to confirm a different operation.
export function changedAction(original: PreviewActivity, latest: PreviewActivity, action: ActivityAction) {
  if (
    original.id !== latest.id ||
    original.mode !== latest.mode ||
    original.scheduleVersion !== latest.scheduleVersion ||
    latest.canceled
  )
    return true;
  if (
    original.mode === 'SERIES' &&
    latest.mode === 'SERIES' &&
    (latest.seriesCanceled ||
      original.confirmed !== latest.confirmed ||
      original.period.seriesId !== latest.period.seriesId ||
      original.period.number !== latest.period.number)
  )
    return true;
  if (action !== 'register' && action !== 'move' && original.rosterVersion !== latest.rosterVersion)
    return true;
  if (action === 'continue' || action === 'cancel' || action === 'confirm')
    return !latest.owned || latest.creatorId !== original.creatorId;
  return (
    original.registration?.id !== latest.registration?.id ||
    original.registration?.version !== latest.registration?.version
  );
}

function expired(message = '活动或报名状态已变化，请返回活动重新确认。'): never {
  throw new AccountApiError({ code: 'CONFLICT', message });
}

function validEvent(activity: PreviewActivity) {
  if (activity.mode === 'SINGLE') return true;
  if (activity.mode !== 'SERIES' || activity.scene !== 'GAME' || activity.seriesCanceled || !activity.period)
    return false;
  const { seriesId, number, total } = activity.period;
  return (
    isMemberId(seriesId) &&
    Number.isInteger(total) &&
    total >= 2 &&
    total <= 10 &&
    Number.isInteger(number) &&
    number >= 1 &&
    number <= total
  );
}

export function registrationBody(
  viewer: string,
  activity: PreviewActivity,
  action: ActivityAction,
  choice?: PreviewRegistration,
  effect?: ActivityEffect,
  now = Date.now(),
  agreed?: boolean
) {
  const { id, scheduleVersion, rosterVersion, registration } = activity;
  if (
    !isMemberId(viewer) ||
    !isMemberId(id) ||
    !validEvent(activity) ||
    activity.canceled ||
    !validVersion(scheduleVersion) ||
    !validVersion(rosterVersion)
  )
    expired();
  const base = { id, scheduleVersion, expectedViewer: viewer };
  if (action === 'continue' || action === 'cancel' || action === 'confirm') {
    if (
      activity.creatorId !== viewer ||
      !previewManagementAvailability(activity, activity.registeredCount, now)[action]
    )
      expired();
    if (action !== 'cancel') return { ...base, rosterVersion };
    if (!effectMatches(activity, action, effect)) expired();
    const cancel = { ...base, rosterVersion, expectedPoints: effect.points };
    if (activity.mode === 'SINGLE') return cancel;
    if (agreed !== true) expired('取消本期前须征得全员同意。');
    return { ...cancel, agreed };
  }
  const booking = () => {
    if (!registration || !isMemberId(registration.id) || !validVersion(registration.version)) expired();
    return { registrationId: registration.id, version: registration.version };
  };
  if (action === 'withdraw') {
    if (!previewWithdrawal(activity, now).allowed || !effectMatches(activity, action, effect)) expired();
    return { ...base, ...booking(), expectedPoints: effect.points };
  }
  if (!choice || !isPreviewRegistrationValid(activity, choice)) expired('席位或职业已不适用，请重新选择。');
  if (action === 'move') {
    if (
      !canMovePreviewRegistration(activity, now) ||
      choice.scene !== 'GAME' ||
      registration?.scene !== 'GAME' ||
      choice.seatNumber === registration.seatNumber
    )
      expired();
  } else if (previewRegistrationStatus(activity, registration, now) !== 'open') expired();
  if (choice.scene === 'OFFLINE') return base;
  const seatId =
    activity.scene === 'GAME' ? activity.registrationSeats?.[choice.seatNumber - 1]?.id : undefined;
  if (!seatId || !isMemberId(seatId)) expired();
  return {
    ...base,
    seatId,
    ...(choice.job ? { job: choice.job } : {}),
    ...(action === 'move' ? booking() : {})
  };
}

function accepted(
  result: Result,
  activity: PreviewActivity,
  action: ActivityAction,
  choice?: PreviewRegistration
) {
  if (
    !result ||
    result.id !== activity.id ||
    !validVersion(result.scheduleVersion) ||
    !validVersion(result.rosterVersion)
  )
    return false;
  if (action === 'cancel' || action === 'continue' || action === 'confirm')
    return (
      result.scheduleVersion! > activity.scheduleVersion! &&
      (action === 'continue' || result.rosterVersion! > activity.rosterVersion!)
    );
  if (result.scheduleVersion !== activity.scheduleVersion) return false;
  if (result.rosterVersion! <= activity.rosterVersion!) return false;
  if (action === 'withdraw') return !result.registration;
  const entry = result.registration;
  if (!entry || !isMemberId(entry.id) || !validVersion(entry.version) || entry.scene !== choice?.scene)
    return false;
  if (
    action === 'move' &&
    (entry.id !== activity.registration?.id || entry.version <= activity.registration.version)
  )
    return false;
  return (
    entry.scene === 'OFFLINE' ||
    (choice.scene === 'GAME' && entry.seatNumber === choice.seatNumber && entry.job === choice.job)
  );
}

export function registrationWriter(owner: string, send: Write = apiWrite) {
  let pending: { intent: string; requestId: string } | undefined;
  return async (
    viewer: string,
    activity: PreviewActivity,
    action: ActivityAction,
    choice?: PreviewRegistration,
    effect?: ActivityEffect,
    agreed?: boolean
  ) => {
    if (owner !== viewer) expired('账号已切换，请重新打开活动。');
    const body = registrationBody(viewer, activity, action, choice, effect, Date.now(), agreed);
    const intent = action + JSON.stringify(body);
    if (pending?.intent !== intent) pending = { intent, requestId: crypto.randomUUID() };
    const result = await send('activities/' + action, body, pending.requestId);
    if (!accepted(result, activity, action, choice))
      throw new AccountApiError({ code: 'SERVICE_UNAVAILABLE', message: '暂时无法确认操作结果，请重试。' });
    pending = undefined;
    return result;
  };
}
