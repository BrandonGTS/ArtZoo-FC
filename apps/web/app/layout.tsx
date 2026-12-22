import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { connection } from 'next/server';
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
export default async function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  await connection();
  return (
    <html lang="zh-CN">
      <body>
        <AntdRegistry>
          <AstraShell>{children}</AstraShell>
        </AntdRegistry>
      </body>
    </html>
  );
}
