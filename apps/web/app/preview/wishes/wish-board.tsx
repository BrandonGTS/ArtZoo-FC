'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { closeDetail, openDetail } from '../list-navigation';
import WishActivityDialog from './wish-activity-dialog';
import { usePreviewIdentity } from '../profile/preview-identity';
import { CursorPagination } from '../../../components/collection-controls';
import { mountPapers, type PaperViewState } from './wish-papers-view';
import WishNotice from './wish-notice';
import { useRefreshFrame } from '../use-list-transition';
import { usePreviewAccount } from '../profile/preview-account';
import { AuthorProfiles } from '../members/author-avatar';
import { ConfigProvider } from 'antd';
import { createPortal, flushSync } from 'react-dom';
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactElement
} from 'react';
import { artzooTheme } from '../../../components/astra-theme';
import home from '../home/home-preview.module.css';
import PreviewHeader from '../preview-header';
import WishComposer, { WishEdit } from './wish-composer';
import WishDetail from './wish-detail';
import type { Wish } from './wish-session';
import styles from './wish-board.module.css';

function Planks() {
  return (
    <div className="wb-board-wood" aria-hidden="true">
      {Array.from({ length: 7 }, (_, i) => (
        <span key={i} />
      ))}
    </div>
  );
}

type BoardPage = { announcement: string; title: string };

export default function WishBoard(page: BoardPage) {
  return <WishPapers page={page} />;
}

type PaperView =
  | { page: BoardPage; cardTemplate?: never; memberId?: never }
  | { page?: never; cardTemplate: ReactElement; memberId: string };

