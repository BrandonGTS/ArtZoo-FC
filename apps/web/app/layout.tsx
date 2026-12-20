import type { Metadata } from 'next';
import { Suspense, type ReactNode } from 'react';
import { AntdRegistry } from '@ant-design/nextjs-registry';
import 'antd/dist/reset.css';
import './globals.css';
import AstraShell from './preview/shell';

export const metadata: Metadata = {
  title: { default: 'ArtZoo', template: '%s · ArtZoo' },
  description: 'ArtZoo · 一起记录日常与相聚',
  referrer: 'no-referrer',
  robots: { index: false, follow: false }
};
export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="zh-CN">
      <body>
        <AntdRegistry>
          <Suspense fallback={<p role="status">正在加载…</p>}>
            <AstraShell>{children}</AstraShell>
          </Suspense>
        </AntdRegistry>
      </body>
    </html>
  );
}
