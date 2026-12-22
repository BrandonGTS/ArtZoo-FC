import { useOffline, offlineDraft } from '../use-offline';
import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Button } from 'antd';
import { AccountError, validateGameNickname, validateGameServer, validatePassword } from '@artzoo/domain';
import { mainlandPhoneDigits, mainlandPhoneMessage } from '../../../components/account/phone-input';
import { Icon } from '../profile/preview-account';
import ServerPicker from '../profile/server-picker';
import { profileDialog } from '../profile/profile-dialog';
import { previewCodeState, type PreviewCode } from './preview-code';
import { apiWrite, errorDetail } from '../client';
import { usePreviewIdentity } from '../profile/preview-identity';
import s from './account-dialog.module.css';

export type FormMode = 'login' | 'reset' | 'register';
type EntryProps = {
  mode: FormMode;
  phone: string;
  membership: string;
  invitation?: {
    token: string;
    expire(reason: string): void;
  };
  setPhone(phone: string): void;
  switchTo(mode: 'login' | 'reset'): void;
  complete(mode: Exclude<FormMode, 'login'>): void;
};
type Props = (EntryProps | { mode: 'change'; phone: string; cancel(): void; complete(): void }) & {
  setPending(value: boolean): void;
  requests: ReturnType<typeof useCodeRequests>;
};

// Only keep timing metadata for this dialog. Never put a verification code in the store.
export function useCodeRequests() {
  const [codes, setCodes] = useState<Record<string, PreviewCode>>({});
  return {
    codes,
    saveCode(phone: string, code: PreviewCode) {
      setCodes((current) => ({ ...current, [phone]: code }));
    }
  };
}

export function maskedPhone(phone: string) {
  return '*** ' + phone.slice(-4);
}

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
type Failure = { field: string; message: string; needsActiveCode?: boolean };
const expiredCode = '验证码已失效，请重新获取。';

