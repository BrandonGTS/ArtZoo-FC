'use client';

import { canAdminister, type SessionSnapshot } from '@artzoo/domain';
import { useApiResource } from '../../../components/shared/use-api-resource';
import { ConfigProvider } from 'antd';
import { flushSync } from 'react-dom';
import { useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { artzooTheme } from '../../../components/providers';
import PreviewHeader from '../preview-header';
import { mountWishBoard } from './wish-board-controller';
import WishComposer from './wish-composer';
import WishDetail, { initialDiscussion, type Wish, type WishDiscussion } from './wish-detail';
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

export default function WishBoard({ announcement, title }: { announcement: string; title: string }) {
  const root = useRef<HTMLDivElement>(null),
    controller = useRef<ReturnType<typeof mountWishBoard> | null>(null);
  const [wish, setWish] = useState<Wish | null>(null);
  const [discussions, setDiscussions] = useState<Record<string, WishDiscussion>>({});
  const session = useApiResource<SessionSnapshot>('/api/auth/session', { adapter: 'account' });
  const editorId = useId();
  useLayoutEffect(() => {
    const board = mountWishBoard(root.current, {
      showDetail: (next: Wish | null) => flushSync(() => setWish(next))
    });
    controller.current = board;
    return () => {
      controller.current = null;
      board.dispose();
    };
  }, []);
  return (
    <ConfigProvider theme={artzooTheme} button={{ autoInsertSpace: false }}>
      <div ref={root} className={styles.root}>
        <div className={styles.heading}>
          <PreviewHeader announcement={announcement} />
        </div>
        <div className="wb-board-frame">
          <h1 className={styles.sign}>
            <span>{title}</span>
          </h1>
          <div
            className="wb-board"
            style={{ '--wb-red-ink': artzooTheme.token?.colorError } as CSSProperties}
            data-board
            role="region"
            tabIndex={0}
            aria-label="公会心愿板"
          >
            <Planks />
            <div className="wb-papers" data-papers />
            <div className={styles.boardActions} data-board-actions>
              <button type="button" className={styles.boardAction} data-shuffle>
                <span className={styles.cardsIcon} aria-hidden="true" />
                翻一翻心愿
              </button>
              <button
                type="button"
                className={styles.boardAction}
                data-compose
                aria-haspopup="dialog"
                aria-controls={editorId}
                aria-expanded="false"
                onClick={() => controller.current?.openComposer()}
              >
                <span className={styles.quillIcon} aria-hidden="true" />
                添加心愿单
              </button>
            </div>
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
                    {wish && (
                      <WishDetail
                        key={wish.id}
                        wish={wish}
                        canModerate={canAdminister(session.data?.user?.adminRole ?? 'NONE')}
                        discussion={discussions[wish.id] ?? initialDiscussion(wish)}
                        onChange={(discussion) => {
                          controller.current?.setInterested(discussion.interested);
                          setDiscussions((old) => ({ ...old, [wish.id]: discussion }));
                        }}
                        onClose={() => void controller.current?.closeDetail()}
                        onDelete={() => {
                          void controller.current?.closeDetail({ removeWish: true });
                          setDiscussions((old) => {
                            const next = { ...old };
                            delete next[wish.id];
                            return next;
                          });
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
            <div id={editorId} className="wb-compose-layer" data-compose-layer data-pause-page-wheel hidden>
              <WishComposer
                onCancel={() => void controller.current?.cancelComposer()}
                onPublish={(draft) => controller.current?.publishWish(draft) ?? Promise.resolve(false)}
              />
            </div>
            <div className="wb-flight" data-flight aria-hidden="true" inert hidden />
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
        <span className="wb-status" data-status role="status" />
        <div hidden data-models>
          <article className="wb-note">
            <div className="wb-paper-face">
              <span className="wb-paper-surface" aria-hidden="true" />
              <div className="wb-note-summary">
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
        </div>
      </div>
    </ConfigProvider>
  );
}
