'use client';

import { previewToday, type PreviewActivity, type PreviewRegistration } from './activities-preview-data';
import { usePreviewActivityPlanning } from './preview-activity-planning';
import { previewActivityStatus } from './registration-rules';
import { activeRegistration, registrationKey } from './activity-session';

export { previewActivitySeats } from './activities-preview-data';
export * from './registration-rules';

type RegistrationStore = ReturnType<typeof usePreviewActivityPlanning>['registrations'];

export function useOpenActivities(openId?: string) {
  const { activities, registrations: store } = usePreviewActivityPlanning();
  const now = Date.parse(previewToday);
  const available = activities.flatMap((activity) => {
    const { id, startsAt, registrationClosesAt, capacity, canceled } = activity;
    if (canceled || (activity.mode === 'SERIES' && (activity.seriesCanceled || activity.period.number > 1)))
      return [];
    if (Date.parse(startsAt) <= now || !registrationClosesAt || Date.parse(registrationClosesAt) <= now)
      return [];
    const { registeredCount } = registrationFor(activity, activities, store);
    if (id !== openId && capacity !== null && registeredCount >= capacity) return [];
    return [{ activity, registeredCount }];
  });
  return available.sort((a, b) => Date.parse(a.activity.startsAt) - Date.parse(b.activity.startsAt));
}

export function usePreviewActivityRegistration(activity: PreviewActivity) {
  const { activities, registrations: store } = usePreviewActivityPlanning();
  return registrationFor(activity, activities, store);
}

export type PersonalActivity = {
  activity: PreviewActivity;
  registration?: PreviewRegistration;
  wasRegistered: boolean;
  withdrawn: boolean;
  registeredCount: number;
  status: ReturnType<typeof previewActivityStatus>;
};

// Keep an open dialog mounted until it closes, even after the member withdraws.
export function usePersonalActivities(openId?: string, history = false) {
  const { activities, registrations: store } = usePreviewActivityPlanning();
  return activities
    .flatMap<PersonalActivity>((activity) => {
      const { registration, registeredCount, wasRegistered, withdrawn } = registrationFor(
        activity,
        activities,
        store
      );
      const joined = history ? wasRegistered : Boolean(registration);
      if (!activity.owned && !joined && activity.id !== openId) return [];
      const status = previewActivityStatus(activity, registeredCount);
      return [{ activity, registeredCount, registration, wasRegistered, withdrawn, status }];
    })
    .sort((a, b) => Date.parse(a.activity.startsAt) - Date.parse(b.activity.startsAt));
}

function registrationFor(
  activity: PreviewActivity,
  activities: readonly PreviewActivity[],
  store: RegistrationStore
) {
  const roster = store.roster(
    activity.mode === 'SERIES' && activity.confirmed && activity.period.number > 1
      ? (activities.find(
          (item) =>
            item.mode === 'SERIES' &&
            item.period.seriesId === activity.period.seriesId &&
            item.period.number === 1
        ) ?? activity)
      : activity
  );
  const record =
    activity.mode === 'SINGLE' || activity.period.number === 1 || activity.confirmed
      ? store.records[registrationKey(activity)]
      : undefined;
  // Keep the sign-up in history when cancellation releases the seat.
  const selection = activeRegistration(roster, record);
  const registration = activity.canceled ? undefined : selection;
  const withdrawn = record
    ? record.withdrawn === true
    : roster.mode === 'SINGLE' && roster.scene === 'GAME' && !!roster.initiallyWithdrawn;
  return {
    roster,
    registration,
    wasRegistered: Boolean(selection || withdrawn),
    blocked: store.gameRestricted && activity.scene === 'GAME' && !registration,
    registeredCount: activity.canceled ? 0 : roster.registeredCount + Number(Boolean(registration)),
    withdrawn,
    freeWithdrawal: record?.freeWithdrawal === true,
    register: store.register,
    move: store.move,
    withdraw: store.withdraw
  };
}
