import { useOffline, offlineDraft } from '../use-offline';
import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Button } from 'antd';
import {
  ACCOUNT_RULES,
  AccountError,
  validateGameNickname,
  validateGameServer,
  validatePassword
} from '@artzoo/domain';
import { mainlandPhoneDigits, mainlandPhoneMessage } from '../../../components/account/phone-input';
import { Icon, usePreviewAccount } from '../profile/preview-account';
import ServerPicker from '../profile/server-picker';
import { profileDialog } from '../profile/profile-dialog';
import { previewCodeState, type PreviewCode } from './preview-code';
import { applicantFor, requestInvitation } from '../management/preview-invitations';
import s from './account-dialog.module.css';

export type FormMode = 'login' | 'reset' | 'register';
type EntryProps = {
  mode: FormMode;
  phone: string;
  membership: string;
  invitation?: {
    token: string;
    pending: boolean;
    setPending(value: boolean): void;
    expire(reason: string): void;
  };
  setPhone(phone: string): void;
  switchTo(mode: 'login' | 'reset'): void;
  complete(mode: FormMode): void;
};
type Props = EntryProps | { mode: 'change'; phone: string; cancel(): void; complete(): void };

export function maskedPhone(phone: string) {
  return '*** ' + phone.slice(-4);
}

const demoCode = '123456';
const paths = {
  phone:
    'M8 2h8a2.5 2.5 0 0 1 2.5 2.5v15A2.5 2.5 0 0 1 16 22H8a2.5 2.5 0 0 1-2.5-2.5v-15A2.5 2.5 0 0 1 8 2Zm3 16.7h2',
  code: 'M12 2 4 5v6c0 5 3.5 8.7 8 11 4.5-2.3 8-6 8-11V5l-8-3Zm-3.2 9.6 2.2 2.2 4.5-4.5',
  person: 'M16 7.5a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM4.5 21v-1.5c0-3.9 3-6 7.5-6s7.5 2.1 7.5 6V21z',
  world:
    'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 0 1 19 0Zm-19 0h19M12 2.5c5.7 4.5 5.7 14.5 0 19-5.7-4.5-5.7-14.5 0-19Z',
  back: 'M20 12H4m7-7-7 7 7 7',
  hidden:
    'M3 3l18 18M9.6 5.3C16 4 20 8.5 22 12c-.7 1.4-1.7 2.6-3 3.7M6 6.8C4 8.3 3 10 2 12c2.5 4.5 6 7 10 7 1.6 0 3.1-.3 4.5-1M9 10a3.5 3.5 0 0 0 5 5'
};
export function Mark({ name }: { name: keyof typeof paths }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      width="21"
      height="21"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}

type Field = 'displayName' | 'gameLocation' | 'phone' | 'code' | 'password' | 'confirmPassword';
type Failure = { field: string; message: string };

