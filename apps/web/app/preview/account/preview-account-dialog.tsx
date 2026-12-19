'use client';

import { ConfigProvider } from 'antd';
import dynamic from 'next/dynamic';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useHydrated } from '../../../components/account/use-hydrated';
import PaperModal from '../../../components/ui/paper-modal';
import { lotteryTheme } from '../lotteries/preview-tickets';
import { usePreviewIdentity, type AccountEntry } from '../profile/preview-identity';
import home from '../home/home-preview.module.css';
import AccountForm, { type FormMode } from './account-form';
import { requestInvitation } from '../management/preview-invitations';
import type { InviteResult } from '../management/desk';
import s from './account-dialog.module.css';

const GuestContact = dynamic(() => import('../contact/guest-contact'), { ssr: false });
const welcome = '/artzoo/preview/profile/welcome.webp';
const headings = {
  login: ['Welcome', 'Back', '欢迎回来！'],
  reset: ['Reset', 'Password', '找回密码'],
  register: ['Join', 'ArtZoo', '邀请注册'],
  expired: ['Invitation', 'Expired', '邀请链接已失效'],
  registered: ['Welcome', 'Aboard', '注册完成'],
  changed: ['All', 'Set', '密码已重置']
} as const;
type Screen = keyof typeof headings;

export default function PreviewAccountDialog() {
  const hydrated = useHydrated();
  const { dialog, logged, invitationToken } = usePreviewIdentity();
  return (
    <>
      {!logged && (
        <link rel={dialog && dialog !== 'contact' ? 'preload' : 'prefetch'} as="image" href={welcome} />
      )}
      {!logged && hydrated && <GuestContact />}
      {dialog &&
        dialog !== 'contact' &&
        hydrated &&
        (dialog === 'issued' && invitationToken ? (
          <IssuedInvitation key={invitationToken} token={invitationToken} />
        ) : (
          dialog !== 'issued' && <AccountDialog key={dialog} entry={dialog} />
        ))}
    </>
  );
}

function IssuedInvitation({ token }: { token: string }) {
  const [result, setResult] = useState<InviteResult>();
  useEffect(() => {
    let active = true;
    void requestInvitation(token).then((value) => {
      if (active) setResult(value);
    });
    return () => {
      active = false;
    };
  }, [token]);
  if (!result) return null;
  const entry =
    result.status === '可使用' ? (result.membership === '正式成员' ? 'member' : 'friend') : 'expired';
  return <AccountDialog entry={entry} token={token} reason={result.status} />;
}

function AccountDialog({ entry, token, reason }: { entry: AccountEntry; token?: string; reason?: string }) {
  const { finishLogin, closeAccount, origin } = usePreviewIdentity();
  // A native activity dialog makes body portals inert. Keep the same login sheet above it.
  const [native] = useState(() => !!document.querySelector('dialog:modal'));
  const host = useRef<HTMLDialogElement>(null);
  const invitation = entry === 'member' || entry === 'friend';
  const membership = entry === 'friend' ? '其他亲友' : '正式成员';
  const [screen, setScreen] = useState<Screen>(invitation ? 'register' : entry);
  const [invalid, setInvalid] = useState(reason);
  const [pending, setPending] = useState(false);
  const [phone, setPhone] = useState('');
  const [closed, setClosed] = useState<'cancel' | 'login'>();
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

  function complete(mode: FormMode) {
    if (mode === 'login') setClosed('login');
    else setScreen(mode === 'register' ? 'registered' : 'changed');
  }

  const sheet = (
    <ConfigProvider theme={lotteryTheme}>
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
        closable={{ 'aria-label': '关闭' }}
        transitionName=""
        maskTransitionName=""
        footer={null}
        onCancel={() => {
          if (!pending) setClosed('cancel');
        }}
        afterClose={() => {
          if (closed === 'login') finishLogin();
          closeAccount();
        }}
      >
        <div className={s.art} aria-hidden="true" style={{ backgroundImage: 'url(' + welcome + ')' }} />
        <div className={s.panel} ref={panel} data-pause-page-wheel="">
          <div className={s.page} data-mode={screen}>
            <div lang="en" className={s.title} aria-hidden="true">
              {title}{' '}
              <em>
                {accent}
                <svg viewBox="0 0 140 13" preserveAspectRatio="none">
                  <path d="M1 11C30 3 83-2 122 4l16 4-15-.5 4 1C78 5 46 9 7 12l5-1.8Z" />
                </svg>
              </em>
            </div>
            <h2 tabIndex={-1}>
              {label}
              {screen === 'register' && <span className={s.badge}>{membership}</span>}
            </h2>
            {screen === 'login' && origin && <p className={s.returnTo}>登录后回到{origin}。</p>}
            {screen === 'login' || screen === 'reset' || screen === 'register' ? (
              <AccountForm
                key={screen}
                mode={screen}
                phone={phone}
                setPhone={setPhone}
                membership={membership}
                invitation={
                  screen === 'register' && token
                    ? {
                        token,
                        pending,
                        setPending,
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
            ) : (
              <>
                <p role="status" className={s.note}>
                  {screen === 'expired'
                    ? invalid === '已使用'
                      ? '这条邀请链接已使用，请向部队管理员获取新的链接。'
                      : invalid === '已过期'
                        ? '这条邀请链接已过期，请向部队管理员获取新的链接。'
                        : token
                          ? '请在同一浏览器中保留创建邀请的预览页，或重新获取邀请链接。'
                          : '请向部队管理员获取新的邀请链接。'
                    : screen === 'registered'
                      ? '欢迎加入 ArtZoo！请使用刚刚注册的手机号登录。'
                      : '请使用新密码重新登录。'}
                </p>
                <button
                  className={s.primary}
                  type="button"
                  onClick={() => (screen === 'expired' ? setClosed('cancel') : setScreen('login'))}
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
        setClosed('cancel');
      }}
    >
      {sheet}
    </dialog>
  ) : (
    sheet
  );
}
