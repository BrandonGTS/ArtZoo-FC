'use client';

import { ConfigProvider } from 'antd';
import dynamic from 'next/dynamic';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useHydrated } from '../../../components/account/use-hydrated';
import PaperModal from '../../../components/ui/paper-modal';
import { lotteryTheme } from '../lotteries/preview-tickets';
import InkTitle from '../ink-title';
import { usePreviewIdentity, type AccountEntry } from '../profile/preview-identity';
import home from '../home/home-preview.module.css';
import AccountForm, { type FormMode, useCodeRequests } from './account-form';
import { apiWrite, errorDetail } from '../client';
import type { InviteResult } from '../management/desk';
import s from './account-dialog.module.css';

const GuestContact = dynamic(() => import('../contact/guest-contact'), { ssr: false });
const welcome = '/artzoo/preview/profile/welcome.webp';
const headings = {
  login: ['Welcome', 'Back', '欢迎回来！'],
  checking: ['Please', 'Wait', '正在确认账号状态'],
  unavailable: ['Try', 'Again', '暂时无法确认账号状态'],
  inviteCheck: ['Please', 'Wait', '正在检查邀请链接'],
  inviteError: ['Try', 'Again', '暂时无法检查邀请链接'],
  switchAccount: ['Join', 'ArtZoo', '当前账号已登录'],
  reset: ['Reset', 'Password', '找回密码'],
  register: ['Join', 'ArtZoo', '邀请注册'],
  expired: ['Invitation', 'Expired', '邀请链接已失效'],
  registered: ['Welcome', 'Aboard', '注册完成'],
  changed: ['All', 'Set', '密码已重置']
} as const;
type Screen = keyof typeof headings;

export default function PreviewAccountDialog() {
  const hydrated = useHydrated();
  const { dialog, logged, invitationToken, ready, unavailable, refresh, logout } = usePreviewIdentity();
  if (!hydrated) return null;
  if (dialog && dialog !== 'contact') {
    if (!ready) return <AccountDialog key="checking" entry="checking" />;
    if (unavailable) return <AccountDialog key="unavailable" entry="unavailable" action={refresh} />;
    if (dialog === 'issued' && invitationToken) {
      if (!/^[A-Za-z0-9_-]{43}$/.test(invitationToken))
        return <AccountDialog key="invalid" entry="expired" />;
      if (logged) return <AccountDialog key="switch" entry="switchAccount" action={logout} />;
      return <IssuedInvitation key={invitationToken} token={invitationToken} />;
    }
    if (!logged && dialog !== 'issued') return <AccountDialog key={dialog} entry={dialog} />;
  }
  return (
    !logged && (
      <>
        <link rel="prefetch" as="image" href={welcome} />
        <GuestContact />
      </>
    )
  );
}

function IssuedInvitation({ token }: { token: string }) {
  const [result, setResult] = useState<InviteResult>();
  const [failure, fail] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    void apiWrite<InviteResult>('auth/invitation', { token }).then(
      (value) => {
        if (!active) return;
        if (
          !value ||
          !['可使用', '已使用', '已过期', '已撤回', '无效'].includes(value.status) ||
          (value.status === '可使用' && !['正式成员', '其他亲友'].includes(value.membership))
        ) {
          fail('暂时无法确认邀请信息，请稍后重试。');
          return;
        }
        setResult(value);
      },
      (reason: unknown) => {
        if (!active) return;
        const detail = errorDetail(reason);
        if (detail.code === 'INVITATION_INVALID') setResult({ status: '无效' });
        else fail(detail.message);
      }
    );
    return () => {
      active = false;
    };
  }, [token, attempt]);
  if (failure)
    return (
      <AccountDialog
        key="failed"
        entry="inviteError"
        reason={failure}
        action={() => {
          fail('');
          setAttempt((current) => current + 1);
        }}
      />
    );
  if (!result) return <AccountDialog key="loading" entry="inviteCheck" />;
  const entry =
    result.status === '可使用' ? (result.membership === '正式成员' ? 'member' : 'friend') : 'expired';
  return <AccountDialog entry={entry} token={token} reason={result.status} />;
}

