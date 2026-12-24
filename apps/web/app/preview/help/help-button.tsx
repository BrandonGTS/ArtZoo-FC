'use client';
import { practice } from './practice';

import dynamic from 'next/dynamic';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import home from '../home/home-preview.module.css';

const Handbook = dynamic(() => import('./handbook'), { ssr: false });

export default function HelpButton() {
  const path = usePathname();
  const [opened, open] = useState<string>();
  if (opened && opened !== path) open(undefined);
  return (
    <>
      <button
        className={home.help}
        type="button"
        aria-label="帮助"
        aria-haspopup="dialog"
        aria-expanded={!!opened}
        onClick={() =>
          practice ? window.parent.postMessage('astra:directory', location.origin) : open(path)
        }
      >
        ?
      </button>
      {opened && <Handbook current={path} close={() => open(undefined)} />}
    </>
  );
}
