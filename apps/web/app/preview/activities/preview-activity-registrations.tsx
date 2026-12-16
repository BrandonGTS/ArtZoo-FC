'use client';

import { ACTIVITY_JOBS, activityStatus, activityWithdrawalPenalty, jobMeetsSeat } from '@artzoo/domain';
import { usePreviewAccount } from '../profile/preview-account';
import { usePreviewIdentity, useViewerStates } from '../profile/preview-identity';
import { createContext, type ReactNode, useContext } from 'react';
import { previewToday } from './activities-preview-data';
import type {
  PreviewActivity,
  PreviewActivitySeat,
  PreviewGameActivity,
  PreviewRegistration
} from './activities-preview-data';
import { usePreviewActivityPlanning } from './preview-activity-planning';

type RegistrationRecord = { selection: PreviewRegistration; withdrawn?: true; freeWithdrawal?: true };
type RegistrationRecords = Readonly<Record<string, RegistrationRecord | undefined>>;
type RegistrationStore = {
  records: RegistrationRecords;
  roster(activity: PreviewActivity): PreviewActivity;
  register(activity: PreviewActivity, registration: PreviewRegistration): void;
  move(activity: PreviewGameActivity, from: PreviewRegistration, to: PreviewRegistration): void;
  withdraw(activity: PreviewActivity, registration: PreviewRegistration): void;
  allowFreeWithdrawal(activity: PreviewActivity): void;
};

const PreviewActivityRegistrations = createContext<RegistrationStore | null>(null);

function registrationKey(activity: PreviewActivity) {
  return activity.mode === 'SERIES' ? activity.period.seriesId : activity.id;
}

function activeRegistration(activity: PreviewActivity, record: RegistrationRecord | undefined) {
  if (record) return record.withdrawn ? undefined : record.selection;
  return activity.mode === 'SINGLE' ? activity.initialRegistration : undefined;
}

export function previewRegistrationTime(activity: PreviewActivity) {
  if (activity.registrationPreviewTime) return Date.parse(activity.registrationPreviewTime);
  return Date.parse(activity.registrationClosesAt ?? activity.startsAt) - 2 * 60 * 60_000;
}

