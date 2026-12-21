'use client';

import { useRefreshFrame } from '../use-list-transition';
import dynamic from 'next/dynamic';
import { useState } from 'react';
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
  if (!current) return announcementLoading && !holding ? '正在加载公告…' : '暂无公告';
  const excerpt = current.text.length > 120 ? [...current.text].slice(0, 120).join('') + '…' : current.text;
  return (
    <>
      <button
        type="button"
        className={home.readAnnouncement}
        inert={holding}
        aria-busy={holding}
        aria-haspopup="dialog"
        aria-label={'查看完整公告，' + excerpt}
        onClick={(event) => show(event.currentTarget)}
      >
        {excerpt}
      </button>
      {trigger && <Reading item={current} close={close} />}
    </>
  );
}