export default function AccountForm(props: Props) {
  const offline = useOffline();
  const {
    mode,
    phone,
    requests: { codes, saveCode }
  } = props;
  const [busy, setBusy] = useState(false);
  const command = useRef<string | undefined>(undefined);
  const { login: signIn, refresh } = usePreviewIdentity();
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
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
  const expired = !login && sent?.purpose === mode && !active;
  const error = expired && failure?.needsActiveCode ? undefined : failure;
  const showExpiry = expired && error?.field !== 'code';
  const timing = !login && (remaining > 0 || active);

  useEffect(() => {
    if (!timing) return;
    const timer = window.setInterval(() => tick(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [timing]);

  useLayoutEffect(() => {
    if (busy || !error) return;
    const target = form.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    target?.focus({ preventScroll: true });
    target?.closest('[data-field]')?.scrollIntoView({ block: 'nearest' });
  }, [busy, error]);

  // Move focus once React has re-enabled the form.
  useLayoutEffect(() => {
    if (!focusCode.current || busy) return;
    focusCode.current = false;
    const input = form.current?.querySelector<HTMLInputElement>('input[name="code"]');
    if (input) {
      input.value = '';
      input.focus();
    }
  }, [sent, busy]);

  function pending(value: boolean) {
    if (!mounted.current) return;
    requesting.current = value;
    setBusy(value);
    props.setPending(value);
  }
  function reject(e: unknown, field: Field) {
    if (!mounted.current) return;
    const detail = e instanceof AccountError ? e : errorDetail(e);
    if (detail.code === 'ALREADY_SIGNED_IN') void refresh();
    if (invitation && detail.code === 'INVITATION_INVALID') {
      const state = ['已撤回', '已使用', '已过期'].find((status) => detail.message.includes(status));
      return invitation.expire(state ?? '无效');
    }
    const key = Object.keys(detail.fieldErrors ?? {})[0] ?? field;
    const target =
      key === 'name'
        ? 'displayName'
        : ['location', 'gameRegion', 'gameServer'].includes(key)
          ? 'gameLocation'
          : key;
    const shown = ['code', 'phone', 'password', 'confirmPassword', 'displayName', 'gameLocation'].includes(
      target
    );
    fail({
      field: shown ? target : field,
      message: detail.fieldErrors?.[key] ?? detail.message,
      needsActiveCode: detail.code === 'INVALID_CODE'
    });
  }
  async function send() {
    if (!number)
      return fail(
        change
          ? { field: 'code', message: '没有可用的绑定手机号，请重新登录。' }
          : { field: 'phone', message: mainlandPhoneMessage }
      );
    if (offline || login || requesting.current || previewCodeState(sent, mode, Date.now()).remaining) return;
    pending(true);
    try {
      const result = await apiWrite<{ sent: boolean }>('auth/code', {
        purpose: mode,
        phone: change ? undefined : number,
        token: invitation?.token
      });
      if (!mounted.current) return;
      if (!result?.sent) return fail({ field: 'code', message: '暂时无法确认短信请求，请稍后重试。' });
      command.current = undefined;
      const time = Date.now();
      fail(undefined);
      setFilled(false);
      focusCode.current = true;
      saveCode(number, { purpose: mode, time, attempts: 0, token: invitation?.token });
      tick(time);
    } catch (e) {
      reject(e, 'code');
    } finally {
      pending(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (offline || requesting.current) return;
    const data = new FormData(event.currentTarget);
    const value = (key: Field) => String(data.get(key) ?? '');
    const submittedPhone = change ? phone : mainlandPhoneDigits(value('phone'));
    try {
      const name = register ? validateGameNickname(value('displayName')) : undefined;
      if (register) validateGameServer(location[0], location[1]);
      if (!submittedPhone) return fail({ field: 'phone', message: mainlandPhoneMessage });
      if (!login) {
        if (submittedPhone !== number || sent?.purpose !== mode)
          return fail({ field: 'code', message: '请先获取验证码' });
        if (!previewCodeState(sent, mode, Date.now(), invitation?.token).active)
          return fail({ field: 'code', message: expiredCode });
        if (!/^\d{6}$/.test(value('code')))
          return fail({ field: 'code', message: '请输入 6 位数字验证码', needsActiveCode: true });
      }
      if (!value('password')) return fail({ field: 'password', message: '请输入密码' });
      if (!login) validatePassword(value('password'), value('confirmPassword'));
      pending(true);
      command.current ??= crypto.randomUUID();
      if (login) {
        await signIn(submittedPhone, value('password'), command.current);
        return;
      }
      const result = await apiWrite<{ registered?: boolean; changed?: boolean }>(
        'auth/' + mode,
        {
          phone: change ? undefined : submittedPhone,
          password: value('password'),
          confirmPassword: value('confirmPassword'),
          code: value('code'),
          name,
          location: register ? location : undefined,
          token: invitation?.token
        },
        command.current
      );
      if (!mounted.current) return;
      if (!(register ? result?.registered : result?.changed))
        return fail({ field: 'code', message: '暂时无法确认提交结果，请重试。' });
      if (sent) saveCode(submittedPhone, { ...sent, purpose: 'used' });
      if (change) props.complete();
      else props.complete(mode);
    } catch (e) {
      const { code } = errorDetail(e);
      if (code !== 'NETWORK_ERROR') command.current = undefined;
      if (mounted.current && code === 'INVALID_CODE' && sent && sent.purpose === mode && number)
        saveCode(number, { ...sent, attempts: sent.attempts + 1 });
      reject(e, login ? 'password' : 'code');
    } finally {
      pending(false);
    }
  }

  function control(key: Field) {
    return {
      id: prefix + key,
      'aria-invalid': error?.field === key || (key === 'code' && showExpiry),
      'aria-describedby':
        error?.field === key
          ? prefix + 'error'
          : key === 'code' && showExpiry
            ? prefix + 'expired'
            : undefined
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
          required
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
      inert={busy}
      aria-busy={busy}
      noValidate
      autoComplete="off"
      ref={form}
      onSubmit={submit}
      className={change ? s.change : undefined}
      onInput={(e) => {
        command.current = undefined;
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
              <input {...control('displayName')} name="displayName" required placeholder="请输入游戏昵称" />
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
                command.current = undefined;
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
              required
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
                type="text"
                required
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                placeholder={change ? '6 位验证码' : '请输入验证码'}
              />
            </div>
            <button type="button" disabled={busy || offline || remaining > 0} onClick={send}>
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
            <span role="status">{register && active ? '验证码已发送' : ''}</span>
          )
        )}
      {mode === 'reset' && active && (
        <p role="status" className={s.returnTo}>
          若手机号已注册，短信将发至该号码。验证码 5 分钟内有效。
        </p>
      )}
      {showExpiry && (
        <p id={prefix + 'expired'} role="alert" className={s.error}>
          {expiredCode}
        </p>
      )}
      {change && !expired && (
        <p role="status" className={s.codeHint}>
          {active ? '验证码已发送，5 分钟内有效。' : '请向绑定手机获取验证码。'}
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
            <Button type="primary" htmlType="submit" disabled={busy || offline || !active || !filled}>
              确认修改
            </Button>
          </div>
        </>
      ) : (
        <button type="submit" className={s.primary} disabled={busy || offline}>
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
