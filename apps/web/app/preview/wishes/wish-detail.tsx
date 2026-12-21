'use client';

import { useEffect, useRef, useState } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { ListPagination } from '../../../components/collection-controls';
import { useFeedbackMessage } from '../../../components/use-feedback-message';
import { sessionInvalid, useAstra } from '../client';
import { openDetail } from '../list-navigation';
import { MemberProfileButton } from '../members/author-avatar';
import PreviewImage from '../preview-image';
import { PreviewDeleteDialog, PreviewManagementMenu } from '../../../components/content-moderation-dialog';
import MenuIcon from '../profile/menu-icon';
import { usePreviewIdentity } from '../profile/preview-identity';
import { usePreviewAccount } from '../profile/preview-account';
import { WishEdit } from './wish-composer';
import { activitySource } from './wish-activity';
import WishActivityDialog from './wish-activity-dialog';
import RelatedLink from './related-link';
import { mayRemove, readInterested, type Removal } from './wish-discussion-client';
import { Discussion, useDiscussion } from '../../../components/discussion-comments';
import { useWishDetail, type DetailProps } from './use-wish-detail';
import type { WishReply } from './wish-session';
import control from '../preview-icon-controls.module.css';
import styles from './wish-board.module.css';

function InterestList({ wishId }: { wishId: string }) {
  const { viewer, refresh: verify } = usePreviewIdentity();
  const [page, change] = useState(1);
  const [blocked, deny] = useState(false);
  const { data, error, loading, refresh } = useAstra(
    blocked ? null : 'wishes/interested?id=' + wishId + '&page=' + page,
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
  if (!data)
    return loading ? (
      <p role="status">正在加载名单…</p>
    ) : (
      <p role="alert">
        {error ?? '暂时无法确认查看权限。'}{' '}
        <button type="button" className="wb-cancel" onClick={retry}>
          重试
        </button>
      </p>
    );
  if (!data.total) return <p role="status">还没有人感兴趣。</p>;
  return (
    <>
      <div role="group" aria-label="感兴趣的成员" className={styles.interests}>
        {data.items.map((person) => (
          <MemberProfileButton key={person.id} member={person}>
            <PreviewImage avatarSize={36} alt="" src={person.avatar} />
            <span>
              {person.name}
              <small>{person.location.join(' · ')}</small>
            </span>
          </MemberProfileButton>
        ))}
      </div>
      <ListPagination
        label="感兴趣的成员分页"
        page={data.page}
        totalPages={data.totalPages}
        getScrollContainer={(node) => node.closest('.wb-detail-scroll')}
        onPageChange={change}
      />
    </>
  );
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
  const [expanded, toggle] = useState(false);
  const [editing, edit] = useState(false);
  const [converting, convert] = useState(false);
  const [deleting, ask] = useState<Removal>();
  const returnFocus = useRef<HTMLElement | null>(null);
  const back = useRef<HTMLButtonElement>(null);
  function menu(reply?: WishReply) {
    const target = reply ?? wish;
    if (!target) return null;
    return (
      <PreviewManagementMenu
        label={reply ? reply.author + '的回复管理操作' : '心愿管理操作'}
        menuDisabled={busy || !!deleting}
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
      {converting && (
        <WishActivityDialog
          id={id}
          close={() => {
            convert(false);
            detail.refresh();
          }}
        />
      )}
      <div className="wb-detail-toolbar">
        <button type="button" ref={back} className="wb-back" data-back onClick={onClose}>
          ← {backLabel}
        </button>
        {wish && (
          <div className={'wb-toolbar-end ' + control.menu}>
            <span className="wb-detail-category">{wish.category}</span>
            {menu()}
          </div>
        )}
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
          <div className="wb-actions">
            <button
              className="wb-interest"
              type="button"
              disabled={wish.mine || busy}
              aria-pressed={wish.interested}
              onClick={() => (logged ? void detail.interest() : hintLogin('参与心愿'))}
            >
              {!logged ? '登录后参与' : wish.mine ? '我的心愿' : wish.interested ? '取消兴趣' : '感兴趣'}
            </button>
            {logged && wish.count > 0 ? (
              <button
                type="button"
                className="wb-count"
                aria-live="polite"
                aria-expanded={expanded}
                onClick={() => toggle(!expanded)}
              >
                {wish.count} 人感兴趣
                <MenuIcon name="down" />
              </button>
            ) : (
              <span className="wb-count" aria-live="polite">
                {wish.count} 人感兴趣
              </span>
            )}
            {logged && wish.mine && (
              <button
                className="wb-cancel"
                type="button"
                disabled={busy}
                aria-haspopup="dialog"
                onClick={editWish}
              >
                编辑心愿
              </button>
            )}
            {wish.activity ? (
              <RelatedLink
                source={'wish:' + id}
                href={'/activities/' + wish.activity.id}
                ready={ready}
                action="wb-cancel"
              >
                查看活动{wish.activity.canceled && '（已取消）'}
              </RelatedLink>
            ) : activitySource(wish, access) ? (
              <RelatedLink
                source={'wish:' + id}
                href={'/wishes/' + id + '/activity'}
                ready={ready}
                action="wb-primary"
                openLocally={() => {
                  if (onBoard()) return false;
                  convert(true);
                  return true;
                }}
              >
                转为活动
              </RelatedLink>
            ) : null}
          </div>
          {logged && wish.count > 0 && expanded && <InterestList key={wish.count} wishId={id} />}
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
