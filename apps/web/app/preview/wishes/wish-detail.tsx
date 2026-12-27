'use client';

import { useEffect, useRef, useState } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { DialogCloseButton } from '../../../components/ui/paper-modal';
import { useFeedbackMessage } from '../../../components/use-feedback-message';
import { sessionInvalid, useAstra } from '../client';
import { openDetail } from '../list-navigation';
import PreviewImage from '../preview-image';
import { PreviewDeleteDialog, PreviewManagementMenu } from '../../../components/content-moderation-dialog';
import MenuIcon from '../profile/menu-icon';
import { usePreviewIdentity } from '../profile/preview-identity';
import { usePreviewAccount } from '../profile/preview-account';
import { WishEdit } from './wish-composer';
import RelatedLink from './related-link';
import { mayRemove, readInterested, type Removal } from './wish-discussion-client';
import { Discussion, useDiscussion } from '../../../components/discussion-comments';
import { useWishDetail, type DetailProps } from './use-wish-detail';
import type { WishReply } from './wish-session';
import control from '../preview-icon-controls.module.css';
import { usePaperViewport } from './use-paper-viewport';
import styles from './wish-board.module.css';

function InterestList({ wishId, count }: { wishId: string; count: number }) {
  const { viewer, refresh: verify } = usePreviewIdentity();
  const [blocked, deny] = useState(false);
  const { data, error, loading, refresh } = useAstra(
    blocked ? null : 'wishes/interested?id=' + wishId,
    viewer,
    0,
    readInterested
  );
  useEffect(() => {
    const hide = () => deny(true);
    window.addEventListener(sessionInvalid, hide);
    return () => window.removeEventListener(sessionInvalid, hide);
  }, []);
  async function retry() {
    if (blocked && (await verify())?.id !== viewer) return;
    deny(false);
    refresh();
  }
  return (
    <div className="wb-count" aria-busy={loading}>
      {!blocked && data?.items.length ? (
        <span className={styles.faces}>
          {data.items.map((person) => (
            <PreviewImage key={person.id} avatarSize={32} src={person.avatar} alt={person.name} />
          ))}
          {count > data.items.length && <span aria-hidden="true">+{count - data.items.length}</span>}
        </span>
      ) : null}
      <span aria-live="polite">{count} 人感兴趣</span>
      {(blocked || error) && !loading && (
        <button type="button" className="wb-cancel" onClick={retry}>
          重试加载头像
        </button>
      )}
    </div>
  );
}

// Only measure the native track. The browser owns all scrolling, including dragging.
export function measureWishPane(pane: HTMLDivElement | null) {
  if (!pane) return;
  const observer = new ResizeObserver(() => {
    pane.style.setProperty('--wish-pane-height', pane.clientHeight + 'px');
  });
  observer.observe(pane);
  return () => observer.disconnect();
}

export default function WishDetail(props: DetailProps) {
  const { viewer } = usePreviewIdentity();
  return (
    <Sheet
      key={viewer + ':' + props.id + ':' + props.replyId}
      {...props}
      id={props.id.toLowerCase()}
      replyId={props.replyId?.toLowerCase()}
    />
  );
}

