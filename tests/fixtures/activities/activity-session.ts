import type { Delivery } from '../../../apps/web/app/preview/messages/inbox';
import { formatPreviewDateTime } from '../../../apps/web/app/preview/preview-format';
import {
  ownsActivity,
  previewActivitySeats,
  type PreviewActivity,
  type PreviewRegistration
} from './activities-preview-data';
import {
  canMovePreviewRegistration,
  isPreviewRegistrationValid,
  previewRegistrationStatus,
  previewWithdrawal
} from '../../../apps/web/app/preview/activities/registration-rules';
function registrationKey(activity: PreviewActivity) {
  return activity.mode === 'SERIES' ? activity.period.seriesId : activity.id;
}

function activeRegistration(activity: PreviewActivity, record: RegistrationRecord | undefined) {
  if (record) return record.withdrawn ? undefined : record.selection;
  return activity.mode === 'SINGLE' ? activity.initialRegistration : undefined;
}

type RegistrationRecord = { selection: PreviewRegistration; withdrawn?: true; freeWithdrawal?: true };
type RegistrationRecords = Record<string, RegistrationRecord | undefined>;
type Roster = Record<string, RegistrationRecords>;
export type ActivitySession = {
  activities: readonly PreviewActivity[];
  roster: Roster;
  receipts: Delivery[];
};
export type Participant = { id: string; name: string; restricted: boolean };

export { registrationKey };

function sampleTime(activity: PreviewActivity) {
  return activity.registrationPreviewTime
    ? Date.parse(activity.registrationPreviewTime)
    : Date.parse(activity.registrationClosesAt ?? activity.startsAt) - 2 * 60 * 60_000;
}

// The sample's initial booking belongs only to the original account. A series shares one roster.
function participants(roster: Roster, activity: PreviewActivity) {
  const key = registrationKey(activity);
  const members = new Map<string, PreviewRegistration>();
  for (const id of new Set(['owner', ...Object.keys(roster)])) {
    const record = roster[id]?.[key];
    if (!record && id !== 'owner') continue;
    const registration = activeRegistration(activity, record);
    if (registration) members.set(id, registration);
  }
  return members;
}

