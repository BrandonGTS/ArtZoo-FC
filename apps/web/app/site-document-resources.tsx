'use client';

import { AntdRegistry } from '@ant-design/nextjs-registry';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import Providers from '../components/providers';
import { getPreviewPage } from './preview/preview-pages';

export default function SiteDocumentResources({
  children,
  fontStylesheets
}: Readonly<{ children: ReactNode; fontStylesheets: readonly string[] }>) {
  const pathname = usePathname();
  // Astra owns its feature providers and uses its own typography.
  if (
    process.env.NODE_ENV === 'development' &&
    (pathname === '/preview/share' ||
      pathname === '/preview/profile' ||
      pathname === '/preview/members' ||
      pathname === '/preview/messages' ||
      getPreviewPage(pathname))
  ) {
    return children;
  }

  return (
    <>
      {fontStylesheets.map((href) => (
        <link key={href} rel="stylesheet" href={href} precedence="default" />
      ))}
      <AntdRegistry>
        <Providers>{children}</Providers>
      </AntdRegistry>
    </>
  );
}
