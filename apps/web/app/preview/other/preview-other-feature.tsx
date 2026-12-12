'use client';

import { AntdRegistry } from '@ant-design/nextjs-registry';
import { Button, ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import type { ReactNode } from 'react';
import { AuthSessionProvider, useAuthSession } from '../../../components/auth-session';
import { FeatureRouteContext } from '../../../components/feature-route-context';
import { artzooTheme } from '../../../components/providers';
import type { PreviewOtherPage } from '../preview-pages';
import PreviewOtherHeading from './preview-other-heading';
import styles from './preview-other.module.css';

function previewHref(href: string) {
  return /^\/(wishes|lotteries)(?:[/?]|$)/.test(href) ? '/preview' + href : href;
}

function PreviewAccountContent({ title, children }: { title: string; children: ReactNode }) {
  const { session, loading, error, refresh, openLogin } = useAuthSession();
  if (session?.user) return <div key={session.user.id}>{children}</div>;
  return (
    <main>
      <PreviewOtherHeading title={title} />
      <div className={styles.session}>
        {loading ? (
          <p role="status">正在读取登录状态…</p>
        ) : error ? (
          <>
            <p role="alert">{error}</p>
            <Button onClick={() => void refresh().catch(() => {})}>重试</Button>
          </>
        ) : (
          <Button type="primary" onClick={() => openLogin(null)}>
            登录后查看
          </Button>
        )}
      </div>
    </main>
  );
}

export default function PreviewOtherFeature({
  page,
  children
}: {
  page: PreviewOtherPage;
  children: ReactNode;
}) {
  return (
    <AntdRegistry>
      <ConfigProvider locale={zhCN} theme={artzooTheme} button={{ autoInsertSpace: false }}>
        <AuthSessionProvider>
          <FeatureRouteContext.Provider value={previewHref}>
            <div className={styles.feature}>
              <PreviewAccountContent title={page.title}>{children}</PreviewAccountContent>
            </div>
          </FeatureRouteContext.Provider>
        </AuthSessionProvider>
      </ConfigProvider>
    </AntdRegistry>
  );
}
