'use client';

import dynamic from 'next/dynamic';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import { managementPath } from '../preview-pages';
import { usePreviewAccount } from '../profile/preview-account';
import home from '../home/home-preview.module.css';

const Reading = dynamic(() => import('./announcement-dialog'));

export default function PreviewAnnouncement({ fallback }: { fallback: string }) {
  const {
    management: { current, changed }
  } = usePreviewAccount();
  const path = usePathname();
  const [trigger, show] = useState<HTMLButtonElement>();
  function close() {
    show(undefined);
    requestAnimationFrame(() => trigger?.focus({ preventScroll: true }));
  }
  if (!changed && path !== managementPath) return fallback;
  if (!current) return '暂无公告';
  const excerpt = current.text.length > 120 ? [...current.text].slice(0, 120).join('') + '…' : current.text;
  return (
    <>
      <button
        type="button"
        className={home.readAnnouncement}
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
