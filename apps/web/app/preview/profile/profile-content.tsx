import { useLayoutEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { CollectionTabs } from '../../../components/collection-controls';
import { PublisherFactIcon } from '../../../components/activities/publisher-fact-icon';
import { WishPapers } from '../wishes/wish-board';
import PersonalActivityRow from './personal-activity-row';
import { usePersonalActivities } from '../activities/preview-activity-registrations';
import { myActivitiesPath } from '../preview-pages';
import activityStyles from '../activities/activities-preview.module.css';
import album from '../album/album-preview.module.css';
import profile from './profile.module.css';
import s from './profile-content.module.css';

const tabs = ['心愿', '活动'].map((label) => ({ key: label, label }));

export default function ProfileContent({ visitor, noWishes }: { visitor: boolean; noWishes?: boolean }) {
  // The return marker belongs to this history entry, not every subsequent profile visit.
  const [tab, select] = useState(() =>
    typeof window !== 'undefined' && typeof window.history.state?.astraProfileScroll === 'number'
      ? '活动'
      : '心愿'
  );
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
  const items = usePersonalActivities(openId);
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
        <PersonalActivityRow key={item.activity.id} item={item} setOpenId={setOpenId} />
      ))}
      {items.length > 3 && (
        <Link ref={more} className={s.more} href={myActivitiesPath} onNavigate={rememberPosition}>
          查看全部活动（{items.length}）
        </Link>
      )}
    </>
  );
}