export function previewActivityStatus(activity: PreviewActivity, registeredCount: number) {
  if (activity.mode === 'SERIES' && activity.seriesCanceled) return 'SERIES_CANCELED';
  if (activity.canceled) return 'CANCELLED';

  const now = new Date(previewRegistrationTime(activity));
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

export function previewActivitySeats(activity: PreviewGameActivity): readonly PreviewActivitySeat[] {
  return (
    activity.registrationSeats ??
    Array.from({ length: activity.capacity }, (_, index) => ({
      requirement: { kind: 'ANY' },
      occupied: index < activity.registeredCount
    }))
  );
}

const previewMemberNames = ['青禾', '白露', '暮星', '雨燕', '小满', '松风', '月见', '云杉'];

export function previewSeatMember(activity: PreviewGameActivity, index: number) {
  const seat = previewActivitySeats(activity)[index];
  if (seat?.member) return seat.member;
  const jobs =
    activity.dutyType && seat ? ACTIVITY_JOBS.filter(({ name }) => jobMeetsSeat(seat.requirement, name)) : [];
  return {
    name: previewMemberNames[index] ?? `团员 ${index + 1}`,
    job: jobs[index % jobs.length]?.name
  };
}

export function previewRegistrationStatus(
  activity: PreviewActivity,
  registration?: PreviewRegistration
): 'registered' | 'closed' | 'full' | 'open' {
  if (activity.canceled) return 'closed';
  if (registration) return 'registered';
  if (activity.mode === 'SERIES' && (activity.period.number !== 1 || activity.confirmed)) return 'closed';
  if (
    !activity.registrationClosesAt ||
    previewRegistrationTime(activity) >= Date.parse(activity.registrationClosesAt)
  )
    return 'closed';
  if (activity.capacity !== null && activity.registeredCount >= activity.capacity) return 'full';
  return 'open';
}

export function canMovePreviewRegistration(activity: PreviewActivity) {
  return (
    activity.scene === 'GAME' &&
    !activity.canceled &&
    (activity.mode === 'SINGLE' || (activity.period.number === 1 && !activity.confirmed)) &&
    Boolean(
      activity.registrationClosesAt &&
      previewRegistrationTime(activity) < Date.parse(activity.registrationClosesAt)
    )
  );
}

export function previewWithdrawal(
  activity: PreviewActivity,
  freeWithdrawal = false
): { allowed: true; points: 0 | 1 } | { allowed: false; reason: string } {
  if (activity.canceled) return { allowed: false, reason: '活动已取消' };
  const now = previewRegistrationTime(activity);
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

export function PreviewActivityRegistrationProvider({ children }: { children: ReactNode }) {
  const { logged, viewer } = usePreviewIdentity();
  const people = usePreviewAccount();
  const states = useViewerStates<RegistrationRecords>(() => ({}));
  const [records, setRecords] = states[viewer];

  // Other accounts occupy shared seats, but never supply my registration or withdrawal.
  function roster(activity: PreviewActivity): PreviewActivity {
    if (activity.mode === 'SERIES' && activity.period.number > 1 && !activity.confirmed) return activity;
    const key = registrationKey(activity);
    const seats = activity.scene === 'GAME' ? [...previewActivitySeats(activity)] : [];
    let registeredCount = activity.registeredCount;
    for (const id of ['owner', 'guest', 'friend'] as const) {
      if (id === viewer) continue;
      const record = states[id][0][key];
      if (!record && id !== 'owner') continue;
      const entry = activeRegistration(activity, record);
      if (!entry) continue;
      registeredCount++;
      if (entry.scene === 'GAME') {
        const member = logged ? { name: people[id].name, job: entry.job } : undefined;
        seats[entry.seatNumber - 1] = { ...seats[entry.seatNumber - 1]!, occupied: true, member };
      }
    }
    const base =
      viewer === 'owner'
        ? activity
        : { ...activity, initialRegistration: undefined, initiallyWithdrawn: undefined };
    if (registeredCount === activity.registeredCount) return base;
    return base.scene === 'GAME'
      ? { ...base, registeredCount, registrationSeats: seats }
      : { ...base, registeredCount };
  }

  function register(activity: PreviewActivity, registration: PreviewRegistration) {
    if (!logged) return;
    const key = registrationKey(activity);
    setRecords((current) => {
      if (previewRegistrationStatus(activity, activeRegistration(activity, current[key])) !== 'open')
        return current;
      if (!isPreviewRegistrationValid(activity, registration)) return current;
      return { ...current, [key]: { selection: registration } };
    });
  }

  function move(activity: PreviewGameActivity, from: PreviewRegistration, to: PreviewRegistration) {
    if (!logged) return;
    const key = registrationKey(activity);
    setRecords((current) => {
      if (
        !canMovePreviewRegistration(activity) ||
        activeRegistration(activity, current[key]) !== from ||
        from.scene !== 'GAME' ||
        to.scene !== 'GAME' ||
        from.seatNumber === to.seatNumber ||
        !isPreviewRegistrationValid(activity, to)
      )
        return current;
      return { ...current, [key]: { ...current[key], selection: to } };
    });
  }

  function withdraw(activity: PreviewActivity, registration: PreviewRegistration) {
    if (!logged) return;
    const key = registrationKey(activity);
    setRecords((current) => {
      if (!previewWithdrawal(activity, current[key]?.freeWithdrawal).allowed) return current;
      if (activeRegistration(activity, current[key]) !== registration) return current;
      return { ...current, [key]: { selection: registration, withdrawn: true } };
    });
  }

  function allowFreeWithdrawal(activity: PreviewActivity) {
    if (activity.mode !== 'SINGLE' || activity.scene !== 'GAME') return;
    if (!logged) return;
    const key = registrationKey(activity);
    setRecords((current) => {
      const registration = activeRegistration(activity, current[key]);
      return registration
        ? { ...current, [key]: { selection: registration, freeWithdrawal: true } }
        : current;
    });
  }

  return (
    <PreviewActivityRegistrations.Provider
      value={{ records, roster, register, move, withdraw, allowFreeWithdrawal }}
    >
      {children}
    </PreviewActivityRegistrations.Provider>
  );
}

export function useOpenActivities(openId?: string) {
  const store = useContext(PreviewActivityRegistrations);
  if (!store) throw new Error('Missing preview activity registration provider');
  const { activities } = usePreviewActivityPlanning();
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
  const store = useContext(PreviewActivityRegistrations);
  if (!store) throw new Error('Missing preview activity registration provider');
  const { activities } = usePreviewActivityPlanning();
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
  const store = useContext(PreviewActivityRegistrations);
  if (!store) throw new Error('Missing preview activity registration provider');
  const { activities } = usePreviewActivityPlanning();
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
    registeredCount: activity.canceled ? 0 : roster.registeredCount + Number(Boolean(registration)),
    withdrawn,
    freeWithdrawal: record?.freeWithdrawal === true,
    register: store.register,
    move: store.move,
    withdraw: store.withdraw,
    allowFreeWithdrawal: store.allowFreeWithdrawal
  };
}
