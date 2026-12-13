import type { ReactNode } from 'react';
import Image from 'next/image';
import { toBeijingParts } from '@artzoo/domain';
import { PublisherFactIcon } from '../../../components/activities/publisher-fact-icon';
import ActivityDetailDialog from '../activities/activity-detail-dialog';
import type { PreviewActivity } from '../activities/activities-preview-data';
import type { PersonalActivity } from '../activities/preview-activity-registrations';
import { formatPreviewDateTime } from '../preview-format';
import activityStyles from '../activities/activities-preview.module.css';
import s from './profile-content.module.css';

export default function PersonalActivityRow({
  item: { activity, registeredCount, registration, wasRegistered, withdrawn },
  setOpenId,
  className,
  past,
  children,
  onEdit
}: {
  item: PersonalActivity;
  setOpenId(id?: string): void;
  className?: string;
  past?: boolean;
  children?: ReactNode;
  onEdit?(activity: PreviewActivity): void;
}) {
  const { id, title, artwork, startsAt, location, owned, capacity, mode } = activity;
  const joined = past ? wasRegistered : Boolean(registration);
  const label = past ? (withdrawn ? '已退出' : '曾报名') : '已报名';
  const { month, day } = toBeijingParts(startsAt);
  const { time, weekday } = formatPreviewDateTime(startsAt);
  return (
    <article className={className ? s.event + ' ' + className : s.event}>
      <time className={s.date} dateTime={startsAt}>
        <span>{month}月</span>
        <b>{String(day).padStart(2, '0')}</b>
      </time>
      {artwork && <Image unoptimized className={s.art} width={120} height={80} src={artwork} alt="" />}
      <div className={s.info}>
        <div className={s.title}>
          <h3 title={title}>{title}</h3>
          {activity.canceled && past === undefined ? (
            <span>已取消</span>
          ) : (
            <>
              {owned && <span>我发起</span>}
              {joined && <span className={s.joined}>{label}</span>}
            </>
          )}
        </div>
        <div className={s.when}>
          周{weekday} {time}
          {mode === 'SERIES' && ' · 第' + activity.period.number + '期'}
          <span>
            <i className={activityStyles.participantsIcon} aria-hidden="true" />
            {registeredCount}
            {capacity != null && ' / ' + capacity} 人
          </span>
        </div>
        <div className={s.place}>
          <PublisherFactIcon kind="location" />
          <span>{location}</span>
        </div>
      </div>
      {children}
      <ActivityDetailDialog
        activity={activity}
        triggerClassName={s.open}
        onEdit={onEdit}
        onOpenChange={(open) => setOpenId(open ? id : undefined)}
      />
    </article>
  );
}