function Sheet(props: DetailProps) {
  const { id, replyId, backLabel, onClose, ready = true } = props;
  const { logged, hintLogin } = usePreviewIdentity();
  const { access } = usePreviewAccount();
  const path = usePathname();
  const fromMessage = !!useSearchParams().get('notice');
  const { notify, contextHolder } = useFeedbackMessage();
  const detail = useWishDetail(props, (message) => notify('error', message));
  const { wish, missing, error, busy } = detail;
  const thread = useDiscussion(id, replyId, !!wish, detail.revision);
  const [editing, edit] = useState(false);
  const [deleting, ask] = useState<Removal>();
  const returnFocus = useRef<HTMLElement | null>(null);
  const back = useRef<HTMLButtonElement>(null);
  usePaperViewport(back);
  const dragStart = useRef<number | null>(null);
  function menu(reply?: WishReply) {
    const target = reply ?? wish;
    if (!target) return null;
    return (
      <PreviewManagementMenu
        label={reply ? reply.author + '的回复管理操作' : '心愿管理操作'}
        menuDisabled={busy || !!deleting}
        edit={!reply && target.mine ? { label: '编辑心愿', open: editWish } : undefined}
        canDelete={target.mine}
        canModerate={access.superAdmin && !target.mine}
        onRequestDelete={(reason) => {
          if (!mayRemove(access, target.mine, reason)) return;
          returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
          ask({ id, replyId: reply?.id, version: target.version, reason, requestId: crypto.randomUUID() });
        }}
      />
    );
  }
  function onBoard() {
    return path === '/wishes/' + id && !fromMessage && !history.state?.astraAuthors?.length;
  }
  function editWish() {
    if (onBoard()) openDetail('/wishes/' + id + '/edit');
    else edit(true);
  }
  return (
    <>
      {contextHolder}
      <div className="wb-detail-toolbar">
        <span
          className={styles.grip}
          aria-hidden="true"
          onPointerDown={(event) => {
            if (!event.isPrimary || event.button !== 0) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            dragStart.current = event.clientY;
          }}
          onPointerCancel={() => {
            dragStart.current = null;
          }}
          onPointerUp={(event) => {
            if (!event.isPrimary) return;
            const start = dragStart.current;
            dragStart.current = null;
            if (start !== null && event.clientY - start > 65) onClose();
          }}
        />
        {wish && <span className="wb-detail-category">{wish.category}</span>}
        <div className={'wb-toolbar-end ' + control.menu}>
          {wish && menu()}
          <DialogCloseButton
            ref={back}
            data-back
            aria-label={'关闭心愿详情，' + backLabel}
            onClick={onClose}
          />
        </div>
      </div>
      {missing ? (
        <p role="status">这张心愿单已无法查看。</p>
      ) : !wish ? (
        detail.loading ? (
          <p role="status">正在加载心愿…</p>
        ) : (
          <p role="alert">
            {error ?? '暂时无法查看心愿。'}{' '}
            <button type="button" className="wb-cancel" onClick={detail.refresh}>
              重试
            </button>
          </p>
        )
      ) : (
        <>
          <header className="wb-detail-heading">
            <svg
              className={styles.detailStamp}
              aria-hidden="true"
              data-inked={wish.interested}
              data-touched={detail.touched}
              viewBox="0 0 100 100"
              fill="currentColor"
            >
              <g fill="none" stroke="currentColor">
                <circle cx="50" cy="50" r="47" strokeWidth="3.5" />
                <circle cx="50" cy="50" r="41" strokeWidth="2" strokeDasharray="5 3" />
                <circle cx="50" cy="50" r="36" strokeWidth="1.5" />
              </g>
              <path d="M50 71C44 63 29 54 29 42a12 12 0 0 1 21-7 12 12 0 0 1 21 7c0 12-15 21-21 29Z" />
              <path d="m50 17 2 5 5 2-5 2-2 5-2-5-5-2 5-2Zm0 56 4 5-4 5-4-5ZM23 44l3 6-3 6-3-6Zm54 0 3 6-3 6-3-6Z" />
            </svg>
            <h2>{wish.title}</h2>
            <dl className="wb-detail-meta">
              <div>
                <dt>发起人</dt>
                <dd>{wish.author}</dd>
              </div>
              <div>
                <dt>方便时间</dt>
                <dd>{wish.time}</dd>
              </div>
              {wish.activity && (
                <div>
                  <dt>关联活动</dt>
                  <dd>{wish.activity.title}</dd>
                </div>
              )}
            </dl>
          </header>

          <div className="wb-detail-reading" data-with-picture={wish.coverUrl ? '' : undefined}>
            {wish.coverUrl && (
              <div className="wb-detail-picture">
                <PreviewImage height={180} width={320} src={wish.coverUrl} alt="心愿配图" />
              </div>
            )}
            <p className="wb-detail-body">{wish.body}</p>
          </div>
          <section className={styles.participation} aria-label="心愿参与">
            <h3>感兴趣的成员</h3>
            <div className="wb-actions">
              <div className={styles.dock}>
                {!logged && (
                  <button
                    type="button"
                    className={styles.replyShortcut}
                    onClick={(event) =>
                      event.currentTarget
                        .closest('[data-detail]')
                        ?.querySelector('.wb-discussion')
                        ?.scrollIntoView({ block: 'start' })
                    }
                  >
                    查看回复
                  </button>
                )}
                {wish.mine ? (
                  <span className={styles.owner}>我的心愿</span>
                ) : (
                  <button
                    className="wb-interest"
                    type="button"
                    disabled={busy}
                    aria-pressed={wish.interested}
                    title={wish.interested ? '取消感兴趣' : undefined}
                    onClick={() => (logged ? void detail.interest() : hintLogin('参与心愿'))}
                  >
                    <MenuIcon name="heart" solid={wish.interested} />
                    {!logged ? '登录后参与' : wish.interested ? '已感兴趣' : '感兴趣'}
                  </button>
                )}
              </div>
              {wish.activity && (
                <RelatedLink
                  source={'wish:' + id}
                  href={'/activities/' + wish.activity.id}
                  ready={ready}
                  action="wb-cancel"
                >
                  查看活动{wish.activity.canceled && '（已取消）'}
                </RelatedLink>
              )}
            </div>
            {logged && wish.count > 0 ? (
              <InterestList key={wish.count} wishId={id} count={wish.count} />
            ) : (
              <span className="wb-count" aria-live="polite">
                {wish.count ? wish.count + ' 人感兴趣' : '还没有人感兴趣'}
              </span>
            )}
          </section>
          <Discussion id={id} thread={thread} ready={ready} menu={menu} changed={detail.changed} />
          <PreviewDeleteDialog
            kind={deleting?.replyId ? '回复' : '心愿'}
            open={!!deleting}
            busy={busy}
            onCancel={() => ask(undefined)}
            onConfirm={async () => {
              if (deleting && (await detail.erase(deleting, thread.reload))) ask(undefined);
            }}
            afterClose={() => {
              const focus = returnFocus.current;
              (focus?.isConnected ? focus : back.current)?.focus({ preventScroll: true });
            }}
          />
          {editing && wish.mine && (
            <WishEdit
              id={id}
              close={() => {
                edit(false);
                detail.refresh();
              }}
            />
          )}
        </>
      )}
    </>
  );
}
