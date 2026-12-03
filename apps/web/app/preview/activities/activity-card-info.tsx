'use client';

import { toBeijingParts } from '@artzoo/domain';
import { PublisherFactIcon } from '../../../components/activities/publisher-fact-icon';
import {
  formatPreviewDuration,
  formatPreviewPeriod,
  previewWeekdays,
  type PreviewActivity
} from './activities-preview-data';
import styles from './activities-preview.module.css';
import PreviewActivityStatusTag from './preview-activity-status-tag';
import { usePreviewActivityRegistration } from './preview-activity-registrations';
import PreviewActivityTypeTag from './preview-activity-type-tag';

export default function ActivityCardInfo({
  activity,
  heading: Heading = 'h2',
  showStartTime = true,
  showPeriod = true,
  showStatus = false
}: {
  activity: PreviewActivity;
  heading?: 'h2' | 'h3';
  showStartTime?: boolean;
  showPeriod?: boolean;
  showStatus?: boolean;
}) {
  const date = toBeijingParts(activity.startsAt);
  const { registeredCount } = usePreviewActivityRegistration(activity);

  return (
    <>
      <p className={styles.schedule}>
        <time dateTime={activity.startsAt}>
          {date.month} 月 {date.day} 日 / 周{previewWeekdays[(date.weekday + 6) % 7]} /{' '}
          {showStartTime
            ? `${String(date.hour).padStart(2, '0')}:${String(date.minute).padStart(2, '0')}`
            : '--:--'}
        </time>
      </p>
      <Heading className={styles.activityTitle} title={activity.title}>
        {activity.title}
      </Heading>
      <ul className={styles.activityFacts} aria-label="活动信息" role="list">
        <li>
          <PublisherFactIcon kind="period" />
          <span className={styles.activityType}>
            <PreviewActivityTypeTag mode={activity.mode} scene={activity.scene} />
            {showPeriod && activity.mode === 'SERIES' && <span>{formatPreviewPeriod(activity.period)}</span>}
          </span>
        </li>
        <li>
          <PublisherFactIcon kind="duty" />
          <span>{activity.location}</span>
        </li>
        <li>
          <PublisherFactIcon kind="duration" />
          <span>
            {activity.durationMinutes > 0 ? formatPreviewDuration(activity.durationMinutes) : '待选时长'}
          </span>
        </li>
        <li>
          <span className={styles.participantsIcon} aria-hidden="true" />
          <span className={styles.activityType}>
            {activity.canceled
              ? !showStatus && '已取消'
              : activity.capacity === null
                ? `${registeredCount} 人已报名 · 不限人数`
                : `${registeredCount} / ${activity.capacity} 人`}
            {showStatus && <PreviewActivityStatusTag activity={activity} registeredCount={registeredCount} />}
          </span>
        </li>
      </ul>
    </>
  );
}
