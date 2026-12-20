'use client';
import { Button, ConfigProvider } from 'antd';
import { useState, useRef, useLayoutEffect, useEffect, type FormEvent, type ReactNode } from 'react';
import { artzooTheme } from '../../../components/astra-theme';
import { useInbox, usePreviewAccount } from '../profile/preview-account';
import { useOffline } from '../use-offline';
import { errorDetail } from '../client';
import { activityChanged, useActivityRead } from './activity-client';
import type { PreviewActivity, PreviewRegistration } from './activities-preview-data';
import {
  changedAction,
  effectMatches,
  nextEffectRefresh,
  registrationWriter,
  type ActivityAction,
  type ActivityEffect
} from './activity-registration';
import styles from './activity-detail-dialog.module.css';

const confirm = {
  register: '确认报名',
  move: '确认换位',
  withdraw: '确认退出报名',
  continue: '确认继续举行',
  cancel: '确认取消',
  confirm: '确认成团'
};
const stale = '活动或名单已变化，请返回活动重新确认。';

export function ActivityConfirmation({
  activity,
  action,
  id,
  title,
  children,
  choice,
  agreed,
  conflict,
  disabled,
  onClose
}: {
  activity: PreviewActivity;
  action: ActivityAction | 'view';
  id: string;
  title: string;
  children?: ReactNode;
  choice?: PreviewRegistration;
  agreed?: boolean;
  conflict?: string;
  disabled?: boolean;
  onClose(accepted: boolean): void;
}) {
  const { access } = usePreviewAccount();
  const inbox = useInbox();
  const offline = useOffline();
  const [original] = useState(activity);
  const [save] = useState(() => registrationWriter(access.accountId));
  const dialog = useRef<HTMLDialogElement>(null);
  const active = useRef<AbortController>(undefined);
  const accepted = useRef(false);
  const [busy, mark] = useState(false);
  const [failure, fail] = useState('');
  const preview = action === 'withdraw' || action === 'cancel';
  const write = action === 'view' ? undefined : action;
  const cancelPeriod = action === 'cancel' && activity.mode === 'SERIES';
  const estimate = useActivityRead<ActivityEffect>(
    preview ? 'activities/effect?id=' + encodeURIComponent(activity.id) + '&action=' + action : null,
    0
  );
  const effect = estimate.data;
  const { refresh: readEstimate } = estimate;
  useEffect(() => {
    if (!effect || estimate.loading) return;
    const now = Date.now();
    const next = nextEffectRefresh(activity, action, now);
    if (!next || next - now > 2147483647) return;
    const timer = window.setTimeout(readEstimate, next - now);
    return () => window.clearTimeout(timer);
  }, [activity, action, effect, estimate.loading, readEstimate]);
  const changed =
    write &&
    (changedAction(original, activity, write) ||
      (preview && !estimate.loading && !estimate.error && !effectMatches(activity, write, effect)));
  const warning =
    write && offline ? '网络已断开，请联网后再确认。' : conflict || (changed ? stale : undefined);
  const blocked =
    busy ||
    disabled ||
    !!warning ||
    !write ||
    estimate.loading ||
    !!estimate.error ||
    (cancelPeriod && agreed !== true);
  const danger = action === 'cancel' || action === 'withdraw';
  const back =
    action === 'view'
      ? '关闭'
      : warning || action === 'cancel' || action === 'continue' || action === 'confirm'
        ? '返回活动'
        : '取消';
  const refresh = () => window.dispatchEvent(new Event(activityChanged));

  useLayoutEffect(() => {
    const current = dialog.current;
    current?.showModal();
    return () => {
      active.current?.abort();
      current?.close();
    };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (blocked || active.current || !write || !access.signed) return;
    const controller = new AbortController();
    active.current = controller;
    mark(true);
    fail('');
    try {
      await save(access.accountId, activity, write, choice, effect, agreed);
      if (controller.signal.aborted) return;
      accepted.current = true;
      dialog.current?.close();
      refresh();
      inbox.refresh();
    } catch (cause) {
      if (controller.signal.aborted) return;
      const { code, message } = errorDetail(cause);
      fail(message);
      if (['CONFLICT', 'NOT_FOUND', 'VALIDATION_ERROR', 'FORBIDDEN', 'SESSION_CHANGED'].includes(code))
        refresh();
    } finally {
      if (!controller.signal.aborted) mark(false);
      active.current = undefined;
    }
  }

  return (
    <dialog
      className={styles.registrationDialog}
      ref={dialog}
      id={id}
      aria-labelledby={id + '-title'}
      onCancel={(event) => {
        if (active.current) event.preventDefault();
      }}
      onClose={(event) => {
        if (!event.currentTarget.open) {
          if (changed && !accepted.current) refresh();
          onClose(accepted.current);
        }
      }}
    >
      <ConfigProvider theme={artzooTheme} button={{ autoInsertSpace: false }}>
        <form
          className={styles.registrationForm}
          onSubmit={submit}
          aria-busy={busy}
          onClickCapture={(event) => {
            if (active.current) event.stopPropagation();
          }}
        >
          <h2 id={id + '-title'}>{title}</h2>
          {children}
          {preview &&
            !warning &&
            (estimate.loading ? (
              <p role="status">正在确认本次操作的影响…</p>
            ) : estimate.error ? (
              <p role="alert">
                {estimate.error} <Button onClick={refresh}>重试</Button>
              </p>
            ) : (
              effect && (
                <p role="status">
                  {action === 'withdraw'
                    ? '退出后将释放你的名额。'
                    : cancelPeriod
                      ? '取消后仅本期报名失效，不影响其他期次。'
                      : '取消后所有报名将失效。'}
                  {'预计记 ' + effect.points + ' 点。'}
                </p>
              )
            ))}
          {warning || failure ? <p role="alert">{warning || failure}</p> : null}
          <div className={styles.registrationActions}>
            <button
              type="button"
              className={styles.cancelRegistration}
              disabled={busy}
              onClick={() => dialog.current?.close()}
              autoFocus
            >
              {back}
            </button>
            {action !== 'view' &&
              (danger ? (
                <Button
                  className={styles.withdrawRegistration}
                  type="primary"
                  htmlType="submit"
                  danger
                  disabled={blocked}
                >
                  {busy ? '正在提交…' : cancelPeriod ? '确认取消本期' : confirm[action]}
                </Button>
              ) : (
                <button className={styles.register} type="submit" disabled={blocked}>
                  {busy ? '正在提交…' : confirm[action]}
                </button>
              ))}
          </div>
        </form>
      </ConfigProvider>
    </dialog>
  );
}
