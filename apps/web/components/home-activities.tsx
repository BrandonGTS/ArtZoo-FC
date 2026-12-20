'use client';

import { beijingDateKey, toBeijingParts } from '@artzoo/domain';
import PreviewImage from '../app/preview/preview-image';
import Link from 'next/link';
import { Fragment, useCallback, useMemo, useState } from 'react';
import { useHomeFocus, useHomeItem } from '../app/preview/home/use-home-position';
import { activityLocation } from '../app/preview/activities/activities-preview-data';
import { useActivityRead } from '../app/preview/activities/activity-client';
import type { ActivityList } from '../app/preview/activities/activity-calendar';
import { usePreviewAccount } from '../app/preview/profile/preview-account';
import { PublisherFactIcon } from './activities/publisher-fact-icon';
import activityStyles from '../app/preview/activities/activities-preview.module.css';
import ActivityDetailDialog from '../app/preview/activities/activity-detail-dialog';
import CardCarousel from '../app/preview/home/card-carousel';
import { formatPreviewDateTime } from '../app/preview/preview-format';
import styles from '../app/preview/home/home-preview.module.css';

export default function EventPreview({ empty }: { empty?: boolean }) {
  const { data, error, loading, refresh } = useActivityRead<ActivityList>(
    empty ? null : 'activities/upcoming'
  );
  const items = useMemo(() => data?.items.slice(0, 3) ?? [], [data]);
  const ids = useMemo(() => items.map((item) => item.id), [items]);
  const { index: first, select } = useHomeItem('event', ids);
  const { leaving, retry } = useHomeFocus('event', !loading);
  const now = data?.now ?? 0;
  const { access } = usePreviewAccount();
  const [prepared, setPrepared] = useState(0);
  const prepareSlide = useCallback((index: number) => {
    setPrepared((current) => Math.max(current, index));
  }, []);
  if (!empty && items.length) {
    const markers = items.map((activity, i) => `显示第 ${i + 1} 场，${activity.title}`);
    return (
      <CardCarousel
        key={ids.join('/')}
        wheel
        initialSlide={first}
        onSlideChange={select}
        cardName="近期活动"
        onPrepareSlide={prepareSlide}
        slideClassName={styles.event}
        markerLabels={items.length > 1 ? markers : undefined}
      >
        {items.map((activity, index) => {
          const { date, time } = formatPreviewDateTime(activity.startsAt);
          const today = beijingDateKey(activity.startsAt) === beijingDateKey(now);
          const day = today ? (toBeijingParts(activity.startsAt).hour >= 18 ? '今晚' : '今天') : date;
          const { artwork } = activity;
          const location = activityLocation(activity, access.signed);
          return (
            <Fragment key={activity.id}>
              <div className={styles.eventArt} aria-hidden="true">
                {artwork && (index === first || index <= prepared) && (
                  <PreviewImage hasBackdrop src={artwork} alt="" fill loading="eager" />
                )}
              </div>
              <div className={styles.eventInfo}>
                <div className={styles.cardHeader}>
                  <strong>近期活动</strong>
                  <time dateTime={activity.startsAt}>{day + ' ' + time}</time>
                </div>
                <h2 title={activity.title}>{activity.title}</h2>
                <div
                  className={styles.eventDetails}
                  data-home-event={index === first ? '' : undefined}
                  onClickCapture={(event) => {
                    if (!(event.target instanceof Element) || !event.target.closest('button')) return;
                    leaving();
                  }}
                >
                  <span title={location}>
                    <PublisherFactIcon kind="location" />
                    <span>{location}</span>
                  </span>
                  <span>
                    <i className={activityStyles.participantsIcon} aria-hidden="true" />
                    {activity.registeredCount}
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
          <h2 role="status">
            {empty || data ? '暂无活动安排' : error ? '近期活动暂时无法显示' : '正在读取近期活动…'}
          </h2>
          {error && (
            <button type="button" data-home-retry="event" disabled={loading} onClick={() => retry(refresh)}>
              重试
            </button>
          )}
        </div>
        <Link href="/activities" data-home-event="" prefetch={false}>
          活动日历 <span className={styles.arrow} aria-hidden="true" />
        </Link>
      </div>
    </article>
  );
}
