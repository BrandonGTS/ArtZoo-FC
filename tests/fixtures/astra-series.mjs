import { fromBeijingPicker, toBeijingParts, toBeijingPicker } from '@artzoo/domain';
import {
  activityDraft,
  activityDetail,
  activityWrite,
  publishActivity,
  scheduleOf
} from './astra-activities.mjs';

export const seriesStart = toBeijingPicker(Date.now() + 3 * 86400000);
export const seriesWeekday = (start) => toBeijingParts(fromBeijingPicker(start)).weekday || 7;

export function seriesDraft(patch = {}) {
  const startsAt = patch.startsAt ?? seriesStart;
  return activityDraft({
    mode: 'SERIES',
    capacity: 2,
    startsAt,
    weekdays: [seriesWeekday(startsAt)],
    seriesEnd: 'COUNT',
    periodCount: 3,
    ...patch
  });
}
export function publishSeries(actor, patch = {}, options = {}) {
  return publishActivity(actor, seriesDraft(patch), options);
}

export const confirmationOf = (event) => ({ ...scheduleOf(event), rosterVersion: event.rosterVersion });
export async function confirmSeries(actor, event, options = {}) {
  const first = await activityDetail(actor, event.id);
  return activityWrite(actor, 'confirm', confirmationOf(first), options);
}

export function seriesEdit(event, patch = {}, extra = {}) {
  return {
    ...scheduleOf(event),
    draft: {
      mode: 'SERIES',
      startsAt: toBeijingPicker(event.startsAt),
      agenda: event.agenda,
      requirements: event.requirements,
      ...patch
    },
    ...extra
  };
}