export function rosterFor(
  roster: Roster,
  activity: PreviewActivity,
  viewer: string,
  names: Record<string, string>
): PreviewActivity {
  if (activity.mode === 'SERIES' && activity.period.number > 1 && !activity.confirmed) return activity;
  const seats = activity.scene === 'GAME' ? [...previewActivitySeats(activity)] : [];
  let registeredCount = activity.registeredCount;
  for (const [id, entry] of participants(roster, activity)) {
    if (id === viewer) continue;
    registeredCount++;
    if (entry.scene === 'GAME') {
      const member = viewer !== 'anonymous' ? { name: names[id] ?? '成员', job: entry.job } : undefined;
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

function notify(
  list: Delivery[],
  activity: PreviewActivity,
  now: number,
  to: string,
  text: string,
  actor?: string,
  detail?: string
): Delivery[] {
  const period = activity.mode === 'SERIES' ? ' · 第 ' + activity.period.number + ' 期' : '';
  return [
    {
      id: 'activity-' + (list.length + 1),
      createdAt: now,
      to,
      target: 'activity',
      subjectId: activity.id,
      type: actor ? '我的招募' : '我的报名',
      name: actor ?? activity.title,
      text,
      summary: (detail ?? (actor ? activity.title : formatPreviewDateTime(activity.startsAt).label)) + period,
      picture: activity.artwork
    },
    ...list
  ];
}

function recordFor(roster: Roster, id: string, key: string, record: RegistrationRecord): Roster {
  return { ...roster, [id]: { ...roster[id], [key]: record } };
}

export type Booking =
  | { action: 'register'; selection: PreviewRegistration }
  | { action: 'move'; from: PreviewRegistration; selection: PreviewRegistration }
  | { action: 'withdraw'; selection: PreviewRegistration };

// Validate against the latest seat map. Only a successful write can enqueue a receipt.
export function book(
  state: ActivitySession,
  id: string,
  person: Participant,
  event: Booking,
  now: number
): ActivitySession {
  const activity = state.activities.find((item) => item.id === id);
  if (
    !activity ||
    person.id === 'anonymous' ||
    activity.canceled ||
    (activity.mode === 'SERIES' && activity.seriesCanceled)
  )
    return state;
  const key = registrationKey(activity);
  const old = state.roster[person.id]?.[key];
  const view = rosterFor(state.roster, activity, person.id, {});
  const current = activeRegistration(view, old);
  const { selection, action } = event;
  if (action === 'withdraw') {
    if (current !== selection || !previewWithdrawal(activity, sampleTime(activity)).allowed) return state;
  } else {
    if (!isPreviewRegistrationValid(view, selection)) return state;
    if (action === 'move') {
      if (
        current !== event.from ||
        !canMovePreviewRegistration(activity, sampleTime(activity)) ||
        current.scene !== 'GAME' ||
        selection.scene !== 'GAME' ||
        current.seatNumber === selection.seatNumber
      )
        return state;
      return { ...state, roster: recordFor(state.roster, person.id, key, { ...old, selection }) };
    }
    if (
      (person.restricted && activity.scene === 'GAME') ||
      previewRegistrationStatus(view, current, sampleTime(activity)) !== 'open'
    )
      return state;
  }
  const roster = recordFor(
    state.roster,
    person.id,
    key,
    action === 'withdraw' ? { selection, withdrawn: true } : { selection }
  );
  const host = activity.creatorId ?? (activity.owned ? 'owner' : undefined);
  let receipts = state.receipts;
  if (host && person.id !== host) {
    const full = activity.mode === 'SERIES' && view.registeredCount + 1 === activity.capacity;
    const text =
      action === 'withdraw'
        ? '退出了你发起的活动'
        : full
          ? '报名了你的活动，已满员待成团'
          : '报名了你发起的活动';
    receipts = notify(receipts, activity, now, host, text, person.name);
  }
  if (action === 'register' && (activity.scene === 'OFFLINE' || activity.mode === 'SERIES')) {
    receipts = notify(receipts, activity, now, person.id, '报名成功');
  }
  return { ...state, roster, receipts };
}

export function saveSchedule(
  state: ActivitySession,
  items: readonly PreviewActivity[],
  host: string | null,
  restricted: boolean,
  now: number
): ActivitySession {
  if (!host) return state;
  const byId = new Map(state.activities.map((item) => [item.id, item]));
  let { roster, receipts } = state;
  for (const item of items) {
    const prior = byId.get(item.id);
    if (prior ? !ownsActivity(prior, host) || prior.canceled : restricted && item.scene === 'GAME') continue;
    byId.set(item.id, { ...item, creatorId: host });
    if (!prior) continue;
    const startMoved = Date.parse(item.startsAt) !== Date.parse(prior.startsAt);
    const endMoved = item.scene === 'OFFLINE' && item.durationMinutes !== prior.durationMinutes;
    const formed =
      item.mode === 'SERIES' &&
      prior.mode === 'SERIES' &&
      !prior.confirmed &&
      item.confirmed &&
      item.period.number === 1;
    if (!item.canceled && !startMoved && !endMoved && !formed) continue;
    const text = item.canceled ? '活动已取消' : formed ? '已确认成团' : '活动时间有变';
    const time = (event: PreviewActivity) =>
      formatPreviewDateTime(
        Date.parse(event.startsAt) + (!startMoved && endMoved ? event.durationMinutes * 60000 : 0)
      ).label;
    const detail =
      item.canceled || formed
        ? undefined
        : (startMoved ? '' : '结束时间 ') + time(prior) + ' → ' + time(item);
    for (const [id, selection] of participants(roster, prior)) {
      if (startMoved && !item.canceled && item.mode === 'SINGLE' && item.scene === 'GAME') {
        roster = recordFor(roster, id, item.id, { selection, freeWithdrawal: true });
      }
      receipts = notify(receipts, item, now, id, text, undefined, detail);
    }
  }
  return { activities: Array.from(byId.values()), roster, receipts };
}
