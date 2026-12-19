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
  const [open, show] = useState(false);
  if (!changed && path !== managementPath) return fallback;
  if (!current) return '暂无公告';
  return (
    <>
      <button
        type="button"
        className={home.readAnnouncement}
        aria-haspopup="dialog"
        aria-label="查看完整公告"
        onClick={() => show(true)}
      >
        {current.text}
      </button>
      {open && <Reading item={current} close={() => show(false)} />}
    </>
  );
}
