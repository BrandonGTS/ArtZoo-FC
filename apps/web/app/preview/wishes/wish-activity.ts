import { isMemberId } from '@artzoo/domain';
import { openDetail } from '../list-navigation';
import type { PreviewAccess } from '../profile/preview-access';
import type { WishCard } from './wish-session';

type Related = { id: string; title: string };
export function validRelated(value?: Related): value is Related {
  return (
    !!value &&
    typeof value.id === 'string' &&
    isMemberId(value.id) &&
    typeof value.title === 'string' &&
    !!value.title.trim()
  );
}

export function activitySource(wish: WishCard, access: Pick<PreviewAccess, 'canHost' | 'accountId'>) {
  if (!access.canHost || !wish.mine || wish.authorId !== access.accountId || wish.activity) return;
  return { id: wish.id, title: wish.title, version: wish.version };
}

// Replace the completed form, preserving its parent detail. A directly opened
// form has no parent, so create one for Back without leaving a stale form.
export function showWishActivity(
  wishId: string,
  activityId: string,
  fromForm: boolean,
  browser: Pick<Window, 'history' | 'location'> = window
) {
  if (!isMemberId(wishId) || !isMemberId(activityId)) return;
  const to = '/activities/' + activityId;
  if (fromForm) {
    const { history } = browser;
    const { astraList, astraDetail } = history.state ?? {};
    if (astraDetail) {
      history.replaceState({ astraList, astraDetail }, '', to);
      return;
    }
    history.replaceState({ astraList }, '', '/wishes/' + wishId);
  }
  openDetail(to, browser);
}
