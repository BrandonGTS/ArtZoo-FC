'use client';

import { Button, ConfigProvider } from 'antd';
import Image from 'next/image';
import PreviewImage from '../preview-image';
import { useLayoutEffect, useRef, useState } from 'react';
import DailyToolbarIcon from '../../../components/daily/daily-toolbar-icon';
import PaperModal from '../../../components/ui/paper-modal';
import { usePreviewIdentity } from '../profile/preview-identity';
import { lotteryTheme } from '../lotteries/preview-tickets';
import { useAppearance } from '../../../components/appearance';
import MenuIcon from '../profile/menu-icon';
import { Icon, usePreviewAccount } from '../profile/preview-account';
import { menuDialogKeys, profileDialog } from '../profile/profile-dialog';
import AccountForm, { Mark, maskedPhone, useCodeRequests } from './account-form';
import QqSettings, { useQqGroups } from './qq-settings';
import s from './account-settings.module.css';

const titles = {
  main: '账号设置',
  password: '修改密码',
  done: '修改密码',
  groups: 'QQ 群身份绑定'
};
type View = { screen: 'main' | 'password' | 'done' | 'groups' };
type Exit = 'close' | 'login';

const options = { system: '跟随系统', light: '浅色', dark: '暗色' };
function AppearanceSettings() {
  const { mode, select } = useAppearance();
  return (
    <fieldset className={s.appearance}>
      <legend>外观</legend>
      <div>
        {(['system', 'light', 'dark'] as const).map((value) => (
          <label key={value}>
            <input
              type="radio"
              name="appearance"
              value={value}
              checked={mode === value}
              onChange={() => select(value)}
            />
            <span>
              <MenuIcon name={value} />
              {options[value]}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
function Overview({ show, query }: { show(view: View): void; query: ReturnType<typeof useQqGroups> }) {
  const { viewer, settings } = usePreviewAccount();
  const bound = query.data?.groups.filter((group) => group.binding).map((group) => group.name) ?? [];
  return (
    <>
      <div className={s.profile}>
        <Image unoptimized fill src={viewer.cover} alt="" className={s.cover} />
        <PreviewImage avatarSize={52} src={viewer.avatar} alt="" className={s.avatar} />
        <div>
          <div className={s.name}>
            <strong title={viewer.name}>{viewer.name}</strong>
            <span>{viewer.membership}</span>
          </div>
          <span className={s.location}>
            <DailyToolbarIcon kind="server" />
            {viewer.location.join(' · ')}
          </span>
        </div>
      </div>
      <div className={s.row}>
        <Mark name="phone" />
        <strong>登录手机号</strong>
        <span className={s.private}>
          <Mark name="hidden" />
          仅本人可见
        </span>
        <p className={s.phone}>{maskedPhone(settings.phone)}</p>
      </div>
      <div className={s.row}>
        <Icon name="lock" />
        <strong>登录密码</strong>
        <Button shape="round" onClick={() => show({ screen: 'password' })}>
          修改密码
        </Button>
        <p>通过绑定手机的短信验证码修改密码。</p>
      </div>
      <div className={s.row}>
        <MenuIcon name="ticket" />
        <strong>QQ 群身份</strong>
        <Button
          shape="round"
          type={bound.length ? 'default' : 'primary'}
          onClick={() => show({ screen: 'groups' })}
        >
          {bound.length || query.data?.pending ? '管理绑定' : '绑定 QQ'}
        </Button>
        <p>
          {query.error
            ? '暂时无法读取绑定，点此重试。'
            : !query.data
              ? '正在读取群身份…'
              : query.data.pending
                ? '有一项绑定正在等待确认。'
                : bound.length === 1
                  ? '已绑定 · ' + bound[0]
                  : bound.length
                    ? '已绑定 ' + bound.length + ' 个 QQ 群'
                    : query.data.mode === 'off'
                      ? '群机器人暂未启用。'
                      : '绑定后，可通过群机器人报名活动。'}
        </p>
      </div>
      <AppearanceSettings />
    </>
  );
}

export default function AccountSettings({ onClose }: { onClose(action: Exit): void }) {
  const { settings, access } = usePreviewAccount();
  const { passwordChanged, changed } = usePreviewIdentity();
  const requests = useCodeRequests();
  const [view, show] = useState<View>({ screen: changed ? 'done' : 'main' });
  const [exit, close] = useState<Exit>();
  const [pending, setPending] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const { screen } = view;
  const groups = useQqGroups(access.accountId, exit ? 'closed' : screen);
  const nested = screen !== 'main' && screen !== 'done';

  useLayoutEffect(() => {
    const content = panel.current;
    if (!content) return;
    // The shared profile dialog scrolls its body, not the surrounding preview page.
    content.parentElement?.scrollTo({ top: 0 });
    content.focus({ preventScroll: true });
  }, [view]);
  function back() {
    if (!pending) show({ screen: 'main' });
  }
  return (
    <ConfigProvider theme={lotteryTheme} button={{ autoInsertSpace: false }}>
      <PaperModal
        {...profileDialog}
        classNames={{
          ...profileDialog.classNames,
          container: profileDialog.classNames.container + ' ' + s.sheet
        }}
        open={!exit}
        width={540}
        title={
          <div className={s.heading}>
            {nested && (
              <Button shape="circle" type="text" aria-label="返回" disabled={pending} onClick={back}>
                <Mark name="back" />
              </Button>
            )}
            {titles[screen]}
          </div>
        }
        closable={{ 'aria-label': '关闭', disabled: pending }}
        wrapProps={screen === 'main' && !pending ? menuDialogKeys(() => close('close')) : undefined}
        footer={null}
        onCancel={(e) => {
          if (pending) return;
          if (nested && 'key' in e && e.key === 'Escape') back();
          else close('close');
        }}
        afterClose={() => {
          if (exit) onClose(exit);
        }}
      >
        <div className={s.content} data-pause-page-wheel="" ref={panel} tabIndex={-1}>
          {screen === 'main' && <Overview show={show} query={groups} />}
          {screen === 'password' && (
            <AccountForm
              mode="change"
              requests={requests}
              setPending={setPending}
              phone={settings.phone}
              cancel={back}
              complete={() => {
                passwordChanged();
                show({ screen: 'done' });
              }}
            />
          )}
          {screen === 'done' && (
            <>
              <div className={s.done} role="status">
                <MenuIcon name="resolved" />
                <strong>密码已修改</strong>
                <p>所有设备已退出，请使用新密码重新登录。</p>
              </div>
              <div className={profileDialog.classNames.footer}>
                <Button type="primary" onClick={() => close('login')}>
                  重新登录
                </Button>
              </div>
            </>
          )}
          {screen === 'groups' && !exit && (
            <QqSettings
              key={access.accountId}
              viewer={access.accountId}
              query={groups}
              busy={pending}
              pending={setPending}
            />
          )}
        </div>
      </PaperModal>
    </ConfigProvider>
  );
}
