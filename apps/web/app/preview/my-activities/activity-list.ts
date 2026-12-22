import type { PreviewActivity } from '../activities/activities-preview-data';
import type { PersonalActivity } from '../activities/preview-activity-registrations';
import { previewActivityStatus } from '../activities/registration-rules';

export const categories = ['全部', '我报名的', '我发起的'].map((key) => ({ key, label: key }));

export type MinePage = {
  items: PreviewActivity[];
  page: number;
  total: number;
  totalPages: number;
  now: number;
};

export function personalActivityPath(history: boolean, category: string, page: number) {
  const period = history ? 'history' : 'current';
  return 'activities/mine?' + new URLSearchParams({ period, category, page: String(page) });
}

// A withdrawal can remove the last result and move the list to an earlier page.
// Retain its original page behind the dialog only until it closes. The dialog
// itself always reads the latest detail separately.
export function personalActivityPage(data: MinePage, open?: { id: string; original?: MinePage }) {
  const visible = open?.original && !data.items.some(({ id }) => id === open.id) ? open.original : data;
  const { page, total, totalPages, now } = visible;
  const rows = visible.items.map<PersonalActivity>((activity) => {
    const { registration, registeredCount } = activity;
    return {
      activity,
      registration,
      registeredCount,
      wasRegistered: activity.wasRegistered ?? Boolean(registration),
      withdrawn: activity.withdrawn ?? false,
      status: previewActivityStatus(activity, registeredCount, now)
    };
  });
  return { page, total, totalPages, rows };
}

// Prefer the original trigger. If the activity left this list, use its neighbour.
export function personalActivityFocus<T extends { dataset: { personalActivity?: string } }>(
  rows: T[],
  id: string,
  index: number
) {
  return rows.find((row) => row.dataset.personalActivity === id) ?? rows[Math.min(index, rows.length - 1)];
}
