import { ownsActivity, type PreviewActivity, type PreviewRegistration } from './activities-preview-data';
import type { PreviewActivityTemplate } from './preview-activity-draft';

export type RegistrationRecord = { selection: PreviewRegistration; withdrawn?: true; freeWithdrawal?: true };

export function registrationKey(activity: PreviewActivity) {
  return activity.mode === 'SERIES' ? activity.period.seriesId : activity.id;
}

export function activeRegistration(activity: PreviewActivity, record: RegistrationRecord | undefined) {
  if (record) return record.withdrawn ? undefined : record.selection;
  return activity.mode === 'SINGLE' ? activity.initialRegistration : undefined;
}

export type ActivitySchedule = {
  items: readonly PreviewActivity[];
  records: Record<string, RegistrationRecord | undefined>;
  template?: PreviewActivityTemplate;
  saveTemplate(template: PreviewActivityTemplate): boolean;
  saveActivities(items: readonly PreviewActivity[]): boolean;
  register(activity: PreviewActivity, selection: PreviewRegistration): boolean;
  move(activity: PreviewActivity, from: PreviewRegistration, selection: PreviewRegistration): boolean;
  withdraw(activity: PreviewActivity, selection: PreviewRegistration): boolean;
  writeError?: string;
};

// No browser-side substitute for an accepted booking or a saved schedule.
export const unavailableSchedule: ActivitySchedule = {
  items: [],
  records: {},
  saveTemplate: () => false,
  saveActivities: () => false,
  register: () => false,
  move: () => false,
  withdraw: () => false,
  writeError: '活动服务暂时不可用，请稍后再试。'
};

function activeHost(activity: PreviewActivity, owns: boolean, now: number) {
  return owns && !activity.canceled && Date.parse(activity.startsAt) > now;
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
