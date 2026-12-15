'use client';

import dynamic from 'next/dynamic';
import { usePathname, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { useHydrated } from '../../../components/account/use-hydrated';
import { getPreviewPage, getStandalonePage } from '../preview-pages';
import home from '../home/home-preview.module.css';

const Handbook = dynamic(() => import('./handbook'), { ssr: false });

export default function HelpButton() {
  const ready = useHydrated();
  const path = usePathname();
  const url = path + '?' + useSearchParams();
  const [opened, open] = useState<string>();
  if (opened && opened !== url) open(undefined);
  const page = getStandalonePage(path) ?? getPreviewPage(path);
  return (
    <>
      <button
        className={home.help}
        type="button"
        aria-label="帮助"
        aria-haspopup="dialog"
        data-help-ready={ready || undefined}
        onClick={() => open(url)}
      >
        ?
      </button>
      {opened && <Handbook current={page?.id} close={() => open(undefined)} />}
    </>
  );
}
