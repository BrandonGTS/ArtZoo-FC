import { type RefObject, useLayoutEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { CollectionTabs } from '../../../components/collection-controls';
import { PublisherFactIcon } from '../../../components/activities/publisher-fact-icon';
import { WishPapers } from '../wishes/wish-board';
import PersonalActivityRow from './personal-activity-row';
import { usePersonalActivities } from '../my-activities/use-personal-activities';
import PersonalDetail, { PersonalState } from '../my-activities/personal-detail';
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
  const content = useRef<HTMLElement>(null);
  const [tab, select] = useState(() => {
    if (embedded) return '日常';
    // A return from My Activities applies only to the signed-in member's own page.
    if (
      !visitor &&
      typeof window !== 'undefined' &&
      typeof window.history.state?.astraProfileScroll === 'number'
    )
      return '活动';
    return params.get('tab') === 'photos' ? '照片' : '心愿';
  });
  function choose(next: string) {
    select(next);
    if (embedded) return;
    const photos = next === '照片';
    if (photos === (params.get('tab') === 'photos')) return;
    const url = new URL(location.href);
    if (photos) url.searchParams.set('tab', 'photos');
    else url.searchParams.delete('tab');
    const { astraList, astraDetail } = history.state ?? {};
    history.replaceState({ astraList, astraDetail }, '', url);
  }
  return (
    <section className={s.content} ref={content}>
      <CollectionTabs
        className={album.categories + ' ' + s.tabs}
        tabs={visitor ? tabs.filter(({ key }) => key !== '活动') : tabs}
        activeKey={tab}
        onTabChange={choose}
      />
      <div hidden={tab !== '心愿'}>
        <WishPapers memberId={memberId} cardTemplate={<WishCard />} />
      </div>
      {!visitor && tab === '活动' && <Activities container={content} embedded={embedded} />}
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

function Activities({
  container,
  embedded
}: {
  container: RefObject<HTMLElement | null>;
  embedded: boolean;
}) {
  const { list, open, close, selectedId, loading, error, refresh } = usePersonalActivities(
    container,
    embedded ? 'embedded' : 'profile'
  );
  const more = useRef<HTMLAnchorElement>(null);
  const ready = !!list || !!error;
  useLayoutEffect(() => {
    if (embedded || !ready) return;
    const top = window.history.state?.astraProfileScroll;
    if (typeof top !== 'number') return;
    // The directory also sets focus and scroll on mount. Restore after its layout effect.
    const frame = requestAnimationFrame(() => {
      const screen = container.current?.closest<HTMLElement>('[data-preview-page]');
      if (screen) screen.scrollTop = top;
      if (selectedId || window.history.state?.astraPersonal) return;
      const target =
        more.current ??
        container.current?.querySelector<HTMLElement>('[data-personal-activity],[data-activity-fallback]');
      target?.focus({ preventScroll: true });
      window.history.replaceState({ ...window.history.state, astraProfileScroll: undefined }, '');
    });
    return () => cancelAnimationFrame(frame);
  }, [container, embedded, ready, selectedId]);

  function rememberPosition() {
    const screen = more.current?.closest<HTMLElement>('[data-preview-page]');
    if (screen && !embedded)
      window.history.replaceState({ ...window.history.state, astraProfileScroll: screen.scrollTop }, '');
  }

  return (
    <>
      {!list ? (
        <div className={s.empty}>
          <PersonalState loading={loading} error={error} refresh={refresh} />
        </div>
      ) : !list.rows.length ? (
        <p className={s.empty} role="status" tabIndex={-1} data-activity-fallback="">
          还没有发起或报名活动
        </p>
      ) : (
        <>
          {list.rows.slice(0, 3).map((item) => (
            <PersonalActivityRow key={item.activity.id} item={item} open={open} />
          ))}
          {list.total > 3 && (
            <Link ref={more} className={s.more} href={myActivitiesPath} onNavigate={rememberPosition}>
              查看全部活动（{list.total}）
            </Link>
          )}
        </>
      )}
      {selectedId && <PersonalDetail key={selectedId} id={selectedId} close={close} />}
    </>
  );
}
