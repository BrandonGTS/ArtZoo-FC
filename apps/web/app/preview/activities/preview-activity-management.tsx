'use client';

import { useId, useState } from 'react';
import type { PreviewActivity } from './activities-preview-data';
import styles from './activity-detail-dialog.module.css';
import { previewManagementAvailability } from './activity-session';
import { usePreviewActivityPlanning } from './preview-activity-planning';
import { ActivityConfirmation } from './activity-confirmation';

export type PreviewManagementConfirmation = 'cancel' | 'confirm' | 'continue';
const confirmationLabels = { cancel: '确认取消活动', confirm: '确认成团', continue: '确认继续举行' };

export default function PreviewActivityManagement({
  activity,
  action,
  onClose
}: {
  activity: PreviewActivity;
  action: PreviewManagementConfirmation;
  onClose(): void;
}) {
  const { now } = usePreviewActivityPlanning();
  const [agreed, setAgreed] = useState(false);
  const allowed = previewManagementAvailability(activity, activity.registeredCount, now)[action];
  const agreementRequired = activity.mode === 'SERIES' && action === 'cancel';
  return (
    <ActivityConfirmation
      id={useId()}
      activity={activity}
      action={action}
      title={agreementRequired ? '确认取消第 ' + activity.period.number + ' 期' : confirmationLabels[action]}
      agreed={agreementRequired && agreed}
      conflict={allowed ? undefined : '当前活动状态已变化，请返回活动查看。'}
      onClose={onClose}
    >
      {action === 'confirm' && activity.mode === 'SERIES' && (
        <p>共 {activity.period.total} 期。成团后各期沿用首期名单和席位，成员不能再退出或换位。</p>
      )}
      {action === 'continue' && <p>报名已截止，席位未满。确认后，活动仍将按时举行。</p>}
      {agreementRequired && (
        <label className={styles.managementAgreement}>
          <input
            type="checkbox"
            required
            checked={agreed}
            onChange={(event) => setAgreed(event.target.checked)}
          />
          已征得全员同意
        </label>
      )}
    </ActivityConfirmation>
  );
}
