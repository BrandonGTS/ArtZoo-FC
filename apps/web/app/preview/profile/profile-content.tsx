import { useLayoutEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { CollectionTabs } from '../../../components/collection-controls';
import { PublisherFactIcon } from '../../../components/activities/publisher-fact-icon';
import { WishPapers } from '../wishes/wish-board';
import PersonalActivityRow from './personal-activity-row';
import { usePersonalActivities } from '../activities/preview-activity-registrations';
import { myActivitiesPath } from '../preview-pages';
import activityStyles from '../activities/activities-preview.module.css';
import album from '../album/album-preview.module.css';
import DailyPreviewFeed from '../daily/daily-preview-feed';
import ProfilePhotos from './profile-photos';
import s from './profile-content.module.css';

const tabs = ['心愿', '活动', '日常', '照片'].map((label) => ({ key: label, label }));

export default function ProfileContent({
  visitor,
  memberId,
  embedded
}: {
  visitor: boolean;
  memberId: string;
  embedded: boolean;
}) {
  const params = useSearchParams();
  const [tab, select] = useState(() => {
    if (embedded) return '日常';
    if (params.get('tab') === 'photos') return '照片';
    // A return from My Activities applies only to the signed-in member's own page.
    if (
      !visitor &&
      typeof window !== 'undefined' &&
      typeof window.history.state?.astraProfileScroll === 'number'
    )
      return '活动';
    return '心愿';
  });
  return (
    <section className={s.content}>
      <CollectionTabs
        className={album.categories + ' ' + s.tabs}
        tabs={visitor ? tabs.filter(({ key }) => key !== '活动') : tabs}
        activeKey={tab}
        onTabChange={select}
      />
      <div hidden={tab !== '心愿'}>
        <WishPapers memberId={memberId} cardTemplate={<WishCard />} />
      </div>
      {!visitor && tab === '活动' && <Activities />}
      {tab === '日常' && (
        <div className={s.daily}>
          <DailyPreviewFeed memberId={memberId} />
        </div>
      )}
      {tab === '照片' && <ProfilePhotos memberId={memberId} />}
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
  const items = usePersonalActivities();
  const more = useRef<HTMLAnchorElement>(null);
  useLayoutEffect(() => {
    const top = window.history.state?.astraProfileScroll;
    if (typeof top !== 'number') return;
    // The directory also sets focus and scroll on mount. Restore after its layout effect.
    const frame = requestAnimationFrame(() => {
      const screen = more.current?.closest<HTMLElement>('[data-preview-page]');
      if (screen) screen.scrollTop = top;
      more.current?.focus({ preventScroll: true });
      window.history.replaceState({ ...window.history.state, astraProfileScroll: undefined }, '');
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  function rememberPosition() {
    const screen = more.current?.closest<HTMLElement>('[data-preview-page]');
    if (screen)
      window.history.replaceState({ ...window.history.state, astraProfileScroll: screen.scrollTop }, '');
  }
  if (!items.length) return <p className={s.empty}>还没有发起或报名活动</p>;
  return (
    <>
      {items.slice(0, 3).map((item) => (
        <PersonalActivityRow key={item.activity.id} item={item} />
      ))}
      {items.length > 3 && (
        <Link ref={more} className={s.more} href={myActivitiesPath} onNavigate={rememberPosition}>
          查看全部活动（{items.length}）
        </Link>
      )}
    </>
  );
}
