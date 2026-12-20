'use client';

import { Button, ConfigProvider, Select } from 'antd';
import Image from 'next/image';
import PreviewImage from '../preview-image';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import DailyToolbarIcon from '../../../components/daily/daily-toolbar-icon';
import PaperModal from '../../../components/ui/paper-modal';
import { useFeedbackMessage } from '../../../components/use-feedback-message';
import { lotteryTheme } from '../lotteries/preview-tickets';
import MenuIcon from '../profile/menu-icon';
import { Icon, usePreviewAccount } from '../profile/preview-account';
import { profileDialog } from '../profile/profile-dialog';
import AccountForm, { Mark, maskedPhone } from './account-form';
import {
  confirmBinding,
  groups,
  issueBinding,
  secondsLeft,
  unlinkGroup,
  type Command
} from './preview-binding';
import s from './account-settings.module.css';

const titles = {
  main: '账号设置',
  password: '修改密码',
  done: '修改密码',
  groups: 'QQ 群身份绑定',
  wait: '绑定 QQ 群身份',
  unlink: '解除绑定'
};
type View =
  { screen: 'main' | 'password' | 'done' | 'groups' | 'wait' } | { screen: 'unlink'; group: string };
type Exit = 'close' | 'login';

function Overview({ show }: { show(view: View): void }) {
  const { viewer, settings } = usePreviewAccount();
  const { bound } = settings.bindings;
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
          data-guide="groups"
          type={bound.length ? 'default' : 'primary'}
          onClick={() => show({ screen: 'groups' })}
        >
          {bound.length ? '管理绑定' : '绑定 QQ'}
        </Button>
        <p>
          {bound.length === 1
            ? '已绑定 · ' + bound[0]
            : bound.length
              ? '已绑定 ' + bound.length + ' 个 QQ 群'
              : '绑定后，可通过群机器人报名活动。'}
        </p>
      </div>
    </>
  );
}

function BindingCommand({
  command,
  cancel,
  retry,
  finish
}: {
  command: Command;
  cancel(): void;
  retry(): void;
  finish(): void;
}) {
  const [left, setLeft] = useState(() => secondsLeft(command, Date.now()));
  const input = useRef<HTMLInputElement>(null);
  const { notify, contextHolder } = useFeedbackMessage();
  const active = left > 0;
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => setLeft(secondsLeft(command, Date.now())), 1000);
    return () => window.clearInterval(timer);
  }, [command, active]);
  async function copy() {
    const field = input.current;
    if (!field || !secondsLeft(command, Date.now())) return;
    try {
      await navigator.clipboard.writeText(field.value);
      if (field.isConnected) notify('success', '示例命令已复制，无需实际发送');
    } catch {
      if (!field.isConnected) return;
      field.select();
      notify('warning', '已选中命令，请手动复制');
    }
  }
  return (
    <>
      {contextHolder}
      <div className={s.group}>
        <strong>{command.group}</strong>
        <span role="timer">
          {active ? '剩余 ' + Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0') : '密钥已过期'}
        </span>
      </div>
      {active ? (
        <>
          <p>在所选群里手动 @机器人，再粘贴发送以下命令。</p>
          <div className={s.command}>
            <input
              ref={input}
              readOnly
              aria-label="示例绑定命令"
              onClick={(e) => e.currentTarget.select()}
              value={'绑定 DEMO-' + command.time.toString(36).slice(-5).toUpperCase()}
            />
            <Button type="text" onClick={copy} aria-label="复制绑定命令">
              复制
            </Button>
          </div>
          <p>密钥仅限本人使用，请勿转发。预览时无需实际发送。</p>
          <div className={s.wait} role="status">
            等待机器人确认
          </div>
        </>
      ) : (
        <p role="alert">这条命令已失效，请重新生成密钥。</p>
      )}
      <div className={profileDialog.classNames.footer}>
        <Button onClick={cancel}>{active ? '撤销密钥' : '返回'}</Button>
        <Button type="primary" onClick={active ? finish : retry}>
          {active ? '模拟绑定成功' : '重新生成'}
        </Button>
      </div>
    </>
  );
}

