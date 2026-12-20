'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { closeDetail, openDetail } from '../list-navigation';
import { MissingState } from '../page-state';
import { wishList } from './wish-session';
import WishNotice from './wish-notice';
import { usePreviewAccount } from '../profile/preview-account';
import { AuthorProfiles } from '../members/author-avatar';
import { ConfigProvider } from 'antd';
import { createPortal, flushSync } from 'react-dom';
import {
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
import { mountWishBoard } from './wish-board-controller';
import WishComposer from './wish-composer';
import WishDetail, { type Wish } from './wish-detail';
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
  const path = usePathname();
  const [, , id, action] = path.startsWith('/wishes/') ? path.split('/') : [];
  if (id && id !== 'new' && (action || !wishList().some((item) => item.id === id))) {
    const target = action === 'activity' ? '关联活动' : action === 'edit' ? '心愿编辑' : '心愿';
    return <MissingState target={target} back={() => closeDetail('/wishes')} />;
  }
  return <WishPapers page={page} />;
}

type PaperView =
  | { page: BoardPage; cardTemplate?: never; memberId?: never }
  | { page?: never; cardTemplate: ReactElement; memberId: string };

export function WishPapers(props: PaperView) {
  const { access } = usePreviewAccount();
  return (
    <AuthorProfiles key={props.page ? 'board' : access.accountId + ':' + props.memberId}>
      <Papers {...props} />
    </AuthorProfiles>
  );
}
function Papers({ page, cardTemplate, memberId }: PaperView) {
  const { access } = usePreviewAccount();
  const path = usePathname();
  const params = useSearchParams();
  const onBoard = !!page;
  const deepLink = onBoard && path.startsWith('/wishes/') ? path.slice('/wishes/'.length) : undefined;
  const viewer = access.accountId;
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const overlay = useRef<HTMLDivElement>(null);
  const controller = useRef<ReturnType<typeof mountWishBoard> | null>(null);
  const [selected, select] = useState<string>();
  const editorId = useId();
  const list = () => wishList(memberId);
  const wish = selected ? list().find((item) => item.id === selected) : undefined;
  const discussion = wish?.discussion;
  const cards = useEffectEvent(list);
  useLayoutEffect(() => {
    if (!root) return;
    const board = mountWishBoard(root, {
      overlay: overlay.current,
      wishes: cards(),
      onCancel: () => {
        if (location.pathname === '/wishes/new') closeDetail('/wishes');
      },
      showDetail: (next: Wish | null) => {
        if (next) {
          flushSync(() => select(next.id));
          if (onBoard && location.pathname === '/wishes')
            openDetail('/wishes/' + encodeURIComponent(next.id));
        } else {
          if (onBoard && location.pathname.startsWith('/wishes/')) closeDetail('/wishes');
          select(undefined);
        }
      }
    });
    controller.current = board;
    return () => {
      controller.current = null;
      board.dispose();
    };
  }, [root, onBoard]);
  // Keep the open paper and its scroll position when login changes who is reading it.
  useLayoutEffect(() => {
    controller.current?.changeViewer(cards());
  }, [viewer, memberId, access.canPublishWish]);
  useEffect(() => {
    if (!onBoard || !root) return;
    if (path === '/wishes/new' && access.canPublishWish) controller.current?.openComposer();
    if (path === '/wishes') {
      void controller.current?.cancelComposer();
      void controller.current?.closeDetail();
    }
  }, [path, onBoard, root, viewer, access.canPublishWish]);

  const ink = { '--wb-red-ink': artzooTheme.token?.colorError } as CSSProperties;
  const papers = <div className={page ? 'wb-papers' : styles.cards} data-papers />;
  const detail = (
    <>
      <div className="wb-detail-layer" data-detail-layer data-pause-page-wheel hidden>
        <section
          className="wb-sheet"
          data-detail
          role="dialog"
          aria-modal="true"
          aria-label={wish?.title ?? '心愿详情'}
        >
          <div className="wb-detail-scroll" data-detail-scroll>
            <div data-detail-content>
              {wish && discussion && (
                <WishDetail
                  key={viewer + wish.id + access.superAdmin}
                  wish={wish}
                  backLabel={page ? '返回心愿板' : '返回个人主页'}
                  canModerate={access.superAdmin}
                  discussion={discussion}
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
                  <button type="button" className={styles.boardAction} data-shuffle>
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
                  <WishComposer key={viewer} onCancel={() => void controller.current?.cancelComposer()} />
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
        {deepLink && deepLink !== 'new' && !selected && (
          <WishNotice
            id={deepLink}
            replyId={params.get('commentId') ?? undefined}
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
                    <p className="wb-note-hook" data-note-hook hidden />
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
