'use client';

import { beijingDateKey, toBeijingParts } from '@artzoo/domain';
import PreviewImage from '../preview-image';
import Link from 'next/link';
import { Fragment, useCallback, useState } from 'react';
import { activityLocation } from '../activities/activities-preview-data';
import { usePreviewActivityPlanning } from '../activities/preview-activity-planning';
import { usePreviewAccount } from '../profile/preview-account';
import { PublisherFactIcon } from '../../../components/activities/publisher-fact-icon';
import activityStyles from '../activities/activities-preview.module.css';
import ActivityDetailDialog from '../activities/activity-detail-dialog';
import CardCarousel from './card-carousel';
import { useOpenActivities } from '../activities/preview-activity-registrations';
import { formatPreviewDateTime } from '../preview-format';
import styles from './home-preview.module.css';

export default function EventPreview({ empty }: { empty?: boolean }) {
  const { now } = usePreviewActivityPlanning();
  const { access } = usePreviewAccount();
  const [prepared, setPrepared] = useState(0);
  const prepareSlide = useCallback((index: number) => {
    setPrepared((current) => Math.max(current, index));
  }, []);
  const items = useOpenActivities().slice(0, 3);
  if (!empty && items.length) {
    const markers = items.map(({ activity }, i) => `显示第 ${i + 1} 场，${activity.title}`);
    return (
      <CardCarousel
        wheel
        cardName="近期活动"
        onPrepareSlide={prepareSlide}
        slideClassName={styles.event}
        markerLabels={items.length > 1 ? markers : undefined}
      >
        {items.map(({ activity, registeredCount }, index) => {
          const { date, time } = formatPreviewDateTime(activity.startsAt);
          const today = beijingDateKey(activity.startsAt) === beijingDateKey(now);
          const day = today ? (toBeijingParts(activity.startsAt).hour >= 18 ? '今晚' : '今天') : date;
          const { artwork } = activity;
          const location = activityLocation(activity, access.signed);
          return (
            <Fragment key={activity.id}>
              <div className={styles.eventArt} aria-hidden="true">
                {artwork && index <= prepared && (
                  <PreviewImage hasBackdrop src={artwork} alt="" fill loading="eager" />
                )}
              </div>
              <div className={styles.eventInfo}>
                <div className={styles.cardHeader}>
                  <strong>近期活动</strong>
                  <time dateTime={activity.startsAt}>{day + ' ' + time}</time>
                </div>
                <h2 title={activity.title}>{activity.title}</h2>
                <div className={styles.eventDetails}>
                  <span title={location}>
                    <PublisherFactIcon kind="location" />
                    <span>{location}</span>
                  </span>
                  <span>
                    <i className={activityStyles.participantsIcon} aria-hidden="true" />
                    {registeredCount}
                    {activity.capacity !== null && ` / ${activity.capacity}`} 人
                  </span>
                  <ActivityDetailDialog activity={activity} triggerClassName={styles.eventLink} />
                </div>
              </div>
            </Fragment>
          );
        })}
      </CardCarousel>
    );
  }
  return (
    <article className={styles.event}>
      <div className={styles.eventArt} aria-hidden="true" />
      <div className={styles.noEvent}>
        <div>
          <strong>公会活动</strong>
          <h2>暂无活动安排</h2>
        </div>
        <Link href="/activities">
          活动日历 <span className={styles.arrow} aria-hidden="true" />
        </Link>
      </div>
    </article>
  );
}
