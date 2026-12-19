import { AccountActions, type InboxShortcut } from './profile/preview-account';
import PreviewAnnouncement from './management/preview-announcement';
import type { ReactNode } from 'react';
import styles from './home/home-preview.module.css';

export function PreviewPageTitle({
  section,
  title,
  prefix = 'Guild'
}: {
  prefix?: string;
  section: string;
  title: string;
}) {
  return (
    <div className={styles.hero}>
      <h1 className={styles.visuallyHidden}>{title}</h1>
      <div className={styles.title} lang="en" aria-hidden="true">
        {prefix} <em>{section}</em>
      </div>
      <p className={styles.subtitle} aria-hidden="true">
        {title}
      </p>
    </div>
  );
}

export default function PreviewHeader({
  announcement,
  shortcuts,
  children
}: {
  announcement: string;
  shortcuts?: InboxShortcut[];
  children?: ReactNode;
}) {
  return (
    <header className={styles.pageHeader}>
      <div className={styles.topActions}>
        <AccountActions shortcuts={shortcuts} />
      </div>
      <dl className={styles.announcement}>
        <dt>公告</dt>
        <dd>
          <PreviewAnnouncement fallback={announcement} />
        </dd>
      </dl>
      {children}
    </header>
  );
}
