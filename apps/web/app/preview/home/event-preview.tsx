'use client';

import { beijingDateKey, toBeijingParts } from '@artzoo/domain';
import PreviewImage from '../preview-image';
import Link from 'next/link';
import { Fragment, useCallback, useState, useLayoutEffect, useRef } from 'react';
import { activityLocation } from '../activities/activities-preview-data';
import { useActivityRead } from '../activities/activity-client';
import type { ActivityList } from '../activities/activity-calendar';
import { usePreviewAccount } from '../profile/preview-account';
import { PublisherFactIcon } from '../../../components/activities/publisher-fact-icon';
import activityStyles from '../activities/activities-preview.module.css';
import ActivityDetailDialog from '../activities/activity-detail-dialog';
import CardCarousel from './card-carousel';
import { formatPreviewDateTime } from '../preview-format';
import styles from './home-preview.module.css';

export default function EventPreview({ empty }: { empty?: boolean }) {
  const { data, error, refresh } = useActivityRead<ActivityList>(empty ? null : 'activities/upcoming');
  const items = data?.items.slice(0, 3) ?? [];
  const [origin] = useState<{ id: string; top: number } | undefined>(() =>
    typeof window !== 'undefined' && location.pathname === '/' ? history.state?.astraHomeEvent : undefined
  );
  const trigger = useRef<HTMLDivElement>(null);
  const fallback = useRef<HTMLAnchorElement>(null);
  const first = Math.max(
    0,
    items.findIndex((item) => item.id === origin?.id)
  );
  useLayoutEffect(() => {
    if (!data || !origin || history.state?.astraHomeEvent?.id !== origin.id || location.pathname !== '/')
      return;
    const frame = requestAnimationFrame(() => {
      const button = trigger.current?.querySelector('button') ?? fallback.current;
      const screen = button?.closest<HTMLElement>('[data-preview-page="home"]');
      if (!screen || history.state?.astraHomeEvent?.id !== origin.id) return;
      screen.scrollTop = origin.top;
      button?.focus({ preventScroll: true });
      history.replaceState({ ...history.state, astraHomeEvent: undefined }, '');
    });
    return () => cancelAnimationFrame(frame);
  }, [data, origin]);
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
        wheel
        initialSlide={first}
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
                  ref={index === first ? trigger : undefined}
                  onClickCapture={(event) => {
                    if (!(event.target instanceof Element) || !event.target.closest('button')) return;
                    const screen = event.currentTarget.closest<HTMLElement>('[data-preview-page="home"]');
                    if (screen)
                      history.replaceState(
                        { ...history.state, astraHomeEvent: { id: activity.id, top: screen.scrollTop } },
                        ''
                      );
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
            <button type="button" onClick={refresh}>
              重试
            </button>
          )}
        </div>
        <Link href="/activities" ref={fallback} prefetch={false}>
          活动日历 <span className={styles.arrow} aria-hidden="true" />
        </Link>
      </div>
    </article>
  );
}
