'use client';

import { beijingDateKey, toBeijingParts } from '@artzoo/domain';
import PreviewImage from '../preview-image';
import Link from 'next/link';
import { Fragment, useCallback, useState } from 'react';
import { previewToday } from '../activities/activities-preview-data';
import { PublisherFactIcon } from '../../../components/activities/publisher-fact-icon';
import activityStyles from '../activities/activities-preview.module.css';
import ActivityDetailDialog from '../activities/activity-detail-dialog';
import CardCarousel from './card-carousel';
import { useOpenActivities } from '../activities/preview-activity-registrations';
import { formatPreviewDateTime } from '../preview-format';
import styles from './home-preview.module.css';

export default function EventPreview({ empty }: { empty: boolean }) {
  const [openId, setOpenId] = useState<string>();
  const [prepared, setPrepared] = useState(0);
  const prepareSlide = useCallback((index: number) => {
    setPrepared((current) => Math.max(current, index));
  }, []);
  const items = useOpenActivities(openId).slice(0, 3);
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
          const today = beijingDateKey(activity.startsAt) === beijingDateKey(previewToday);
          const day = today ? (toBeijingParts(activity.startsAt).hour >= 18 ? '今晚' : '今天') : date;
          const artwork =
            activity.id === 'group-photo' ? '/artzoo/preview/activities/stargazing.webp' : activity.artwork;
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
                  <span title={activity.location}>
                    <PublisherFactIcon kind="location" />
                    <span>{activity.location}</span>
                  </span>
                  <span>
                    <i className={activityStyles.participantsIcon} aria-hidden="true" />
                    {registeredCount}
                    {activity.capacity !== null && ` / ${activity.capacity}`} 人
                  </span>
                  <ActivityDetailDialog
                    activity={activity}
                    onOpenChange={(open) => setOpenId(open ? activity.id : undefined)}
                    triggerClassName={styles.eventLink}
                  />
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
        <Link href="/preview/activities">
          活动日历 <span className={styles.arrow} aria-hidden="true" />
        </Link>
      </div>
    </article>
  );
}
