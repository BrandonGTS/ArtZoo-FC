import { useEffect, useState } from 'react';
import { apiWrite } from '../client';
import { contactNotice, type Contact, type Draft } from './preview-contact';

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

async function submit(draft: Draft, requestId: string) {
  const result = await apiWrite<{ id: string }>('contacts', draft, requestId);
  if (typeof result?.id !== 'string' || !result.id.trim()) throw new Error('Missing contact receipt');
}

type ContactDetail = { entry: Contact; process?(): void };

export function usePreviewContacts(viewer: string, admin: boolean) {
  // Submitted drafts stay out of the inbox until the admin service returns them.
  const entries: Contact[] = [];
  return {
    entries,
    submit: viewer === 'anonymous' ? submit : undefined,
    hasNotices: admin && entries.length > 0,
    notices: (now: number) => (admin ? entries.map((entry) => contactNotice(entry, now)) : []),
    detail(id: string): ContactDetail | undefined {
      if (!admin) return;
      const entry = entries.find((item) => item.id === id);
      if (entry) return { entry };
    }
  };
}
