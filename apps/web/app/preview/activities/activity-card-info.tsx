'use client';

import { PublisherFactIcon } from '../../../components/activities/publisher-fact-icon';
import { formatPreviewWeekDateTime } from '../preview-format';
import { usePreviewAccount } from '../profile/preview-account';
import {
  activityLocation,
  formatPreviewDuration,
  formatPreviewPeriod,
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
  const { access } = usePreviewAccount();
  const location = activityLocation(activity, access.signed);
  const { registeredCount } = usePreviewActivityRegistration(activity);

  return (
    <>
      <p className={styles.schedule}>
        <time dateTime={activity.startsAt}>
          {formatPreviewWeekDateTime(activity.startsAt, showStartTime)}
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
          <span className={styles.location} title={location}>
            {location}
          </span>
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
