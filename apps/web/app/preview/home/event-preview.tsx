'use client';

import { Fragment } from 'react';
import { previewActivities } from '../activities/activities-preview-data';
import ActivityCardInfo from '../activities/activity-card-info';
import ActivityDetailDialog from '../activities/activity-detail-dialog';
import { usePreviewActivityPlanning } from '../activities/preview-activity-planning';
import CardCarousel from './card-carousel';
import styles from './home-preview.module.css';

export default function EventPreview({ headingId }: { headingId: string }) {
  const { activities } = usePreviewActivityPlanning();
  const byId = new Map(activities.map((activity) => [activity.id, activity]));
  const featured = previewActivities.map((activity) => byId.get(activity.id) ?? activity);
  return (
    <CardCarousel headingId={headingId} cardName="活动卡片" slideClassName={styles.event}>
      {featured.map((activity, index) => (
        <Fragment key={activity.id}>
          <div className={styles.cardHeader}>
            <h2 id={index === 0 ? headingId : undefined} aria-hidden={index !== 0}>
              下一场活动
            </h2>
            <ActivityDetailDialog activity={activity} />
          </div>
          <div className={styles.eventDetails}>
            <ActivityCardInfo activity={activity} heading="h3" />
          </div>
        </Fragment>
      ))}
    </CardCarousel>
  );
}
