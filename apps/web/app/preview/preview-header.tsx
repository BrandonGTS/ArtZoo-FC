import type { ReactNode } from 'react';
import styles from './home/home-preview.module.css';

export function PreviewPageTitle({ section, title }: { section: string; title: string }) {
  return (
    <div className={styles.hero}>
      <h1 className={styles.visuallyHidden}>{title}</h1>
      <div className={styles.title} lang="en" aria-hidden="true">
        Guild <em>{section}</em>
      </div>
      <p className={styles.subtitle} aria-hidden="true">
        {title}
      </p>
    </div>
  );
}

export default function PreviewHeader({
  announcement,
  children
}: {
  announcement: string;
  children?: ReactNode;
}) {
  return (
    <header className={styles.pageHeader}>
      <div className={styles.topActions}>
        <button type="button" disabled>
          联系我们
        </button>
        <button className={styles.login} type="button" disabled>
          登录
        </button>
      </div>
      <dl className={styles.announcement}>
        <dt>公告</dt>
        <dd>{announcement}</dd>
      </dl>
      {children}
    </header>
  );
}
