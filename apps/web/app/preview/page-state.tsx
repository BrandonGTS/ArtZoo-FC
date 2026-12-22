'use client';

import { ConfigProvider } from 'antd';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Component, type ComponentProps, type ReactNode } from 'react';
import { useHydrated } from '../../components/account/use-hydrated';
import { artzooTheme } from '../../components/astra-theme';
import { ErrorNotice } from '../../components/account/account-ui';

import { previewRestriction } from './profile/preview-access';
import { getPreviewPage, getStandalonePage } from './preview-pages';
import { usePreviewAccount } from './profile/preview-account';
import { usePreviewIdentity } from './profile/preview-identity';
import PreviewHeader from './preview-header';
import { useOffline } from './use-offline';
import InkTitle from './ink-title';
import home from './home/home-preview.module.css';
import s from './page-state.module.css';

function Action(props: ComponentProps<'button'>) {
  const ready = useHydrated();
  return <button {...props} type="button" disabled={!ready || props.disabled} />;
}

function StateFrame({ children }: { children: ReactNode }) {
  const { management } = usePreviewAccount();
  return (
    <div className={home.content}>
      <PreviewHeader announcement={management.current?.text ?? '暂无公告'} />
      <div className={s.stage}>{children}</div>
    </div>
  );
}

function StateCard(props: {
  heading: [string, string];
  title: string;
  message: string;
  action?: ReactNode;
  failure?: boolean;
}) {
  const { title, message, action, failure, heading } = props;
  const { interruption, refresh } = usePreviewIdentity();
  const path = usePathname();
  return (
    <StateFrame>
      <section className={s.paper}>
        <div className={s.mark} aria-hidden="true" />
        <div className={s.heading}>
          <InkTitle title={heading[0]} accent={heading[1]} />
        </div>
        <h1>{title}</h1>
        {failure ? (
          <ConfigProvider theme={artzooTheme}>
            <ErrorNotice message={message} />
          </ConfigProvider>
        ) : (
          <p role="status">{message}</p>
        )}
        <div className={s.actions}>
          {action}
          <Link href="/" onClick={interruption && path === '/' ? () => void refresh() : undefined}>
            返回首页
          </Link>
        </div>
      </section>
    </StateFrame>
  );
}

// A broken home card must not unmount the other two carousels.
export class FeatureBoundary extends Component<{ label: string; children: ReactNode }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className={s.featureError}>
        <strong role="alert">{this.props.label}暂时无法显示</strong>
        <div className={s.actions}>
          <Action onClick={() => this.setState({ failed: false })}>重试</Action>
        </div>
      </div>
    );
  }
}

type EmptyProps = { children: ReactNode; clear?: () => void; inert?: boolean };
export function EmptyList({ children, clear, inert }: EmptyProps) {
  return (
    <div className={s.loading} inert={inert} aria-busy={inert}>
      <div className={s.mark} aria-hidden="true" />
      <span role="status">{children}</span>
      {clear && (
        <div className={s.actions}>
          <Action onClick={clear}>清除筛选</Action>
        </div>
      )}
    </div>
  );
}

function usePageLabel() {
  const path = usePathname();
  return getStandalonePage(path)?.label ?? getPreviewPage(path)?.label ?? '页面';
}

export function LoadingState() {
  const label = usePageLabel();
  return (
    <StateFrame>
      <div className={s.loading} role="status">
        <div className={s.mark} aria-hidden="true" />
        正在加载{label}…
        <div className={s.wait} aria-hidden="true" />
      </div>
    </StateFrame>
  );
}

export function ErrorState({ reset }: { reset(): void }) {
  const offline = useOffline();
  const label = usePageLabel();
  return (
    <StateCard
      heading={['Try', 'Again']}
      title={label + '暂时无法显示'}
      message={offline ? '网络已断开，请联网后重试。' : '加载失败，请重试或稍后再来。'}
      failure
      action={
        <Action onClick={reset} disabled={offline}>
          重试
        </Action>
      }
    />
  );
}

export function MissingState({ target = '页面', back }: { target?: string; back?: () => void }) {
  return (
    <StateCard
      heading={['Page', 'Unavailable']}
      title={target + '暂时无法查看'}
      message="内容可能已移除，或当前账号没有查看权限。"
      action={back && <Action onClick={back}>返回列表</Action>}
    />
  );
}

export function PreviewPageBody({ children }: { children: ReactNode }) {
  const path = usePathname();

  const { access } = usePreviewAccount();
  const { openLogin, openContact, interruption, ready, unavailable, refresh } = usePreviewIdentity();
  const section = getStandalonePage(path);
  const gate = previewRestriction(path, access, interruption);
  if (gate && !ready) return <LoadingState />;
  if (gate && unavailable)
    return (
      <StateCard
        heading={['Please', 'Retry']}
        title="暂时无法确认登录状态"
        message="账号服务暂时不可用，请稍后重试。"
        action={<Action onClick={() => void refresh()}>重试</Action>}
      />
    );
  if (gate === 'disabled') {
    return (
      <StateCard
        heading={['Account', 'Disabled']}
        title="账号已停用"
        message="如需了解原因，请联系管理员。"
        action={<Action onClick={openContact}>联系管理员</Action>}
      />
    );
  }
  if (gate === 'login' || gate === 'expired') {
    return (
      <StateCard
        heading={interruption ? ['Session', 'Expired'] : ['Welcome', 'Back']}
        title={interruption ? '登录已过期' : '请先登录'}
        message={section ? '登录后即可继续访问「' + section.label + '」。' : '登录后即可继续。'}
        action={<Action onClick={openLogin}>{interruption ? '重新登录' : '登录后继续'}</Action>}
      />
    );
  }
  if (gate === 'activity')
    return (
      <StateCard
        heading={['Member', 'Access']}
        title="仅正式成员可发起活动"
        message="你仍可以查看活动日历，报名参加开放的活动。"
        action={<Link href="/activities">返回活动页</Link>}
      />
    );
  if (gate === 'wish')
    return (
      <StateCard
        heading={['Member', 'Access']}
        title="仅正式成员可发布心愿"
        message="你仍可以浏览心愿板，参与感兴趣的心愿。"
        action={<Link href="/wishes">查看心愿板</Link>}
      />
    );
  if (gate === 'management')
    return <StateCard heading={['Admin', 'Access']} title="管理中心" message="当前账号没有管理权限。" />;

  if (gate === 'lottery')
    return (
      <StateCard
        heading={['Member', 'Access']}
        title="无法发起抽奖"
        message="仅正式成员可发起抽奖。"
        action={<Link href="/lotteries">查看抽奖</Link>}
      />
    );
  return children;
}
