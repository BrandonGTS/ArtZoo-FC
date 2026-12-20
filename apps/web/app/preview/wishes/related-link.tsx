'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { type ReactNode, useLayoutEffect, useRef } from 'react';
import { openDetail } from '../list-navigation';
import styles from './related-link.module.css';

// The source can unmount when crossing between the board, calendar and albums.
// Keep its scroll offset in this tab and only an opaque marker in history.
const returns = new Map<string, { source: string; top: number }>();
const pane = (link: HTMLElement) =>
  link.closest<HTMLElement>('.wb-detail-scroll,[data-activity-scroll]') ??
  link.closest<HTMLElement>('[data-preview-page]');

export default function RelatedLink({
  href,
  source,
  children,
  ready = true,
  dialog = true,
  action,
  openLocally
}: {
  href: string;
  source: string;
  children: ReactNode;
  ready?: boolean;
  dialog?: boolean;
  action?: 'wb-primary' | 'wb-cancel';
  openLocally?(): boolean;
}) {
  const ref = useRef<HTMLAnchorElement>(null);
  const path = usePathname();
  useLayoutEffect(() => {
    if (!ready) return;
    const token = history.state?.astraRelated;
    const saved = returns.get(token);
    if (!saved || saved.source !== source) return;
    const frame = requestAnimationFrame(() => {
      const link = ref.current;
      if (!link || token !== history.state?.astraRelated) return;
      returns.delete(token);
      const container = pane(link);
      if (container) container.scrollTop = saved.top;
      link.focus({ preventScroll: true });
      link.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    });
    return () => cancelAnimationFrame(frame);
  }, [source, path, ready]);

  return (
    <Link
      href={href}
      ref={ref}
      prefetch={false}
      className={action ? action + ' ' + styles.action : styles.link}
      aria-haspopup={dialog ? 'dialog' : undefined}
      onNavigate={(event) => {
        event.preventDefault();
        if (openLocally?.()) return;
        const link = ref.current;
        if (link) {
          const token = crypto.randomUUID();
          if (returns.size >= 50) returns.delete(returns.keys().next().value!);
          returns.set(token, { source, top: pane(link)?.scrollTop ?? 0 });
          history.replaceState({ ...history.state, astraRelated: token }, '');
        }
        openDetail(href);
      }}
    >
      {children}
    </Link>
  );
}
