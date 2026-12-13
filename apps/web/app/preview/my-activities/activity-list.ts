import type { PersonalActivity } from '../activities/preview-activity-registrations';

export const categories = ['全部', '我报名的', '我发起的'].map((key) => ({ key, label: key }));
const size = 10;

// The profile hook returns one row per activity, in chronological order.
export function personalActivityPage(
  items: readonly PersonalActivity[],
  category: string,
  history: boolean,
  requested: number,
  openId?: string
) {
  const matching = items.filter(({ activity, registration, wasRegistered, status }) => {
    // An open detail is mounted inside its row. Keep it through a withdrawal or cancellation.
    if (activity.id === openId) return true;
    const past = status === 'CANCELLED' || status === 'SERIES_CANCELED' || status === 'TIME_ENDED';
    if (history !== past) return false;
    const joined = history ? wasRegistered : Boolean(registration);
    if (category === '我报名的') return joined;
    if (category === '我发起的') return Boolean(activity.owned);
    return Boolean(activity.owned || joined);
  });
  if (history) matching.reverse();
  const total = matching.length;
  const totalPages = Math.max(1, Math.ceil(total / size));
  const page = Math.min(totalPages, Math.max(1, requested));
  return { total, totalPages, page, rows: matching.slice((page - 1) * size, page * size) };
}
