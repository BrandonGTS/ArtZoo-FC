import { usePreviewActivityPlanning } from './preview-activity-planning';
import type { PreviewActivity } from './activities-preview-data';
import styles from './activities-preview.module.css';
import { previewActivityStatus } from './preview-activity-registrations';

export const activityStatusLabels: Record<ReturnType<typeof previewActivityStatus>, string> = {
  OPEN: '招募中',
  FULL: '已满员',
  REGISTRATION_CLOSED: '报名已截止',
  IN_PROGRESS: '进行中',
  TIME_ENDED: '已结束',
  CANCELLED: '已取消',
  CONTINUED: '继续举行',
  SERIES_WAITING: '待首期成团',
  SERIES_PENDING: '待系统处理',
  SERIES_READY: '待确认成团',
  SERIES_FORMED: '已成团',
  SERIES_CANCELED: '整组已取消'
};

export default function PreviewActivityStatusTag({
  activity,
  registeredCount
}: {
  activity: PreviewActivity;
  registeredCount: number;
}) {
  const { now } = usePreviewActivityPlanning();
  return (
    <span className={styles.statusTag}>
      {activityStatusLabels[previewActivityStatus(activity, registeredCount, now)]}
    </span>
  );
}
