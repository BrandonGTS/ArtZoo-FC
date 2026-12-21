'use client';

import dynamic from 'next/dynamic';
import { homeOverlay } from '../list-navigation';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  type CSSProperties,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState
} from 'react';
import {
  getPreviewPage,
  getStandalonePage,
  isPreviewOtherPage,
  type PreviewPage,
  previewPages
} from '../preview-pages';
import { useFeedbackMessage } from '../../../components/use-feedback-message';
import { canNavigate } from '../use-offline';
import { cardWheelDelta } from './card-carousel';
import styles from './home-preview.module.css';
import PreviewSidebar, { getPreviewNavControl } from './preview-sidebar';
import PreviewOtherLanding from '../other/preview-other-landing';
import { ListVisit, useListVisit } from '../list-history';
import { usePreviewAccount } from '../profile/preview-account';

const MessageDialog = dynamic(() => import('../messages/message-dialog'), { ssr: false });
const wheelThreshold = 576;
const wheelGestureGap = 240;
const hintMinimumTime = 200;
const hintIdleDelay = 1500;
const hintProgressDuration = 240;
const scrollableScreenClassName = styles.previewScreen + ' ' + styles.previewScrollbar;

function screenClassName(page: PreviewPage) {
  return page.id !== 'home' ? scrollableScreenClassName : styles.previewScreen;
}

type PreviewNavigationProps = {
  children: ReactNode;
  placeholder: ReactNode;
  pagePreviews: Partial<Record<PreviewPage['id'], ReactNode>>;
};
type Presentation = {
  page: PreviewPage;
  hint: PreviewPage | null;
  revealed: boolean;
  destination: PreviewPage | null;
};