type Entry = AccountEntry | 'checking' | 'unavailable' | 'switchAccount' | 'inviteCheck' | 'inviteError';
function AccountDialog({
  entry,
  token,
  reason,
  action
}: {
  entry: Entry;
  token?: string;
  reason?: string;
  action?(): Promise<unknown> | void;
}) {
  const { closeAccount, origin } = usePreviewIdentity();
  const requests = useCodeRequests();
  // A native activity dialog makes body portals inert. Keep the same login sheet above it.
  const [native] = useState(() => !!document.querySelector('dialog:modal'));
  const host = useRef<HTMLDialogElement>(null);
  const invitation = entry === 'member' || entry === 'friend';
  const membership = entry === 'friend' ? '其他亲友' : '正式成员';
  const [screen, setScreen] = useState<Screen>(invitation ? 'register' : entry);
  const [invalid, setInvalid] = useState(reason);
  const [pending, setPending] = useState(false);
  const [phone, setPhone] = useState('');
  const [closed, setClosed] = useState(false);
  const [error, fail] = useState('');
  const panel = useRef<HTMLDivElement>(null);
  const [title, accent, label] = headings[screen];

  useLayoutEffect(() => {
    const el = panel.current;
    if (!el) return;
    el.scrollTop = 0;
    el.querySelector('h2')?.focus({ preventScroll: true });
  }, [screen]);

  useLayoutEffect(() => {
    const el = host.current;
    el?.showModal();
    return () => el?.close();
  }, []);

  function complete(mode: Exclude<FormMode, 'login'>) {
    setScreen(mode === 'register' ? 'registered' : 'changed');
  }
  async function runAction() {
    if (pending || !action) return;
    setPending(true);
    fail('');
    try {
      await action();
    } catch (reason) {
      fail(errorDetail(reason).message);
    } finally {
      setPending(false);
    }
  }
  function cancel() {
    if (!pending) setClosed(true);
  }

  const sheet = (
    <ConfigProvider theme={lotteryTheme}>
      <link rel="preload" as="image" href={welcome} />
      <PaperModal
        open={!closed}
        getContainer={native ? false : undefined}
        zIndex={origin ? 1200 : undefined}
        width={invitation ? 966 : 916}
        className={[home.previewDialog, s.dialog, invitation ? s.invitation : ''].join(' ')}
        classNames={{
          container: s.sheet,
          header: home.visuallyHidden,
          body: s.body,
          close: s.close,
          mask: home.previewDialog + ' ' + s.mask
        }}
        title={label}
        closable={{ 'aria-label': '关闭', disabled: pending }}
        transitionName=""
        maskTransitionName=""
        footer={null}
        onCancel={cancel}
        afterClose={() => {
          if (closed) closeAccount();
        }}
      >
        <div className={s.art} aria-hidden="true" style={{ backgroundImage: 'url(' + welcome + ')' }} />
        <div className={s.panel} ref={panel} data-pause-page-wheel="">
          <div className={s.page} data-mode={screen}>
            <InkTitle title={title} accent={accent} />
            <h2 tabIndex={-1}>
              {label}
              {screen === 'register' && <span className={s.badge}>{membership}</span>}
            </h2>
            {screen === 'login' && origin && <p className={s.returnTo}>登录后回到{origin}。</p>}
            {screen === 'login' || screen === 'reset' || screen === 'register' ? (
              <AccountForm
                key={screen}
                mode={screen}
                requests={requests}
                setPending={setPending}
                phone={phone}
                setPhone={setPhone}
                membership={membership}
                invitation={
                  screen === 'register' && token
                    ? {
                        token,
                        expire(status) {
                          setInvalid(status);
                          setScreen('expired');
                        }
                      }
                    : undefined
                }
                switchTo={setScreen}
                complete={complete}
              />
            ) : screen === 'checking' || screen === 'inviteCheck' ? (
              <p role="status" className={s.note}>
                请稍候…
              </p>
            ) : action ? (
              <>
                <p role="status" className={s.note}>
                  {screen === 'switchAccount'
                    ? '注册新账号前，请先退出当前账号。'
                    : reason || '账号服务暂时不可用，请稍后重试。'}
                </p>
                {error && (
                  <p role="alert" className={s.error}>
                    {error}
                  </p>
                )}
                <button
                  type="button"
                  className={s.primary}
                  onClick={() => void runAction()}
                  disabled={pending}
                >
                  {pending ? '处理中…' : screen === 'switchAccount' ? '退出登录并继续注册' : '重试'}
                </button>
              </>
            ) : (
              <>
                <p role="status" className={s.note}>
                  {screen === 'expired'
                    ? invalid === '已使用'
                      ? '这条邀请链接已使用，请向部队管理员获取新的链接。'
                      : invalid === '已撤回'
                        ? '这条邀请链接已撤回，请向部队管理员获取新的链接。'
                        : invalid === '已过期'
                          ? '这条邀请链接已过期，请向部队管理员获取新的链接。'
                          : token
                            ? '无法使用这条邀请链接，请向管理员确认或稍后重试。'
                            : '请向部队管理员获取新的邀请链接。'
                    : screen === 'registered'
                      ? '欢迎加入 ArtZoo！请使用刚刚注册的手机号登录。'
                      : '请使用新密码重新登录。'}
                </p>
                <button
                  className={s.primary}
                  type="button"
                  onClick={() => (screen === 'expired' ? cancel() : setScreen('login'))}
                >
                  {screen === 'expired' ? '返回首页' : screen === 'registered' ? '前往登录' : '返回登录'}
                </button>
              </>
            )}
          </div>
        </div>
      </PaperModal>
    </ConfigProvider>
  );
  return native ? (
    <dialog
      ref={host}
      className={s.host}
      aria-label={label}
      onCancel={(event) => {
        event.preventDefault();
        cancel();
      }}
    >
      {sheet}
    </dialog>
  ) : (
    sheet
  );
}
