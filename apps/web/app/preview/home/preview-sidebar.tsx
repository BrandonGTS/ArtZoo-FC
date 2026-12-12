'use client';

import Link from 'next/link';
import { useLayoutEffect, type CSSProperties, type RefObject } from 'react';
import { type PreviewPage, previewPages } from '../preview-pages';
import styles from './home-preview.module.css';

export function getPreviewNavControl(nav: HTMLElement | null, page: PreviewPage) {
  return nav?.querySelector<HTMLElement>('a[data-preview-nav-page="' + page.id + '"]');
}

export default function PreviewSidebar({
  page,
  navRef,
  highlightRef,
  onNavigate
}: {
  page: PreviewPage;
  navRef: RefObject<HTMLElement | null>;
  highlightRef: RefObject<HTMLSpanElement | null>;
  onNavigate(page: PreviewPage): void;
}) {
  useLayoutEffect(() => {
    const nav = navRef.current;
    const link = getPreviewNavControl(nav, page);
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
      <div className={styles.logoPlaceholder} aria-hidden="true" />
      <nav
        ref={navRef}
        className={styles.sidebarNav}
        style={
          {
            '--active-nav-index': previewPages.indexOf(page),
            '--nav-page-count': previewPages.length
          } as CSSProperties
        }
        data-preview-nav-scroll
        aria-label="主导航"
      >
        <span className={styles.navHighlight} ref={highlightRef} aria-hidden="true" />
        <ul>
          {previewPages.map((destination) => (
            <li key={destination.id}>
              <Link
                className={styles.navItem}
                href={destination.href}
                data-preview-nav-page={destination.id}
                aria-current={page === destination ? 'page' : undefined}
                onNavigate={(event) => {
                  event.preventDefault();
                  onNavigate(destination);
                }}
              >
                <span className={styles.navIcon} aria-hidden="true" />
                {destination.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <button className={styles.help} type="button" disabled aria-label="帮助">
        ?
      </button>
    </aside>
  );
}
