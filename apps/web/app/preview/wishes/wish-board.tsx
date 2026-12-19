'use client';

import { usePreviewAccount } from '../profile/preview-account';
import { usePreviewIdentity } from '../profile/preview-identity';
import { ConfigProvider } from 'antd';
import { createPortal, flushSync } from 'react-dom';
import {
  useEffectEvent,
  useId,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
  type CSSProperties,
  type ReactElement
} from 'react';
import { artzooTheme } from '../../../components/providers';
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
  return <WishPapers page={page} />;
}

type PaperView = { page: BoardPage; cardTemplate?: never } | { page?: never; cardTemplate: ReactElement };

export function WishPapers(props: PaperView) {
  const { profile } = usePreviewIdentity();
  const { access, person } = usePreviewAccount();
  return <Papers key={props.page ? 'board' : access.accountId + (person.accountId ?? profile)} {...props} />;
}
function Papers({ page, cardTemplate }: PaperView) {
  const { profile } = usePreviewIdentity();
  const { wishes, names, person, access, owner, guest, friend } = usePreviewAccount();
  const viewer = access.accountId;
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const overlay = useRef<HTMLDivElement>(null);
  const controller = useRef<ReturnType<typeof mountWishBoard> | null>(null);
  const [selected, select] = useState<string>();
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const editorId = useId();
  const list = () => wishes.list(viewer, names, page ? undefined : (person.accountId ?? profile));
  const wish = selected ? list().find((item) => item.id === selected) : undefined;
  const discussion = wish && wishes.discussion(wish.id, viewer, names);
  const cards = useEffectEvent(list);
  const publish = useEffectEvent((item: Wish) => wishes.publish(item, access));
  const remove = useEffectEvent((id: string) => wishes.remove(id, viewer, access.superAdmin));
  useLayoutEffect(() => {
    if (!root) return;
    const board = mountWishBoard(root, {
      overlay: overlay.current,
      wishes: cards(),
      onPublish: (item: Wish) => publish(item),
      onRemove: (id: string) => remove(id),
      showDetail: (next: Wish | null) => flushSync(() => select(next?.id))
    });
    controller.current = board;
    return () => {
      controller.current = null;
      board.dispose();
    };
  }, [root]);
  // Keep the open paper and its scroll position when login changes who is reading it.
  useLayoutEffect(() => {
    controller.current?.changeViewer(cards());
  }, [viewer, profile, owner.name, guest.name, friend.name, access.canPublishWish]);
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
                  onChange={(discussion) => {
                    if (!access.signed) return;
                    controller.current?.setInterested(discussion.interested);
                    wishes.update(wish.id, viewer, discussion);
                    refresh();
                  }}
                  onClose={() => void controller.current?.closeDetail()}
                  onDelete={() => {
                    void controller.current?.closeDetail({ removeWish: true });
                  }}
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
                    onClick={() => controller.current?.openComposer()}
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
                    onCancel={() => void controller.current?.cancelComposer()}
                    onPublish={(draft) =>
                      access.canPublishWish
                        ? (controller.current?.publishWish(draft) ?? Promise.resolve(false))
                        : Promise.resolve(false)
                    }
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
            {root &&
              createPortal(
                <div
                  ref={overlay}
                  className={[home.previewDialog, styles.root, styles.profileOverlay].join(' ')}
                  style={ink}
                >
                  {detail}
                </div>,
                root.ownerDocument.body
              )}
          </div>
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
