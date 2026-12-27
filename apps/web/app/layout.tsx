import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { connection } from 'next/server';
import { AntdRegistry } from '@ant-design/nextjs-registry';
import 'antd/dist/reset.css';
import './globals.css';
import { AppearanceProvider } from '../components/appearance';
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
    <html lang="zh-CN" suppressHydrationWarning>
      <head>
        <meta name="color-scheme" content="light dark" />
        <script>{`(function(){
var mode;
try { mode=localStorage.getItem('astra.appearance') } catch {}
document.documentElement.dataset.theme = mode==='light'||mode==='dark' ? mode : matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'
})()`}</script>
      </head>
      <body>
        <AntdRegistry>
          <AppearanceProvider>
            <AstraShell>{children}</AstraShell>
          </AppearanceProvider>
        </AntdRegistry>
      </body>
    </html>
  );
}
