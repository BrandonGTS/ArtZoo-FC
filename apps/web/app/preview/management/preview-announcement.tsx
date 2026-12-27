'use client';

import { useRefreshFrame } from '../use-list-transition';
import dynamic from 'next/dynamic';
import { Suspense, useState } from 'react';
import { usePreviewAccount } from '../profile/preview-account';
import home from '../home/home-preview.module.css';

const Reading = dynamic(() => import('./announcement-dialog'));

export default function PreviewAnnouncement() {
  const {
    management: { current: published, announcementError, announcementLoading, reloadAnnouncement }
  } = usePreviewAccount();
  const { display: current, holding } = useRefreshFrame(
    published,
    published === undefined && announcementLoading && !announcementError
  );
  const [trigger, show] = useState<HTMLButtonElement>();
  function close() {
    show(undefined);
    requestAnimationFrame(() => trigger?.focus({ preventScroll: true }));
  }
  if (announcementError)
    return (
      <button type="button" className={home.readAnnouncement} onClick={reloadAnnouncement}>
        公告暂时无法加载，重试
      </button>
    );
  if (!current)
    return announcementLoading && !holding ? (
      '正在加载公告…'
    ) : (
      <span className={home.noAnnouncement}>暂无公告</span>
    );
  const line = Array.from(current.text.trim().replace(/\s+/gu, ' '));
  const excerpt = line.slice(0, 120).join('') + (line.length > 120 ? '…' : '');
  return (
    <>
      <button
        type="button"
        className={home.readAnnouncement}
        inert={holding}
        aria-busy={holding}
        aria-haspopup="dialog"
        aria-label={'公会公告' + excerpt + '查看全文'}
        onClick={(event) => show(event.currentTarget)}
      >
        <span className={home.mobileNoticeLabel} aria-hidden="true">
          <svg
            viewBox="0 0 24 24"
            width="19"
            height="19"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M4 9h5l10-4v14L9 15H4a2 2 0 0 1-2-2v-2a2 2 0 0 1 2-2ZM6 15l1.6 5h3L9 15M9 9v6M22 10v4" />
          </svg>
          <span>
            <span>公会</span>公告
          </span>
        </span>
        <span className={home.noticeExcerpt}>{excerpt}</span>
        <span className={home.noticeLink}>
          <span>查看全文</span>
          <svg
            viewBox="0 0 16 16"
            width="14"
            height="14"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="m6 3 5 5-5 5" />
          </svg>
        </span>
      </button>
      {trigger && (
        <Suspense fallback={null}>
          <Reading item={current} close={close} />
        </Suspense>
      )}
    </>
  );
}
