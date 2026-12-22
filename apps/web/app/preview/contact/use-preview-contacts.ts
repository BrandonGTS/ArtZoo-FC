import { useEffect, useState } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { canAdminister, isMemberId } from '@artzoo/domain';
import { sessionInvalid, useAstra } from '../client';
import { managementPath } from '../preview-pages';
import { usePreviewIdentity } from '../profile/preview-identity';
import { queuePath } from '../management/queue';
import { readContactQueue, readContactDetail, submitContact } from './contact-client';

// Keep the day headings and relative times on the same clock, without refreshing other preview pages.
export function useInboxClock(live: boolean) {
  const [now, tick] = useState(Date.now);
  useEffect(() => {
    if (!live) return;
    let timer: number;
    const refresh = () => {
      const time = Date.now();
      tick(time);
      timer = window.setTimeout(refresh, 60_000 - (time % 60_000));
    };
    const frame = requestAnimationFrame(refresh);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [live]);
  return now;
}

function useContactQuery<T>(
  viewer: string,
  path: string | null,
  read: (path: string, signal: AbortSignal) => Promise<T>
) {
  const { refresh: verify } = usePreviewIdentity();
  const [blocked, deny] = useState(false);
  // Do not show a cached letter when returning to this tab or rechecking permissions.
  const request = blocked ? null : path;
  const [visit, setVisit] = useState({ request, revision: 0 });
  if (visit.request !== request) setVisit({ request, revision: visit.revision + 1 });
  const query = useAstra(request, viewer + ':' + visit.revision, 30000, read);
  const { refresh } = query;
  useEffect(() => {
    if (!path || blocked) return;
    function check() {
      if (!document.hidden) refresh();
    }
    const hide = () => deny(true);
    window.addEventListener(sessionInvalid, hide);
    window.addEventListener('online', check);
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      window.removeEventListener(sessionInvalid, hide);
      window.removeEventListener('online', check);
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [path, blocked, refresh]);
  async function retry() {
    if (blocked) {
      const user = await verify();
      if (user?.id !== viewer || user.membership !== '正式成员' || !canAdminister(user.role)) return;
      deny(false);
    }
    refresh();
  }
  return { ...query, blocked, retry, error: blocked ? '暂时无法确认管理权限，请重新确认。' : query.error };
}

export function usePreviewContacts(viewer: string, admin: boolean) {
  const path = usePathname();
  const tab = useSearchParams().get('tab');
  const enabled = admin && path === managementPath && tab === 'letters';
  const [current, set] = useState({ history: false, requested: 1 });
  if (!enabled && (current.history || current.requested !== 1)) set({ history: false, requested: 1 });
  const position = { ...current, move: (history: boolean, requested: number) => set({ history, requested }) };
  const route = queuePath('management/contacts?expectedViewer=' + viewer, current.history, current.requested);
  const list = useContactQuery(viewer, enabled ? route : null, readContactQueue);
  return { ...list, position, submit: viewer === 'anonymous' ? submitContact : undefined };
}

// Mounted by the open detail dialog only, including when launched from a bell on another page.
export function useContactDetail(viewer: string, admin: boolean, id: string) {
  const path = admin && isMemberId(id) ? 'management/contacts/detail?id=' + id : null;
  return useContactQuery(viewer, path, readContactDetail);
}