export default function PreviewNavigation({ children, placeholder, pagePreviews }: PreviewNavigationProps) {
  const pathname = usePathname();
  const notice = useSearchParams().get('notice');
  const router = useRouter();
  const { notify, contextHolder } = useFeedbackMessage();
  const page = getPreviewPage(homeOverlay(pathname) ? '/' : pathname) ?? previewPages[0];
  const pageIndex = previewPages.indexOf(page);
  const standalone = getStandalonePage(pathname);
  const { viewer, admin, accountId } = usePreviewAccount().access;
  const detail = Boolean(standalone) || pathname !== page.href;
  const active = standalone?.id ?? page.id;
  const rootRef = useRef<HTMLDivElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const highlightRef = useRef<HTMLSpanElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const screenRef = useRef<HTMLDivElement>(null);
  const visit = useListVisit(standalone ? pathname : page.href, accountId, screenRef);
  const incomingRef = useRef<HTMLDivElement>(null);
  const navigation = useRef<{
    destination: PreviewPage;
    rollback: number;
  } | null>(null);
  const wheel = useRef({
    target: null as PreviewPage | null,
    revealedAt: 0,
    distance: 0,
    rewinding: false,
    lastWheelAt: -Infinity,
    scrollOnly: false
  });
  const hintTimer = useRef<number | undefined>(undefined);
  const [presentation, setPresentation] = useState<Presentation>({
    page,
    hint: null,
    revealed: false,
    destination: null
  });

  // Clear the transient presentation before painting a different URL, including history navigation.
  if (presentation.page !== page) {
    setPresentation({ page, hint: null, revealed: false, destination: null });
  }

  // A fresh document can match :focus-visible on an automatic dialog focus.
  // Enable its normal outline before the first keyboard event reaches the dialog.
  useEffect(() => {
    const root = document.documentElement;
    const key = (event: KeyboardEvent) => {
      if (!event.isComposing && !event.metaKey && !event.ctrlKey && !event.altKey)
        root.setAttribute('data-astra-keyboard', '');
    };
    const pointer = () => root.removeAttribute('data-astra-keyboard');
    document.addEventListener('keydown', key, true);
    document.addEventListener('pointerdown', pointer, true);
    return () => {
      document.removeEventListener('keydown', key, true);
      document.removeEventListener('pointerdown', pointer, true);
      pointer();
    };
  }, []);

  const closeHint = useCallback(() => {
    window.clearTimeout(hintTimer.current);
    if (navigation.current) return;
    const progress = wheel.current;
    if (!progress.target && !progress.rewinding) return;
    progress.target = null;
    progress.distance = 0;
    progress.rewinding = false;
    rootRef.current?.style.removeProperty('--wheel-progress');
    setPresentation((current) => ({ ...current, revealed: false }));
  }, []);

  const moveTo = useCallback(
    (destination: PreviewPage) => {
      if (navigation.current) return;
      if (!canNavigate(notify)) return closeHint();
      const screen = screenRef.current;
      if (destination === page) {
        closeHint();
        if (detail) router.push(destination.href, { scroll: false });
        screen?.scrollTo({ top: 0 });
        return;
      }

      window.clearTimeout(hintTimer.current);
      if (screen?.contains(document.activeElement)) {
        getPreviewNavControl(navRef.current, destination)?.focus({ preventScroll: true });
      }

      const rollback = window.setTimeout(() => {
        notify('warning', '未能打开「' + destination.label + '」，请重试。');
        navigation.current = null;
        closeHint();
        setPresentation((current) => ({ ...current, destination: null }));
      }, 8000);
      navigation.current = { destination, rollback };
      setPresentation((current) => ({ ...current, destination }));
    },
    [closeHint, detail, page, router, notify]
  );

  const next = presentation.destination;
  const edge = presentation.hint && previewPages.indexOf(presentation.hint) < pageIndex ? 'top' : 'bottom';
  const hintVisible = presentation.revealed && !next;

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    const screen = screenRef.current;
    const incoming = incomingRef.current;
    if (!next || !viewport || !screen || !incoming) return;

    const finish = () => {
      if (navigation.current?.destination === next) {
        if (!canNavigate(notify)) {
          window.clearTimeout(navigation.current.rollback);
          navigation.current = null;
          setPresentation((current) => ({ ...current, destination: null, revealed: false }));
          return;
        }
        router.push(next.href, { scroll: false });
      }
    };
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || !incoming.animate) {
      finish();
      return;
    }

    const travel = previewPages.indexOf(next) < pageIndex ? -viewport.clientHeight : viewport.clientHeight;
    const offset = screen.getBoundingClientRect().top - viewport.getBoundingClientRect().top;
    const options = { duration: 620, easing: 'cubic-bezier(0.45, 0, 0.2, 1)', fill: 'both' } as const;
    const translate = (y: number) => ({ transform: 'translateY(' + y + 'px)' });
    const enter = incoming.animate([translate(offset + travel), translate(0)], options);
    const animations = [screen.animate([translate(offset), translate(-travel)], options), enter];

    const nav = navRef.current;
    const highlight = highlightRef.current;
    const activeControl = getPreviewNavControl(nav, page);
    const nextControl = getPreviewNavControl(nav, next);
    if (nav && highlight && activeControl && nextControl && activeControl !== nextControl) {
      const navTop = nav.getBoundingClientRect().top - nav.scrollTop;
      animations.push(
        highlight.animate(
          [
            translate(highlight.getBoundingClientRect().top - navTop),
            translate(nextControl.getBoundingClientRect().top - navTop)
          ],
          options
        ),
        activeControl.animate([{ color: 'var(--ink)' }, { color: 'var(--cream)' }], options),
        nextControl.animate([{ color: 'var(--cream)' }, { color: 'var(--ink)' }], options)
      );
    }

    void enter.finished.then(finish, () => {});
    return () => {
      for (const animation of animations) animation.cancel();
    };
  }, [next, page, pageIndex, router, notify]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const ownerDocument = root.ownerDocument;
    const progress = wheel.current;

    const rewindHint = () => {
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        closeHint();
        return;
      }

      progress.target = null;
      progress.distance = 0;
      progress.rewinding = true;
      root.style.removeProperty('--wheel-progress');
      hintTimer.current = window.setTimeout(closeHint, hintProgressDuration);
    };

    const handleWheel = (event: WheelEvent) => {
      const screen = screenRef.current;
      if (!screen || event.ctrlKey) return;
      const target = event.target instanceof Node ? event.target : null;
      const element = target instanceof Element ? target : target?.parentElement;
      const cards = cardWheelDelta(event) !== 0;
      // Detail pages still have local wheel controls, but never turn the whole page.
      if (cards && event.cancelable) event.preventDefault();
      if (detail || event.shiftKey) return;
      if (
        cards ||
        screen.querySelector('[aria-haspopup="menu"][aria-expanded="true"]') ||
        screen.querySelector('[data-pause-page-wheel]:not([hidden])')
      ) {
        closeHint();
        progress.scrollOnly = true;
        progress.lastWheelAt = event.timeStamp;
        return;
      }
      const scrollableNav = element?.closest('[data-preview-nav-scroll]');
      if (
        (scrollableNav && scrollableNav.scrollHeight > scrollableNav.clientHeight + 1) ||
        element?.closest('dialog:modal, [role="dialog"], [role="menu"], .ant-modal-root, textarea, select')
      )
        return;
      const mode = event.deltaMode;
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;

      if (event.timeStamp - progress.lastWheelAt >= wheelGestureGap) progress.scrollOnly = false;
      progress.lastWheelAt = event.timeStamp;
      if (navigation.current) {
        progress.scrollOnly = true;
        if (event.cancelable) event.preventDefault();
        return;
      }

      const direction = Math.sign(event.deltaY);
      const maximum = screen.scrollHeight - screen.clientHeight;
      const toEdge = Math.max(0, direction > 0 ? maximum - screen.scrollTop : screen.scrollTop);
      // A gesture that scrolls content stays with that content when it reaches the edge.
      if (toEdge > 1) progress.scrollOnly = true;

      const destination = previewPages[pageIndex + direction];
      const unit =
        mode === WheelEvent.DOM_DELTA_LINE
          ? 16
          : mode === WheelEvent.DOM_DELTA_PAGE
            ? screen.clientHeight
            : 1;
      const distance = Math.abs(event.deltaY) * unit;
      if (
        progress.scrollOnly ||
        !destination ||
        distance <= toEdge ||
        (progress.target && progress.target !== destination)
      ) {
        closeHint();
        // A wheel over the fixed sidebar still scrolls the active page.
        if (!screen.contains(target)) {
          if (event.cancelable) event.preventDefault();
          screen.scrollBy({ top: direction * distance });
        }
        return;
      }

      // Some wheel events cannot be cancelled, but they can still advance a turn at the edge.
      if (event.cancelable) event.preventDefault();
      if (toEdge > 0) screen.scrollBy({ top: direction * toEdge });
      progress.distance = Math.min(wheelThreshold, progress.distance + distance - toEdge);
      root.style.setProperty('--wheel-progress', String(progress.distance / wheelThreshold));
      window.clearTimeout(hintTimer.current);
      hintTimer.current = window.setTimeout(rewindHint, hintIdleDelay);
      const now = performance.now();
      if (!progress.target) {
        progress.target = destination;
        progress.revealedAt = now;
        progress.rewinding = false;
        setPresentation((current) => ({ ...current, hint: destination, revealed: true }));
        return;
      }
      if (progress.distance >= wheelThreshold && now - progress.revealedAt >= hintMinimumTime) {
        // Carry the gesture across navigation to keep its inertia from turning another page.
        progress.scrollOnly = true;
        moveTo(destination);
      }
    };

    ownerDocument.addEventListener('wheel', handleWheel, { capture: true, passive: false });
    return () => {
      ownerDocument.removeEventListener('wheel', handleWheel, true);
      if (navigation.current) window.clearTimeout(navigation.current.rollback);
      navigation.current = null;
      progress.target = null;
      progress.distance = 0;
      progress.rewinding = false;
      window.clearTimeout(hintTimer.current);
      root.style.removeProperty('--wheel-progress');
    };
  }, [closeHint, detail, moveTo, pageIndex]);

  return (
    <div
      className={styles.preview}
      ref={rootRef}
      onClickCapture={(event) => {
        if (
          event.target instanceof Element &&
          event.target.closest('a[href^="/"]:not([data-home-card-link])') &&
          !canNavigate(notify)
        )
          event.preventDefault();
      }}
      data-active-page={active}
      style={
        {
          '--wheel-progress-duration': hintProgressDuration + 'ms'
        } as CSSProperties
      }
      data-peeking={presentation.revealed ? edge : undefined}
    >
      {contextHolder}
      <a className={styles.skipLink} href="#astra-content">
        跳至正文
      </a>
      <PreviewSidebar
        page={standalone ? undefined : page}
        navRef={navRef}
        highlightRef={highlightRef}
        onNavigate={standalone ? (target) => router.push(target.href) : moveTo}
      />

      <div
        className={styles.previewViewport}
        ref={viewportRef}
        role={isPreviewOtherPage(page) ? undefined : 'main'}
      >
        <div className={styles.scrollHint} data-edge={edge} role="status">
          <div
            className={styles.scrollHintContent}
            data-visible={hintVisible ? '' : undefined}
            aria-hidden={!hintVisible}
          >
            <span className={styles.scrollHintLabel}>
              <span className={styles.scrollHintDirection} aria-hidden="true">
                {edge === 'bottom' ? '↓' : '↑'}
              </span>
              {presentation.hint &&
                (edge === 'bottom' ? '再向下滚动，切换到' : '再向上滚动，返回') + presentation.hint.label}
            </span>
            <span className={styles.scrollHintProgress} aria-hidden="true" />
          </div>
        </div>
        <section
          key={standalone ? pathname + viewer + admin : page.id}
          id="astra-content"
          ref={screenRef}
          className={standalone ? scrollableScreenClassName : screenClassName(page)}
          data-preview-page={active}
          data-peek={presentation.revealed ? edge : undefined}
          inert={Boolean(next)}
          aria-label={standalone?.label ?? page.label}
          tabIndex={0}
          onScroll={(event) => {
            const target = wheel.current.target;
            if (!target) return;

            const screen = event.currentTarget;
            const distance =
              previewPages.indexOf(target) > pageIndex
                ? screen.scrollHeight - screen.clientHeight - screen.scrollTop
                : screen.scrollTop;
            if (distance > 1) closeHint();
          }}
        >
          <ListVisit.Provider value={visit}>{children}</ListVisit.Provider>
          {notice && viewer !== 'anonymous' && <MessageDialog key={accountId + notice} notice={notice} />}
        </section>
        {next && (
          <div className={screenClassName(next)} data-incoming={next.id} ref={incomingRef} inert>
            {pagePreviews[next.id] ??
              (isPreviewOtherPage(next) ? <PreviewOtherLanding page={next} /> : placeholder)}
          </div>
        )}
      </div>
    </div>
  );
}