export default function AccountSettings({ onClose }: { onClose(action: Exit): void }) {
  const { settings, setLogged } = usePreviewAccount();
  const { bindings, save } = settings;
  const { pending } = bindings;
  const { notify, contextHolder } = useFeedbackMessage();
  const [view, show] = useState<View>({ screen: 'main' });
  const [exit, close] = useState<Exit>();
  const [option, select] = useState<string>();
  const label = useId();
  const panel = useRef<HTMLDivElement>(null);
  const { screen } = view;
  const available = groups.filter((group) => !bindings.bound.includes(group));
  const selected = available.find((group) => group === option) ?? available[0];
  const nested = screen !== 'main' && screen !== 'done';

  useLayoutEffect(() => {
    const content = panel.current;
    if (!content) return;
    // The shared profile dialog scrolls its body, not the surrounding preview page.
    content.parentElement?.scrollTo({ top: 0 });
    content.focus({ preventScroll: true });
  }, [view]);
  function back() {
    if (screen === 'wait') save({ ...bindings, pending: undefined });
    show({ screen: screen === 'wait' || screen === 'unlink' ? 'groups' : 'main' });
  }
  function issue(group: string) {
    const time = Date.now();
    const next = issueBinding(bindings, group, time);
    if (!next) return notify('warning', '密钥生成次数过多，请稍后再试');
    save(next);
    show({ screen: 'wait' });
  }
  function finish(command: Command) {
    const next = confirmBinding(bindings, command, Date.now());
    if (!next) return notify('error', '密钥已失效，请重新生成');
    save(next);
    show({ screen: 'main' });
    notify('success', 'QQ 群身份已绑定');
  }
  return (
    <ConfigProvider theme={lotteryTheme} button={{ autoInsertSpace: false }}>
      {contextHolder}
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
              <Button shape="circle" type="text" aria-label="返回" onClick={back}>
                <Mark name="back" />
              </Button>
            )}
            {titles[screen]}
          </div>
        }
        closable={{ 'aria-label': '关闭' }}
        footer={null}
        onCancel={(e) => {
          if (nested && 'key' in e && e.key === 'Escape') back();
          else close('close');
        }}
        afterClose={() => {
          if (screen === 'wait') save({ ...bindings, pending: undefined });
          if (exit) onClose(exit);
        }}
      >
        <div className={s.content} data-pause-page-wheel="" ref={panel} tabIndex={-1}>
          {screen === 'main' && <Overview show={show} />}
          {screen === 'password' && (
            <AccountForm
              mode="change"
              phone={settings.phone}
              cancel={back}
              complete={() => {
                setLogged(false);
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
          {screen === 'groups' && (
            <>
              {bindings.bound.map((group) => (
                <div className={s.group} key={group}>
                  <strong>
                    {group} <small>已绑定</small>
                  </strong>
                  <Button
                    danger
                    aria-label={'解除与' + group + '的绑定'}
                    onClick={() => show({ screen: 'unlink', group })}
                  >
                    解绑
                  </Button>
                </div>
              ))}
              {selected && (
                <>
                  <label id={label}>选择要绑定的 QQ 群</label>
                  <Select
                    aria-labelledby={label}
                    data-guide="group"
                    value={selected}
                    onChange={select}
                    options={available.map((value) => ({ value, label: value }))}
                  />
                  <p>生成密钥后，在所选群里手动 @机器人，发送绑定命令。</p>
                  <p>密钥仅限本人使用，5 分钟内有效。重新生成后，旧密钥会失效。</p>
                  <div className={profileDialog.classNames.footer}>
                    <Button onClick={back}>返回</Button>
                    <Button data-guide="issue" type="primary" onClick={() => issue(selected)}>
                      生成一次性密钥
                    </Button>
                  </div>
                </>
              )}
            </>
          )}
          {screen === 'wait' && pending && (
            <BindingCommand
              key={pending.time}
              command={pending}
              cancel={() => {
                back();
                if (secondsLeft(pending, Date.now())) notify('success', '密钥已撤销');
              }}
              retry={() => issue(pending.group)}
              finish={() => finish(pending)}
            />
          )}
          {view.screen === 'unlink' && (
            <>
              <div>
                确定解除与「<strong>{view.group}</strong>」的身份绑定吗？
              </div>
              <p>解绑后，你将无法通过这个群的机器人报名。已在网站报名的活动不受影响。</p>
              <div className={profileDialog.classNames.footer}>
                <Button onClick={back}>取消</Button>
                <Button
                  danger
                  type="primary"
                  onClick={() => {
                    save(unlinkGroup(bindings, view.group));
                    back();
                    notify('success', '已解除与' + view.group + '的绑定');
                  }}
                >
                  确认解绑
                </Button>
              </div>
            </>
          )}
        </div>
      </PaperModal>
    </ConfigProvider>
  );
}
