import { useState } from 'react';
import Image from 'next/image';
import { toBeijingParts } from '@artzoo/domain';
import { CollectionTabs } from '../../../components/collection-controls';
import { PublisherFactIcon } from '../../../components/activities/publisher-fact-icon';
import { WishPapers } from '../wishes/wish-board';
import ActivityDetailDialog from '../activities/activity-detail-dialog';
import { usePersonalActivities } from '../activities/preview-activity-registrations';
import { formatPreviewDateTime } from '../preview-format';
import activityStyles from '../activities/activities-preview.module.css';
import album from '../album/album-preview.module.css';
import profile from './profile.module.css';
import s from './profile-content.module.css';

const tabs = ['心愿', '活动'].map((label) => ({ key: label, label }));

export default function ProfileContent({ visitor, noWishes }: { visitor: boolean; noWishes?: boolean }) {
  const [tab, select] = useState('心愿');
  return (
    <section className={s.content}>
      {visitor ? (
        <div className={profile.heading}>
          <h2>心愿</h2>
        </div>
      ) : (
        <CollectionTabs
          className={album.categories + ' ' + s.tabs}
          tabs={tabs}
          activeKey={tab}
          onTabChange={select}
        />
      )}
      <div hidden={!visitor && tab !== '心愿'}>
        {noWishes ? <p className={s.empty}>还没有发布心愿</p> : <WishPapers cardTemplate={<WishCard />} />}
      </div>
      {!visitor && tab === '活动' && <Activities />}
    </section>
  );
}

function WishCard() {
  return (
    <article className={s.note}>
      <div className={s.face} data-paper-face>
        <div data-paper-ink>
          <div className={s.photo}>
            <div data-note-picture aria-hidden="true" />
            <span data-note-category />
          </div>
          <strong data-note-title />
          <p className={s.hook} data-note-hook />
          <div className={s.facts}>
            <span>
              <PublisherFactIcon kind="duration" />
              <span data-note-time />
            </span>
            <span>
              <i className={activityStyles.participantsIcon} aria-hidden="true" />
              <span data-note-interest aria-hidden="true" hidden>
                ♥
              </span>
              <span data-note-count />
            </span>
          </div>
        </div>
      </div>
      <button type="button" className={s.openWish} data-open aria-haspopup="dialog" />
    </article>
  );
}

function Activities() {
  const [openId, setOpenId] = useState<string>();
  const [all, setAll] = useState(false);
  const items = usePersonalActivities(openId);
  if (!items.length) return <p className={s.empty}>还没有发起或报名活动</p>;
  return (
    <>
      {(all ? items : items.slice(0, 3)).map(({ activity, registeredCount, registered }) => {
        const { id, title, artwork, startsAt, location, owned, capacity, mode } = activity;
        const { month, day } = toBeijingParts(startsAt);
        const { time, weekday } = formatPreviewDateTime(startsAt);
        return (
          <article className={s.event} key={id}>
            <time className={s.date} dateTime={startsAt}>
              <span>{month}月</span>
              <b>{String(day).padStart(2, '0')}</b>
            </time>
            {artwork && <Image unoptimized className={s.art} width={120} height={80} src={artwork} alt="" />}
            <div className={s.info}>
              <div className={s.title}>
                <h3 title={title}>{title}</h3>
                {activity.canceled ? (
                  <span>已取消</span>
                ) : (
                  <>
                    {owned && <span>我发起</span>}
                    {registered && <span className={s.joined}>已报名</span>}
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
            <ActivityDetailDialog
              activity={activity}
              triggerClassName={s.open}
              onOpenChange={(open) => setOpenId(open ? id : undefined)}
            />
          </article>
        );
      })}
      {items.length > 3 && (
        <button type="button" className={s.more} aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? '收起活动' : '查看全部活动（' + items.length + '）'}
        </button>
      )}
    </>
  );
}