export function WishPapers(props: PaperView) {
  const { access } = usePreviewAccount();
  if (!props.page && (!access.signed || !props.memberId)) return null;
  return (
    <AuthorProfiles
      displayed={props.memberId}
      key={props.page ? 'board' : access.accountId + ':' + props.memberId}
    >
      <Papers {...props} />
    </AuthorProfiles>
  );
}
function Papers({ page, cardTemplate, memberId }: PaperView) {
  const { access } = usePreviewAccount();
  const path = usePathname();
  const params = useSearchParams();
  const onBoard = !!page;
  const { ready } = usePreviewIdentity();
  const [, , deepLink, action] = onBoard && path.startsWith('/wishes/') ? path.split('/') : [];
  const replyId = params.get('commentId') ?? undefined;
  const viewer = access.accountId;
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const overlay = useRef<HTMLDivElement>(null);
  const controller = useRef<ReturnType<typeof mountPapers> | null>(null);
  const [active, select] = useState<{ id: string; closing?: boolean }>();
  const selected = active?.closing ? undefined : active?.id;
  const noticeId =
    deepLink && !action && deepLink !== 'new' && deepLink !== active?.id ? deepLink : undefined;
  if (active?.closing && deepLink !== active.id) select(undefined);
  const [view, setView] = useState<PaperViewState>({ loading: true, page: 1, count: 0, more: false });
  const { holding: refreshingEmpty } = useRefreshFrame(
    memberId && !view.loading && !view.error && !view.count ? true : undefined,
    !!memberId && view.loading && !view.count
  );
  const editorId = useId();
  const updateCard = useCallback(
    (next: Wish | null) => {
      if (selected) controller.current?.change(selected, next);
    },
    [selected]
  );
  const updateNotice = useCallback(
    (next: Wish | null) => {
      if (deepLink) controller.current?.change(deepLink, next);
    },
    [deepLink]
  );
  useLayoutEffect(() => {
    if (!root) return;
    const depth = history.state?.astraAuthors?.length ?? 0;
    let removedUnderProfile: string | undefined;
    const board = mountPapers(root, {
      overlay: overlay.current,
      memberId,
      update: setView,
      onCancel: () => {
        if (location.pathname === '/wishes/new') closeDetail('/wishes');
      },
      showDetail: (next, previous) => {
        if (next) {
          flushSync(() => select({ id: next.id }));
          if (onBoard && location.pathname === '/wishes')
            openDetail('/wishes/' + encodeURIComponent(next.id));
          if (memberId && history.state?.astraProfileWish?.key !== editorId)
            history.pushState(
              { astraAuthors: history.state?.astraAuthors, astraProfileWish: { key: editorId, id: next.id } },
              '',
              location.href
            );
        } else if (onBoard && previous && location.pathname === '/wishes/' + previous) {
          select({ id: previous, closing: true });
          if (history.state?.astraAuthors?.length) removedUnderProfile = previous;
          else closeDetail('/wishes');
        } else {
          select(undefined);
          if (memberId && history.state?.astraProfileWish?.key === editorId) history.back();
        }
      }
    });
    controller.current = board;
    function followProfile() {
      if ((history.state?.astraAuthors?.length ?? 0) > depth) return;
      if (onBoard) {
        if (removedUnderProfile && location.pathname === '/wishes/' + removedUnderProfile)
          closeDetail('/wishes');
        removedUnderProfile = undefined;
        return;
      }
      const record = history.state?.astraProfileWish;
      if (record?.key === editorId) board.reopen(record.id);
      else void board.closeDetail();
    }
    window.addEventListener('popstate', followProfile);
    return () => {
      window.removeEventListener('popstate', followProfile);
      controller.current = null;
      board.dispose();
    };
  }, [root, onBoard, memberId, editorId]);
  // AccountScope remounts on loss of access. Local guest sign-in keeps the open paper in place.
  useEffect(() => {
    if (!ready || !root) return;
    const container = memberId && root.parentElement;
    if (!container) return controller.current?.refresh();
    const visible = () => {
      if (!container.hidden) controller.current?.refresh();
    };
    const observer = new MutationObserver(visible);
    observer.observe(container, { attributes: true, attributeFilter: ['hidden'] });
    visible();
    return () => observer.disconnect();
  }, [root, ready, viewer, memberId]);
  const followPath = useEffectEvent(() => {
    if (!onBoard || !root) return;
    if (path === '/wishes/new' && access.canPublishWish) controller.current?.openComposer();
    if (path !== '/wishes/new') void controller.current?.cancelComposer();
    if (selected && deepLink !== selected) void controller.current?.closeDetail();
    if (!deepLink) controller.current?.measure();
  });
  useEffect(() => {
    followPath();
  }, [path, onBoard, root, viewer, access.canPublishWish]);

  const ink = { '--wb-red-ink': artzooTheme.token?.colorError } as CSSProperties;
  const papers = (
    <div
      className={page ? 'wb-papers' : styles.cards}
      data-papers
      aria-busy={view.loading}
      data-covered={noticeId || action ? 'true' : undefined}
    >
      {(!view.count || view.error) && (
        <p
          className="wb-empty"
          role="status"
          style={
            view.error && page
              ? { position: 'relative', zIndex: 'calc(var(--wb-front-layer, 0) + 1)' }
              : undefined
          }
        >
          {view.error ||
            (view.loading && !refreshingEmpty ? '正在读取心愿…' : page ? '还没有人贴上心愿。' : '暂无心愿')}
          {view.error && (
            <button type="button" onClick={() => controller.current?.retry()}>
              重试
            </button>
          )}
        </p>
      )}
    </div>
  );
  const detail = (
    <>
      <div className="wb-detail-layer" data-detail-layer data-pause-page-wheel hidden>
        <section
          className="wb-sheet"
          data-detail
          role="dialog"
          aria-modal="true"
          tabIndex={-1}
          aria-label="心愿详情"
        >
          <div className="wb-detail-scroll" data-detail-scroll>
            <div data-detail-content>
              {selected && (
                <WishDetail
                  key={selected}
                  id={selected}
                  replyId={onBoard ? replyId : undefined}
                  backLabel={page ? '返回心愿板' : '返回个人主页'}
                  onChange={updateCard}
                  onClose={() => void controller.current?.closeDetail()}
                />
              )}
            </div>
          </div>
          <div className="wb-detail-rail" data-detail-rail aria-hidden="true" tabIndex={-1} hidden>
            <div />
          </div>
        </section>
      </div>
      <div className="wb-flight" data-flight aria-hidden="true" inert hidden />
    </>
  );
  return (
    <ConfigProvider theme={artzooTheme} button={{ autoInsertSpace: false }}>
      <div ref={setRoot} className={page ? styles.root : styles.root + ' ' + styles.profile}>
        {page ? (
          <>
            <div className={styles.heading}>
              <PreviewHeader announcement={page.announcement} />
            </div>
            <div className="wb-board-frame">
              <h1 className={styles.sign}>
                <span>{page.title}</span>
              </h1>
              <div
                className="wb-board"
                style={ink}
                data-board
                role="region"
                tabIndex={0}
                aria-label="公会心愿板"
              >
                <Planks />
                {papers}
                <div className={styles.boardActions} data-board-actions>
                  <button
                    type="button"
                    className={styles.boardAction}
                    data-shuffle
                    disabled={view.count < 2 && !view.more}
                    aria-disabled={view.loading || undefined}
                  >
                    <span className={styles.cardsIcon} aria-hidden="true" />
                    翻一翻心愿
                  </button>
                  <button
                    type="button"
                    className={styles.boardAction}
                    data-compose
                    hidden={!access.canPublishWish}
                    disabled={!access.canPublishWish}
                    aria-haspopup="dialog"
                    aria-controls={editorId}
                    aria-expanded="false"
                    onClick={() => openDetail('/wishes/new')}
                  >
                    <span className={styles.quillIcon} aria-hidden="true" />
                    添加心愿单
                  </button>
                </div>
                {detail}
                <div
                  id={editorId}
                  className="wb-compose-layer"
                  data-compose-layer
                  data-pause-page-wheel
                  hidden
                >
                  <WishComposer
                    key={viewer}
                    onCancel={() => void controller.current?.cancelComposer()}
                    onSaved={(wish) => controller.current?.publish(wish)}
                  />
                </div>
              </div>
              <div className="wb-frame-ornaments" aria-hidden="true">
                {Array.from({ length: 4 }, (_, i) => (
                  <span key={i} className="wb-frame-corner">
                    <i />
                    <i />
                  </span>
                ))}
              </div>
            </div>
          </>
        ) : (
          <div data-board role="region" tabIndex={-1} aria-label="个人心愿" style={ink}>
            {papers}
            <CursorPagination
              page={view.page}
              hasMore={view.more}
              loading={view.loading || !!selected}
              label="个人心愿分页"
              onPageChange={(next) => controller.current?.page(next)}
            />
            {root &&
              createPortal(
                <div
                  ref={overlay}
                  className={[home.previewDialog, styles.root, styles.profileOverlay].join(' ')}
                  style={ink}
                >
                  {detail}
                </div>,
                root.closest('.ant-modal-wrap') ?? root.ownerDocument.body
              )}
          </div>
        )}
        {deepLink && action === 'activity' && (
          <WishActivityDialog
            key={viewer + ':' + deepLink}
            id={deepLink}
            fromForm
            close={() => closeDetail('/wishes/' + deepLink)}
          />
        )}
        {deepLink && action === 'edit' && (
          <WishEdit key={deepLink} id={deepLink} close={() => closeDetail('/wishes/' + deepLink)} />
        )}
        {noticeId && (
          <WishNotice
            key={noticeId}
            id={noticeId}
            replyId={replyId}
            onChange={updateNotice}
            close={() => closeDetail('/wishes')}
          />
        )}
        <span className="wb-status" data-status role="status" />
        <div hidden data-models>
          {cardTemplate ?? (
            <article className="wb-note">
              <div className="wb-paper-face" data-paper-face>
                <span className="wb-paper-surface" aria-hidden="true" />
                <div className="wb-note-summary" data-paper-ink>
                  <span className={styles.interestStamp} data-note-interest aria-hidden="true" hidden>
                    ♥
                  </span>
                  <div className="wb-note-picture" data-note-picture aria-hidden="true" hidden></div>
                  <span className={styles.imprint} data-note-category />
                  <h2 data-note-title />
                  <div className={styles.noteFooter}>
                    <p className="wb-note-hook" data-note-count />
                    <span className={styles.noteAuthor} data-note-author />
                  </div>
                </div>
              </div>
              <button type="button" className="wb-note-open" data-open aria-haspopup="dialog" />
            </article>
          )}
        </div>
      </div>
    </ConfigProvider>
  );
}
