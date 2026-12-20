'use client';

import dynamic from 'next/dynamic';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import { getPreviewPage, getStandalonePage } from '../preview-pages';
import home from '../home/home-preview.module.css';

const Handbook = dynamic(() => import('./handbook'), { ssr: false });

export default function HelpButton() {
  const path = usePathname();
  const [opened, open] = useState<string>();
  if (opened && opened !== path) open(undefined);
  const page = getStandalonePage(path) ?? getPreviewPage(path);
  return (
    <>
      <button
        className={home.help}
        type="button"
        aria-label="帮助"
        aria-haspopup="dialog"
        aria-expanded={!!opened}
        onClick={() => open(path)}
      >
        ?
      </button>
      {opened && <Handbook current={page?.id} close={() => open(undefined)} />}
    </>
  );
}
