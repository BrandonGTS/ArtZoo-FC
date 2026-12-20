import { ownsActivity, type PreviewActivity } from './activities-preview-data';
import { isCanceledActivity } from './registration-rules';

function activeHost(activity: PreviewActivity, owns: boolean, now: number) {
  return owns && !isCanceledActivity(activity) && Date.parse(activity.startsAt) > now;
}

function canEdit(activity: PreviewActivity, owns: boolean, now: number) {
  return activeHost(activity, owns, now) && (activity.mode === 'SINGLE' || Boolean(activity.confirmed));
}

export function previewManagementAvailability(
  activity: PreviewActivity,
  registeredCount: number,
  now: number
) {
  const remaining = Date.parse(activity.startsAt) - now;
  const active = activeHost(activity, Boolean(activity.owned), now);
  const managesPeriod = canEdit(activity, Boolean(activity.owned), now);
  return {
    edit: managesPeriod,
    reschedule:
      managesPeriod &&
      (activity.mode === 'SERIES' ||
        activity.scene === 'OFFLINE' ||
        registeredCount === 0 ||
        remaining >= 4 * 60 * 60_000),
    cancel: managesPeriod,
    continue:
      active &&
      activity.scene === 'GAME' &&
      activity.mode === 'SINGLE' &&
      !activity.continued &&
      registeredCount < activity.capacity &&
      now >= Date.parse(activity.registrationClosesAt),
    confirm:
      active &&
      activity.mode === 'SERIES' &&
      activity.period.number === 1 &&
      !activity.confirmed &&
      activity.capacity > 0 &&
      registeredCount === activity.capacity
  };
}

export function activityTarget(
  pathname: string,
  items: readonly PreviewActivity[],
  host: string | null,
  now: number
) {
  if (!pathname.startsWith('/activities/')) return { kind: 'list' } as const;
  if (pathname === '/activities/new') return { kind: host ? 'new' : 'missing' } as const;
  const [, , id, action, ...extra] = pathname.split('/');
  const activity = items.find((item) => item.id === id);
  if (!activity || extra.length) return { kind: 'missing' } as const;
  if (action === undefined) return { kind: 'detail', activity } as const;
  if (action === 'edit' && canEdit(activity, ownsActivity(activity, host), now))
    return { kind: 'edit', activity } as const;
  return { kind: 'missing' } as const;
}
