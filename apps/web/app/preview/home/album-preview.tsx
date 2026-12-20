'use client';

import PreviewImage from '../preview-image';
import state from '../page-state.module.css';
import Link from 'next/link';
import { Icon, usePreviewAccount } from '../profile/preview-account';
import FeaturedManager from '../album/featured-manager';
import { usePreviewAlbums } from '../album/preview-albums';
import { Fragment, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import styles from './home-preview.module.css';

const rotationInterval = 4500;
const reducedMotionQuery = '(prefers-reduced-motion: reduce)';

function subscribeToReducedMotion(listener: () => void) {
  const query = window.matchMedia(reducedMotionQuery);
  query.addEventListener('change', listener);
  return () => query.removeEventListener('change', listener);
}

function revealChoice(button: HTMLButtonElement | null) {
  const strip = button?.parentElement;
  if (button && strip) strip.scrollLeft = button.offsetLeft - (strip.clientWidth - button.offsetWidth) / 2;
}

export default function AlbumPreview({ empty }: { empty?: boolean }) {
  const { slides: featured } = usePreviewAlbums();
  const slides = empty ? [] : featured;
  const { access } = usePreviewAccount();
  const trigger = useRef<HTMLButtonElement>(null);
  const [editing, edit] = useState<string>();
  const managing = access.admin && editing === access.accountId;
  if (editing && !managing) edit(undefined);
  const order = slides.map((s) => s.key).join('/');
  const [previousOrder, remember] = useState(order);
  const [{ activeSlide, previousSlide }, setSlides] = useState<{
    activeSlide: number;
    previousSlide: number | null;
  }>({ activeSlide: 0, previousSlide: null });
  if (previousOrder !== order) {
    remember(order);
    setSlides({ activeSlide: 0, previousSlide: null });
  }
  const [manuallyPaused, setManuallyPaused] = useState(false);
  const [pointerPaused, setPointerPaused] = useState(false);
  const [focusPaused, setFocusPaused] = useState(false);
  const reduceMotion = useSyncExternalStore(
    subscribeToReducedMotion,
    () => window.matchMedia(reducedMotionQuery).matches,
    () => true
  );
  const canRotate =
    !managing && slides.length > 1 && !reduceMotion && !manuallyPaused && !pointerPaused && !focusPaused;

  useEffect(() => {
    if (!canRotate) return;
    let timer: number | undefined;
    const scheduleRotation = () => {
      window.clearTimeout(timer);
      if (document.visibilityState !== 'visible') return;
      timer = window.setTimeout(() => {
        if (document.visibilityState !== 'visible') return;
        setSlides({ activeSlide: (activeSlide + 1) % slides.length, previousSlide: activeSlide });
      }, rotationInterval);
    };

    scheduleRotation();
    document.addEventListener('visibilitychange', scheduleRotation);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', scheduleRotation);
    };
  }, [activeSlide, canRotate, slides.length]);

  const currentAlbum = slides[activeSlide];

  return (
    <article
      className={styles.album}
      aria-label="相册图片"
      aria-roledescription="轮播"
      onPointerEnter={() => setPointerPaused(true)}
      onPointerLeave={() => setPointerPaused(false)}
      onFocus={() => setFocusPaused(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocusPaused(false);
      }}
    >
      {access.admin && (
        <button
          ref={trigger}
          className={styles.manageFeatures}
          type="button"
          aria-label="管理首页精选"
          aria-haspopup="dialog"
          onClick={() => edit(access.accountId)}
        >
          <Icon name="manage" />
          <span>管理精选</span>
        </button>
      )}
      {managing && (
        <FeaturedManager
          close={() => {
            edit(undefined);
            trigger.current?.focus({ preventScroll: true });
          }}
        />
      )}
      {!currentAlbum ? (
        <Link className={styles.noFeatures} href="/preview/album">
          <i className={state.mark} aria-hidden="true" />
          <span>暂无精选照片</span>
          查看公会相册 →
        </Link>
      ) : (
        <>
          <div className={styles.albumViewport}>
            <Fragment key={activeSlide}>
              {previousSlide !== null && (
                <div
                  className={styles.albumSlide}
                  style={{ backgroundImage: `url("${slides[previousSlide]?.artwork}")` }}
                  data-motion="out"
                  aria-hidden="true"
                />
              )}
              <div
                className={styles.albumSlide}
                data-motion={previousSlide === null ? undefined : 'in'}
                role="group"
                aria-roledescription="幻灯片"
                aria-label={`第 ${activeSlide + 1} 张，共 ${slides.length} 张`}
                onAnimationEnd={() =>
                  setSlides((current) =>
                    current.activeSlide === activeSlide ? { activeSlide, previousSlide: null } : current
                  )
                }
              >
                <PreviewImage
                  src={currentAlbum.artwork}
                  alt=""
                  fill
                  loading="eager"
                  fetchPriority={activeSlide === 0 ? 'high' : undefined}
                />
              </div>
            </Fragment>
          </div>
          <Link
            className={styles.albumCaption}
            href={`/preview/album?albumId=${encodeURIComponent(currentAlbum.albumId)}`}
          >
            精选相册 · {currentAlbum.count} 张照片
            <h2>
              <span>{currentAlbum.name}</span>
              <span aria-hidden="true" className={styles.arrow} />
            </h2>
          </Link>
          {slides.length > 1 && (
            <div className={styles.albumDots} role="group" aria-label="选择图片">
              {!reduceMotion && (
                <button
                  className={styles.albumPlayback}
                  type="button"
                  aria-label={manuallyPaused ? '继续轮播' : '暂停轮播'}
                  aria-pressed={manuallyPaused}
                  onClick={() => {
                    if (manuallyPaused) {
                      // An explicit restart can occur while the button is still hovered and focused.
                      setPointerPaused(false);
                      setFocusPaused(false);
                    }
                    setManuallyPaused(!manuallyPaused);
                  }}
                />
              )}
              <span className={styles.slideChoices}>
                {slides.map(({ key }, slide) => (
                  <button
                    key={key}
                    ref={slide === activeSlide ? revealChoice : undefined}
                    type="button"
                    aria-label={`显示第 ${slide + 1} 张`}
                    aria-current={slide === activeSlide ? 'true' : undefined}
                    onClick={() => {
                      setSlides((current) =>
                        current.activeSlide === slide
                          ? current
                          : { activeSlide: slide, previousSlide: reduceMotion ? null : current.activeSlide }
                      );
                    }}
                  />
                ))}
              </span>
            </div>
          )}
          <span className={styles.albumStatus} aria-atomic="true" aria-live={reduceMotion ? 'polite' : 'off'}>
            第 {activeSlide + 1} 张，共 {slides.length} 张
          </span>
        </>
      )}
    </article>
  );
}
