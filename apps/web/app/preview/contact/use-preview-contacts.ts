import { useEffect, useState } from 'react';
import type { Viewer } from '../profile/preview-identity';
import {
  canManageContacts,
  contactLimited,
  contactNotice,
  processContact,
  type Contact,
  type Draft,
  type PreviewLogin
} from './preview-contact';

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

export function usePreviewContacts(viewer: Viewer, login: PreviewLogin | undefined, name: string) {
  const [entries, update] = useState<Contact[]>([]);
  const admin = canManageContacts(viewer, login);

  function submit(draft: Draft) {
    const createdAt = Date.now();
    if (!navigator.onLine) return '留言还没发出。内容已保留，请联网后重试。';
    if (contactLimited(entries, draft.qq, createdAt)) return '提交过于频繁，请稍后再试。';
    const id = 'contact-' + crypto.getRandomValues(new Uint32Array(4)).join('-');
    update((list) => [{ ...draft, id, createdAt }, ...list]);
  }

  return {
    submit: viewer === 'anonymous' ? submit : undefined,
    hasNotices: admin && entries.length > 0,
    notices: (now: number) => (admin ? entries.map((entry) => contactNotice(entry, now)) : []),
    detail(id: string) {
      if (!admin) return;
      const entry = entries.find((item) => item.id === id);
      if (!entry) return;
      return {
        entry,
        process() {
          const at = Date.now();
          update((list) => processContact(list, id, name, at));
        }
      };
    }
  };
}