export default function AccountForm(props: Props) {
  const offline = useOffline();
  const { mode, phone } = props;
  const { signIn, registered, registerProfile, codes, setCodes } = usePreviewAccount();
  const invitation = mode === 'register' ? props.invitation : undefined;
  const login = mode === 'login',
    register = mode === 'register',
    change = mode === 'change';
  const form = useRef<HTMLFormElement>(null);
  const focusCode = useRef(false);
  const requesting = useRef(false);
  const prefix = useId();
  const [location, setLocation] = useState<string[]>([]);
  const [failure, fail] = useState<Failure>();
  const [show, setShow] = useState({ password: false, confirmPassword: false });
  const [now, tick] = useState(Date.now);
  const [filled, setFilled] = useState(false);
  const number = change ? phone : mainlandPhoneDigits(phone);
  const sent = number ? codes[number] : undefined;
  const { remaining, active } = previewCodeState(sent, mode, now, invitation?.token);
  const expired = change && sent?.purpose === 'change' && !active;
  const error = expired && failure?.field === 'code' ? undefined : failure;
  const timing = !login && (remaining > 0 || active);

  useEffect(() => {
    if (!timing) return;
    const timer = window.setInterval(() => tick(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [timing]);

  function saveCode(phone: string, code: PreviewCode) {
    setCodes((current) => ({ ...current, [phone]: code }));
  }

  useLayoutEffect(() => {
    if (!error) return;
    const target = form.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    target?.focus({ preventScroll: true });
    target?.closest('[data-field]')?.scrollIntoView({ block: 'nearest' });
  }, [error]);

  // Invitation validation makes the form inert. Move focus only once React has re-enabled it.
  useLayoutEffect(() => {
    if (!focusCode.current || invitation?.pending) return;
    focusCode.current = false;
    const input = form.current?.querySelector<HTMLInputElement>('input[name="code"]');
    if (input) {
      input.value = '';
      input.focus();
    }
  }, [sent, invitation?.pending]);

  async function send() {
    if (!number) return fail({ field: 'phone', message: mainlandPhoneMessage });
    if (
      offline ||
      login ||
      requesting.current ||
      invitation?.pending ||
      previewCodeState(sent, mode, Date.now()).remaining
    )
      return;
    if (invitation) {
      requesting.current = true;
      invitation.setPending(true);
      const result = await requestInvitation(invitation.token).finally(() => {
        requesting.current = false;
        invitation.setPending(false);
      });
      if (result.status !== '可使用') return invitation.expire(result.status);
    }
    const time = Date.now();
    fail(undefined);
    setFilled(false);
    focusCode.current = true;
    saveCode(number, { purpose: mode, time, attempts: 0, token: invitation?.token });
    tick(time);
  }

  // Only validate the demo locally. Never persist a password or pass it to site auth.
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (offline || requesting.current || invitation?.pending) return;
    const data = new FormData(event.currentTarget);
    const value = (key: Field) => String(data.get(key) ?? '');
    try {
      const name = register ? validateGameNickname(value('displayName')) : '';
      if (register) validateGameServer(location[0], location[1]);
      if (!number) return fail({ field: 'phone', message: mainlandPhoneMessage });
      if (!login) {
        if (sent?.purpose !== mode) return fail({ field: 'code', message: '请先获取验证码' });
        if (!previewCodeState(sent, mode, Date.now(), invitation?.token).active)
          return fail({ field: 'code', message: '验证码已失效，请重新获取' });
        if (!/^\d{6}$/.test(value('code'))) return fail({ field: 'code', message: '请输入 6 位数字验证码' });
        if (value('code') !== demoCode) {
          const attempts = sent.attempts + 1;
          saveCode(number, { ...sent, attempts });
          return fail({
            field: 'code',
            message:
              attempts === ACCOUNT_RULES.codeAttempts
                ? '验证码已失效，请重新获取'
                : '验证码不正确，请重新输入'
          });
        }
      }
      if (!value('password')) return fail({ field: 'password', message: '请输入密码' });
      if (!login) validatePassword(value('password'), value('confirmPassword'));
      if (register) {
        const duplicate = { field: 'phone', message: '此手机号已注册，请登录' };
        if (registered(number)) return fail(duplicate);
        if (invitation) {
          requesting.current = true;
          invitation.setPending(true);
          const result = await applicantFor(invitation.token, number, name, location)
            .then((applicant) => requestInvitation(invitation.token, applicant))
            .finally(() => {
              requesting.current = false;
              invitation.setPending(false);
            });
          if (result.status === '手机号重复') return fail(duplicate);
          if (result.status === '昵称重复')
            return fail({ field: 'displayName', message: '该服务器已有同名角色' });
          if (result.status !== '已注册') return invitation.expire(result.status);
          registerProfile(number, { name, location, membership: result.member.membership }, result.member.id);
        } else if (!registerProfile(number, { name, location, membership: props.membership }))
          return fail(duplicate);
      }
      if (login) {
        if (!signIn(number)) return fail({ field: 'phone', message: '此账号已停用，请联系管理员。' });
      } else if (sent) saveCode(number, { ...sent, purpose: 'used' });
      if (change) props.complete();
      else props.complete(mode);
    } catch (e) {
      if (!(e instanceof AccountError)) throw e;
      const field = Object.keys(e.fieldErrors ?? {})[0] ?? 'password';
      fail({
        field,
        message:
          field === 'displayName'
            ? '请输入 1–30 个有效字符'
            : field === 'gameLocation'
              ? '请选择大区和服务器'
              : e.message
      });
    }
  }

  function control(key: Field) {
    return {
      id: prefix + key,
      'aria-invalid': error?.field === key || undefined,
      'aria-describedby': error?.field === key ? prefix + 'error' : undefined
    };
  }
  function field(key: Field, label: string, children: ReactNode, aside?: ReactNode) {
    return (
      <div className={s.field} data-field={key}>
        <div className={s.label}>
          <label htmlFor={prefix + key}>{label}</label>
          {aside}
        </div>
        {children}
        {error?.field === key && (
          <span className={s.error} id={prefix + 'error'} role="alert">
            {error.message}
          </span>
        )}
      </div>
    );
  }
  function password(key: 'password' | 'confirmPassword', label: string) {
    const confirm = key === 'confirmPassword';
    const placeholder = login
      ? '请输入密码'
      : confirm
        ? '请再次输入' + (register ? '密码' : '新密码')
        : '8–30 位字母、数字或符号';
    return field(
      key,
      label,
      <div className={s.control}>
        <Icon name="lock" />
        <input
          {...control(key)}
          name={key}
          type={show[key] ? 'text' : 'password'}
          autoComplete={login ? 'current-password' : 'new-password'}
          placeholder={placeholder}
        />
        <button
          className={s.eye}
          type="button"
          onClick={() => setShow({ ...show, [key]: !show[key] })}
          aria-label={(show[key] ? '隐藏' : '显示') + label}
        >
          {show[key] ? <Mark name="hidden" /> : <Icon name="eye" />}
        </button>
      </div>,
      login && (
        <button type="button" className={s.link} onClick={() => props.switchTo('reset')}>
          忘记密码？
        </button>
      )
    );
  }

  return (
    <form
      inert={invitation?.pending}
      aria-busy={invitation?.pending}
      noValidate
      autoComplete="off"
      ref={form}
      onSubmit={submit}
      className={change ? s.change : undefined}
      onInput={(e) => {
        fail(undefined);
        if (!change) return;
        const data = new FormData(e.currentTarget);
        setFilled(
          /^\d{6}$/.test(String(data.get('code'))) && !!data.get('password') && !!data.get('confirmPassword')
        );
      }}
    >
      {register && (
        <div className={s.pair}>
          {field(
            'displayName',
            '游戏昵称',
            <div className={s.control}>
              <Mark name="person" />
              <input {...control('displayName')} name="displayName" placeholder="请输入游戏昵称" />
            </div>
          )}
          {field(
            'gameLocation',
            '大区 / 服务器',
            <ServerPicker
              {...control('gameLocation')}
              prefix={<Mark name="world" />}
              placement="bottomRight"
              placeholder="请选择区服"
              value={location}
              onChange={(v) => {
                fail(undefined);
                setLocation(v);
              }}
            />
          )}
        </div>
      )}
      {!change &&
        field(
          'phone',
          '手机号',
          <div className={s.control}>
            <Mark name="phone" />
            <input
              {...control('phone')}
              name="phone"
              type="tel"
              autoComplete={login ? 'username' : 'tel'}
              maxLength={40}
              value={phone}
              onChange={(event) => {
                tick(Date.now());
                props.setPhone(event.target.value);
              }}
              placeholder={login ? '请输入手机号' : '请输入 11 位手机号'}
            />
          </div>
        )}
      {!login &&
        field(
          'code',
          '短信验证码',
          <div className={s.code}>
            <div className={s.control}>
              <Mark name="code" />
              <input
                {...control('code')}
                key={number}
                name="code"
                inputMode="numeric"
                autoComplete="off"
                maxLength={6}
                placeholder={change ? '6 位验证码' : '请输入验证码'}
              />
            </div>
            <button type="button" disabled={offline || remaining > 0 || invitation?.pending} onClick={send}>
              {remaining > 0
                ? remaining + ' 秒后重发'
                : change && sent?.purpose === 'change'
                  ? '重新获取'
                  : '获取验证码'}
            </button>
          </div>,
          change ? (
            <span>发送至 {maskedPhone(phone)}</span>
          ) : (
            <span role="status">{active ? '预览码 ' + demoCode : ''}</span>
          )
        )}
      {change && (
        <p role={expired ? 'alert' : 'status'} className={s.codeHint}>
          {expired
            ? '验证码已失效，请重新获取。'
            : active
              ? '预览码 ' + demoCode + '，5 分钟内有效。'
              : '仅供预览，不会发送真实短信。'}
        </p>
      )}
      {offline && (
        <p className={s.error} role="status">
          {offlineDraft}
        </p>
      )}
      {password('password', login ? '密码' : register ? '设置密码' : '新密码')}
      {!login && password('confirmPassword', register ? '确认密码' : '确认新密码')}
      {change ? (
        <>
          <p className={s.warning}>修改成功后，所有设备都会退出登录，包括当前设备。</p>
          <div className={profileDialog.classNames.footer}>
            <Button onClick={props.cancel}>取消</Button>
            <Button type="primary" htmlType="submit" disabled={offline || !active || !filled}>
              确认修改
            </Button>
          </div>
        </>
      ) : (
        <button type="submit" className={s.primary} disabled={offline || invitation?.pending}>
          {login ? '登录' : register ? '完成注册' : '重置密码'}
        </button>
      )}
      {!login && !change && (
        <button className={s.back} type="button" onClick={() => props.switchTo('login')}>
          <Mark name="back" />
          返回登录
        </button>
      )}
    </form>
  );
}
