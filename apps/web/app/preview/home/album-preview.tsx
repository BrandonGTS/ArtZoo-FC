'use client';

import Image from 'next/image';
import dynamic from 'next/dynamic';
import { Button } from 'antd';
import { featuredPath, slideKey, visibleSlides } from '../album/featured';
import extra from '../album/featured-manager.module.css';
import state from '../page-state.module.css';
import Link from 'next/link';
import { openDetail } from '../list-navigation';
import { useHomeFocus, useHomeItem } from './use-home-position';
import { Icon, usePreviewAccount } from '../profile/preview-account';
import { usePreviewAlbums } from '../album/preview-albums';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import styles from './home-preview.module.css';

const FeaturedManager = dynamic(() => import('../album/featured-manager'), { ssr: false });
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

export default function AlbumPreview({ empty, covered }: { empty?: boolean; covered?: boolean }) {
  const { slides: featured, loading, error, refresh, revalidate } = usePreviewAlbums();
  const slides = useMemo(() => (empty ? [] : featured), [empty, featured]);
  const { access } = usePreviewAccount();
  const trigger = useRef<HTMLButtonElement>(null);
  const [editing, edit] = useState<string>();
  const managing = access.admin && editing === access.accountId;
  if (editing && !managing) edit(undefined);
  const keys = useMemo(() => slides.map((s) => s.key), [slides]);
  const { index: activeSlide, select } = useHomeItem('photo', keys);
  const [previous, transition] = useState<string>();
  const old = previous ? keys.indexOf(previous) : -1;
  const previousSlide = old < 0 ? null : old;
  const [failed, fail] = useState<string>();
  const currentAlbum = slides[activeSlide];
  const missing = !!currentAlbum && failed === currentAlbum.key;
  const { leaving, retry } = useHomeFocus('photo', !loading);
  function open(photo: boolean) {
    if (!currentAlbum) return;
    leaving(photo ? 'photo' : 'caption');
    openDetail(featuredPath(currentAlbum, photo));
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
    !covered &&
    !missing &&
    !managing &&
    slides.length > 1 &&
    !reduceMotion &&
    !manuallyPaused &&
    !pointerPaused &&
    !focusPaused;

  const showSlide = useCallback(
    (slide: number) => {
      if (slide === activeSlide) return;
      transition(reduceMotion ? undefined : currentAlbum?.key);
      select(slide);
    },
    [activeSlide, currentAlbum?.key, reduceMotion, select]
  );

  useEffect(() => {
    if (!canRotate) return;
    let timer: number | undefined;
    const scheduleRotation = () => {
      window.clearTimeout(timer);
      if (document.visibilityState !== 'visible') return;
      timer = window.setTimeout(() => {
        if (document.visibilityState !== 'visible') return;
        showSlide((activeSlide + 1) % slides.length);
      }, rotationInterval);
    };

    scheduleRotation();
    document.addEventListener('visibilitychange', scheduleRotation);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', scheduleRotation);
    };
  }, [activeSlide, canRotate, slides.length, showSlide]);

  return (
    <section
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
      {!currentAlbum && !empty && (error || loading) ? (
        <div className={styles.noFeatures} role="status">
          {error ? (
            <>
              <span>精选照片暂时无法显示</span>
              <Button data-home-retry="photo" disabled={loading} onClick={() => retry(refresh)}>
                重试
              </Button>
            </>
          ) : (
            '正在读取精选照片…'
          )}
        </div>
      ) : !currentAlbum ? (
        <Link data-home-photo="" className={styles.noFeatures} href="/album" prefetch={false}>
          <i className={state.mark} aria-hidden="true" />
          <span>暂无精选照片</span>
          查看公会相册 →
        </Link>
      ) : (
        <>
          {missing ? (
            <div className={styles.noFeatures + ' ' + extra.missing} role="status">
              <span>精选照片暂时无法显示</span>
              <Button data-home-retry="photo" onClick={() => retry(() => fail(undefined))}>
                重试
              </Button>
            </div>
          ) : (
            <Link
              className={styles.albumViewport + ' ' + extra.photo}
              prefetch={false}
              href={featuredPath(currentAlbum, true)}
              data-home-photo=""
              onNavigate={(event) => {
                event.preventDefault();
                open(true);
              }}
              aria-label={'查看精选照片 ' + currentAlbum.caption}
            >
              {visibleSlides(activeSlide, previousSlide, reduceMotion).map((index) => {
                const slide = slides[index];
                if (!slide) return null;
                const active = index === activeSlide;
                return (
                  <div
                    key={slide.key}
                    className={styles.albumSlide}
                    data-motion={!active ? 'out' : previousSlide === null ? undefined : 'in'}
                    role="group"
                    aria-hidden={!active}
                    aria-roledescription="幻灯片"
                    aria-label={'第 ' + (index + 1) + ' 张，共 ' + slides.length + ' 张'}
                    onAnimationEnd={active ? () => transition(undefined) : undefined}
                  >
                    <Image
                      unoptimized
                      src={slide.artwork}
                      alt=""
                      fill
                      loading="eager"
                      fetchPriority={!active ? 'low' : activeSlide === 0 ? 'high' : undefined}
                      onError={
                        active
                          ? () => {
                              fail(slide.key);
                              revalidate();
                            }
                          : undefined
                      }
                    />
                  </div>
                );
              })}
            </Link>
          )}
          <div className={styles.albumCaption + ' ' + extra.caption}>
            <Link
              href={featuredPath(currentAlbum)}
              prefetch={false}
              data-home-caption=""
              onNavigate={(event) => {
                event.preventDefault();
                open(false);
              }}
            >
              精选相册 · {currentAlbum.count} 张照片
              <h2>
                <span>{currentAlbum.name}</span>
                <span aria-hidden="true" className={styles.arrow} />
              </h2>
            </Link>
          </div>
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
                    tabIndex={slide === activeSlide ? 0 : -1}
                    onClick={() => showSlide(slide)}
                    onKeyDown={(event) => {
                      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                      const next = slideKey(event.key, slide, slides.length);
                      if (next === undefined) return;
                      event.preventDefault();
                      event.stopPropagation();
                      showSlide(next);
                      event.currentTarget.parentElement
                        ?.querySelectorAll('button')
                        [next]?.focus({ preventScroll: true });
                    }}
                  />
                ))}
              </span>
            </div>
          )}
          <span className={styles.albumStatus} aria-atomic="true" aria-live={canRotate ? 'off' : 'polite'}>
            第 {activeSlide + 1} 张，共 {slides.length} 张
          </span>
        </>
      )}
    </section>
  );
}
