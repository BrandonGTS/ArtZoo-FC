'use client';

import { activityCancellationPenalty } from '@artzoo/domain';
import { Button, ConfigProvider } from 'antd';
import { type FormEvent, type RefObject, useId, useState } from 'react';
import { artzooTheme } from '../../../components/providers';
import type { PreviewActivity } from './activities-preview-data';
import styles from './activity-detail-dialog.module.css';
import { usePreviewActivityPlanning } from './preview-activity-planning';
import { previewRegistrationTime, usePreviewActivityRegistration } from './preview-activity-registrations';

export type PreviewManagementConfirmation = 'cancel' | 'confirm' | 'continue';

export function previewManagementAvailability(activity: PreviewActivity, registeredCount: number) {
  const now = previewRegistrationTime(activity);
  const remaining = Date.parse(activity.startsAt) - now;
  const active = Boolean(activity.owned && !activity.canceled && remaining > 0);
  const managesPeriod = active && (activity.mode === 'SINGLE' || Boolean(activity.confirmed));
  return {
    edit: managesPeriod,
    reschedule:
      managesPeriod &&
      (activity.mode === 'SERIES' ||
        activity.scene === 'OFFLINE' ||
        registeredCount === 0 ||
        remaining >= 4 * 60 * 60_000),
    cancel: managesPeriod,
    continue:
      active &&
      activity.scene === 'GAME' &&
      activity.mode === 'SINGLE' &&
      !activity.continued &&
      registeredCount < activity.capacity &&
      now >= Date.parse(activity.registrationClosesAt),
    confirm:
      active &&
      activity.mode === 'SERIES' &&
      activity.period.number === 1 &&
      !activity.confirmed &&
      registeredCount === activity.capacity
  };
}

const confirmationLabels = { cancel: '确认取消活动', confirm: '确认成团', continue: '确认继续举行' };

export default function PreviewActivityManagement({
  activity,
  action,
  dialogRef,
  onClose
}: {
  activity: PreviewActivity;
  action: PreviewManagementConfirmation | null;
  dialogRef: RefObject<HTMLDialogElement | null>;
  onClose(): void;
}) {
  const titleId = useId();
  const { activities, saveActivities } = usePreviewActivityPlanning();
  const { registeredCount } = usePreviewActivityRegistration(activity);
  const [agreed, setAgreed] = useState(false);
  const series = activity.mode === 'SERIES';
  const agreementRequired = series && action === 'cancel';
  const points =
    activity.mode === 'SINGLE' && activity.scene === 'GAME'
      ? activityCancellationPenalty(
          new Date(activity.startsAt),
          new Date(previewRegistrationTime(activity)),
          registeredCount,
          activity.capacity,
          Boolean(activity.continued)
        )
      : 0;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      !action ||
      !previewManagementAvailability(activity, registeredCount)[action] ||
      (agreementRequired && !agreed)
    )
      return;
    if (action === 'cancel') {
      saveActivities([{ ...activity, canceled: true }]);
    } else if (action === 'continue' && activity.scene === 'GAME' && activity.mode === 'SINGLE') {
      saveActivities([{ ...activity, continued: true }]);
    } else if (activity.mode === 'SERIES') {
      saveActivities(
        activities.flatMap((item) =>
          item.mode === 'SERIES' && item.period.seriesId === activity.period.seriesId
            ? [{ ...item, confirmed: true }]
            : []
        )
      );
    }
    dialogRef.current?.close();
  }

  return (
    <dialog
      ref={dialogRef}
      className={styles.registrationDialog}
      aria-labelledby={titleId}
      onClose={(event) => {
        if (event.currentTarget.open) return;
        setAgreed(false);
        onClose();
      }}
    >
      <ConfigProvider theme={artzooTheme} button={{ autoInsertSpace: false }}>
        <form className={styles.registrationForm} onSubmit={submit}>
          <h2 id={titleId}>{action ? confirmationLabels[action] : ''}</h2>
          {action === 'cancel' && (
            <p>
              {series
                ? '本期取消后，其他期照常进行。'
                : points
                  ? '距开场不足 4 小时，预计记 2 点。'
                  : '本次取消不记点数。'}
            </p>
          )}
          {action === 'confirm' && <p>成团后名单将锁定，并沿用到后续各期。</p>}
          {action === 'continue' && <p>报名已截止，席位未满。确认后若取消，将按普通取消规则计点。</p>}
          {agreementRequired && (
            <label className={styles.managementAgreement}>
              <input type="checkbox" checked={agreed} onChange={(event) => setAgreed(event.target.checked)} />
              已征得全员同意
            </label>
          )}
          <div className={styles.registrationActions}>
            <button
              className={styles.cancelRegistration}
              type="button"
              onClick={() => dialogRef.current?.close()}
              autoFocus
            >
              返回
            </button>
            {action === 'cancel' ? (
              <Button
                className={styles.withdrawRegistration}
                htmlType="submit"
                type="primary"
                danger
                disabled={agreementRequired && !agreed}
              >
                确认取消
              </Button>
            ) : (
              <button className={styles.register} type="submit">
                {action === 'continue' ? '确认继续举行' : '确认成团'}
              </button>
            )}
          </div>
        </form>
      </ConfigProvider>
    </dialog>
  );
}
