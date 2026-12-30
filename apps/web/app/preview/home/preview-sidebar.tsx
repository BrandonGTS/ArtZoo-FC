'use client';

import { preparePage } from '../page-loaders';
import Link from 'next/link';
import { useLayoutEffect, type CSSProperties, type RefObject } from 'react';
import { type PreviewPage, previewPages } from '../preview-pages';
import styles from './home-preview.module.css';

export const previewIcons = {
  home: 'M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5.5v-7h-5v7H4a1 1 0 0 1-1-1Z',
  daily: 'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14M6 9l2 .4M6 13l2 .4',
  activities:
    'M6 5h12q3 0 3 3v10q0 3-3 3H6q-3 0-3-3V8q0-3 3-3ZM7 3v4m10-4v4M3 10h18M7 14h.3m4.7 0h.3m4.7 0h.3M7 17h.3m4.7 0h.3',
  album:
    'M6 3h12q3 0 3 3v12q0 3-3 3H6q-3 0-3-3V6q0-3 3-3ZM3 17l5-5 4 4 4-5 5 5M10 8a1.5 1.5 0 1 1-3 0 1.5 1.5 0 1 1 3 0',
  wishes: 'M12 2.5l3 6 6.5.9-4.8 4.7 1.1 6.6L12 17.6l-5.8 3.1 1.1-6.6-4.8-4.7L9 8.5Z',
  lotteries: 'M2 5h20v4a3 3 0 0 0 0 6v4H2v-4a3 3 0 0 0 0-6ZM15 5v2m0 4v2m0 4v2'
};

export function getPreviewNavControl(nav: HTMLElement | null, page: PreviewPage) {
  return nav?.querySelector<HTMLElement>('a[data-preview-nav-page="' + page.id + '"]');
}

export default function PreviewSidebar({
  page,
  navRef,
  highlightRef,
  onNavigate
}: {
  page?: PreviewPage;
  navRef: RefObject<HTMLElement | null>;
  highlightRef: RefObject<HTMLSpanElement | null>;
  onNavigate(page: PreviewPage): void;
}) {
  useLayoutEffect(() => {
    const nav = navRef.current;
    const link = page && getPreviewNavControl(nav, page);
    if (!nav || !link) return;

    const revealCurrentLink = () => {
      const bounds = nav.getBoundingClientRect();
      const item = link.getBoundingClientRect();
      nav.scrollTop += Math.min(0, item.top - bounds.top) + Math.max(0, item.bottom - bounds.bottom);
    };

    revealCurrentLink();
    const observer = new ResizeObserver(revealCurrentLink);
    observer.observe(nav);
    return () => observer.disconnect();
  }, [navRef, page]);

  return (
    <aside className={styles.sidebar}>
      <div className={styles.logo} aria-hidden="true" />
      <nav
        ref={navRef}
        className={styles.sidebarNav}
        style={
          {
            '--active-nav-index': page ? previewPages.indexOf(page) : 0,
            '--nav-page-count': previewPages.length
          } as CSSProperties
        }
        data-preview-nav-scroll
        aria-label="主导航"
      >
        {page && <span className={styles.navHighlight} ref={highlightRef} aria-hidden="true" />}
        <ul>
          {previewPages.map((destination) => (
            <li key={destination.id}>
              <Link
                className={styles.navItem}
                href={destination.href}
                onPointerEnter={() => preparePage(destination.id)}
                onPointerDown={() => preparePage(destination.id)}
                onFocus={() => preparePage(destination.id)}
                data-preview-nav-page={destination.id}
                aria-current={page === destination ? 'page' : undefined}
                onNavigate={(event) => {
                  event.preventDefault();
                  onNavigate(destination);
                }}
              >
                <svg className={styles.navIcon} aria-hidden="true" viewBox="0 0 24 24">
                  <path d={previewIcons[destination.id]} />
                </svg>
                {destination.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </aside>
  );
}
