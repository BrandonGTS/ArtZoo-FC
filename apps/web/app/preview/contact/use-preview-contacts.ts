import { useEffect, useState } from 'react';
import type { Viewer } from '../profile/preview-identity';
import { contactLimited, contactNotice, processContact, type Contact, type Draft } from './preview-contact';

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

export function usePreviewContacts(viewer: Viewer, admin: boolean, name: string, demo = false) {
  const [entries, update] = useState<Contact[]>(() =>
    demo
      ? [
          {
            id: 'contact-demo-new',
            qq: '123456789',
            message:
              '你好！我是红玉海的回归玩家，很喜欢你们的部队合照。想问问最近还招人吗？我一般晚上八点以后在线。',
            createdAt: Date.now() - 3600000
          },
          {
            id: 'contact-demo-done',
            initiallyRead: true,
            qq: '100002468',
            message: '上周在海雾村遇到了你们的摄影小队，想把拍好的合照交给组织者。',
            createdAt: Date.now() - 86400000,
            processed: { name: '白桃乌龙', at: Date.now() - 82800000 }
          }
        ]
      : []
  );

  function submit(draft: Draft) {
    const createdAt = Date.now();
    if (!navigator.onLine) return '留言还没发出。内容已保留，请联网后重试。';
    if (contactLimited(entries, draft.qq, createdAt)) return '提交过于频繁，请稍后再试。';
    const id = 'contact-' + crypto.getRandomValues(new Uint32Array(4)).join('-');
    update((list) => [{ ...draft, id, createdAt }, ...list]);
  }

  return {
    entries: admin ? entries : [],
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
