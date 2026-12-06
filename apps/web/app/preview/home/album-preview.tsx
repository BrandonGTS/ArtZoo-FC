'use client';

import { Fragment, useEffect, useState, useSyncExternalStore } from 'react';
import styles from './home-preview.module.css';

const slides = [0, 1, 2];
const rotationInterval = 4500;
const reducedMotionQuery = '(prefers-reduced-motion: reduce)';

function subscribeToReducedMotion(listener: () => void) {
  const query = window.matchMedia(reducedMotionQuery);
  query.addEventListener('change', listener);
  return () => query.removeEventListener('change', listener);
}

export default function AlbumPreview() {
  const [{ activeSlide, previousSlide }, setSlides] = useState<{
    activeSlide: number;
    previousSlide: number | null;
  }>({ activeSlide: 0, previousSlide: null });
  const [manuallyPaused, setManuallyPaused] = useState(false);
  const [pointerPaused, setPointerPaused] = useState(false);
  const [focusPaused, setFocusPaused] = useState(false);
  const reduceMotion = useSyncExternalStore(
    subscribeToReducedMotion,
    () => window.matchMedia(reducedMotionQuery).matches,
    () => true
  );
  const canRotate = !reduceMotion && !manuallyPaused && !pointerPaused && !focusPaused;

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
  }, [activeSlide, canRotate]);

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
      <div className={styles.albumViewport}>
        <Fragment key={activeSlide}>
          {previousSlide !== null && (
            <div
              className={styles.albumSlide}
              data-slide={previousSlide}
              data-motion="out"
              aria-hidden="true"
            />
          )}
          <div
            className={styles.albumSlide}
            data-slide={activeSlide}
            data-motion={previousSlide === null ? undefined : 'in'}
            role="group"
            aria-roledescription="幻灯片"
            aria-label={`第 ${activeSlide + 1} 张，共 ${slides.length} 张`}
            onAnimationEnd={() =>
              setSlides((current) =>
                current.activeSlide === activeSlide ? { activeSlide, previousSlide: null } : current
              )
            }
          />
        </Fragment>
      </div>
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
        {slides.map((slide) => (
          <button
            key={slide}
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
      </div>
      <span className={styles.albumStatus} aria-atomic="true" aria-live={reduceMotion ? 'polite' : 'off'}>
        第 {activeSlide + 1} 张，共 {slides.length} 张
      </span>
    </article>
  );
}
