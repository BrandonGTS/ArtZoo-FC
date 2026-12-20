'use client';

import { useEffect, useId, useRef, useState, type CSSProperties } from 'react';
import { usePreviewIdentity } from '../profile/preview-identity';
import Image from 'next/image';
import PreviewImage from '../preview-image';
import { ListPagination } from '../../../components/collection-controls';
import { MemberProfileButton } from '../members/author-avatar';
import { usePreviewAccount } from '../profile/preview-account';
import MenuIcon from '../profile/menu-icon';
import DailyActionIcon from '../../../components/daily/daily-action-icon';
import StickerText from '../../../components/stickers/sticker-text';
import DailyPreviewComposer from '../daily/daily-preview-composer';
import DailyPreviewEditor, { type DailyPreviewSubmission } from '../daily/daily-preview-editor';
import { PreviewDeleteDialog, PreviewManagementMenu } from '../preview-management';
import { formatPreviewDateTime } from '../preview-format';
import control from '../preview-icon-controls.module.css';
import daily from '../daily/daily-preview.module.css';
import styles from './wish-board.module.css';

type Reply = {
  id: string;
  author: string;
  authorId?: string;
  text: string;
  time?: string;
  parentId?: string;
  files?: File[];
  mine?: boolean;
};
export type Wish = {
  id: string;
  title: string;
  body: string;
  author: string;
  authorId?: string;
  time: string;
  category: string;
  count: number;
  interested?: boolean;
  mine?: boolean;
  picture?: string;
  surface?: string;
  coverUrl?: string;
  comments: Omit<Reply, 'id'>[];
};
export type WishDiscussion = { interested: boolean; replies: Reply[] };

function InterestList({ wishId }: { wishId: string }) {
  const { wishes, community } = usePreviewAccount();
  const ids = wishes.interestIds(wishId);
  const [page, change] = useState(1);
  const pages = Math.ceil(ids.length / 10);
  const current = Math.min(page, pages);
  return (
    <>
      <div role="group" aria-label="感兴趣的成员" className={styles.interests}>
        {ids.slice((current - 1) * 10, current * 10).map((id) => {
          const person = community.find((m) => m.id === id)!;
          return (
            <MemberProfileButton key={id} member={person}>
              <PreviewImage avatarSize={36} alt="" src={person.avatar} />
              <span>
                {person.name}
                <small>{person.location.join(' · ')}</small>
              </span>
            </MemberProfileButton>
          );
        })}
      </div>
      <ListPagination
        label="感兴趣的成员分页"
        page={current}
        totalPages={pages}
        getScrollContainer={(node) => node.closest('.wb-detail-scroll')}
        onPageChange={change}
      />
    </>
  );
}

function ReplyPhoto({ file }: { file: File }) {
  const image = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const url = URL.createObjectURL(file);
    if (image.current) image.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);
  // The preview owns this local file for the lifetime of the reply.
  return (
    <picture>
      <img ref={image} alt={file.name} />
    </picture>
  );
}
export default function WishDetail({
  wish,
  replyId,
  discussion,
  onChange,
  backLabel,
  onClose,
  onDelete,
  canModerate
}: {
  wish: Wish;
  replyId?: string;
  discussion: WishDiscussion;
  onChange(value: WishDiscussion): void;
  backLabel: string;
  onClose(): void;
  onDelete(): void;
  canModerate: boolean;
}) {
  const { logged, loginFor } = usePreviewIdentity();
  const id = useId(),
    [replyTo, setReplyTo] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<{ reply?: string } | null>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const replyButton = useRef<HTMLButtonElement>(null);
  const { interested, replies } = discussion;
  const [expanded, toggle] = useState(false);
  const count = wish.count + Number(interested);
  const [stampTouched, setStampTouched] = useState(false);
  function requestDelete(reply?: string) {
    returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setDeleting({ reply });
  }
  function finishReply() {
    replyButton.current?.focus({ preventScroll: true });
    setReplyTo(null);
  }
  function publish({ body, files }: DailyPreviewSubmission, parentId?: string) {
    const entry: Reply = {
      id: crypto.randomUUID(),
      author: '我',
      mine: true,
      text: body,
      files,
      parentId,
      time: formatPreviewDateTime(new Date().toISOString()).label
    };
    const index = parentId ? replies.findIndex((reply) => reply.id === parentId) + 1 : 0;
    onChange({ ...discussion, replies: [...replies.slice(0, index), entry, ...replies.slice(index)] });
    if (parentId) finishReply();
    else setReplyTo(null);
  }
  const menu = (label: string, mine: boolean, reply?: string) => (
    <PreviewManagementMenu
      label={label}
      menuDisabled={!!deleting}
      canDelete={mine}
      canModerate={canModerate && !reply}
      onRequestDelete={() => requestDelete(reply)}
    />
  );
  return (
    <>
      <div className="wb-detail-toolbar">
        <button type="button" className="wb-back" data-back onClick={onClose}>
          ← {backLabel}
        </button>
        <div className={`wb-toolbar-end ${control.menu}`}>
          <span className="wb-detail-category">{wish.category}</span>
          {menu('心愿管理操作', !!wish.mine)}
        </div>
      </div>
      <header className="wb-detail-heading">
        <svg
          className={styles.detailStamp}
          aria-hidden="true"
          data-inked={interested}
          data-touched={stampTouched}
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
        </dl>
      </header>
      <div className="wb-detail-reading" data-with-picture={wish.coverUrl || wish.picture ? '' : undefined}>
        {(wish.coverUrl || wish.picture) && (
          <div className="wb-detail-picture" style={{ backgroundColor: wish.picture }}>
            {wish.coverUrl && (
              <Image unoptimized height={180} width={320} src={wish.coverUrl} alt="心愿配图" />
            )}
          </div>
        )}
        <p className="wb-detail-body">{wish.body}</p>
      </div>
      <div className="wb-actions">
        <button
          className="wb-interest"
          type="button"
          disabled={wish.mine}
          aria-pressed={interested}
          onClick={() => {
            if (!logged) return loginFor('这张心愿单');
            setStampTouched(true);
            onChange({ ...discussion, interested: !interested });
          }}
        >
          {!logged ? '登录后参与' : wish.mine ? '我的心愿' : interested ? '取消兴趣' : '感兴趣'}
        </button>
        {logged && count > 0 ? (
          <button
            type="button"
            className="wb-count"
            aria-live="polite"
            aria-expanded={expanded}
            onClick={() => toggle(!expanded)}
          >
            {count} 人感兴趣
            <MenuIcon name="down" />
          </button>
        ) : (
          <span className="wb-count" aria-live="polite">
            {count} 人感兴趣
          </span>
        )}
      </div>
      {logged && count > 0 && expanded && <InterestList wishId={wish.id} />}
      <section className="wb-discussion" aria-labelledby={id}>
        <h3 id={id}>
          回复<span className="wb-discussion-count">{replies.length}</span>
        </h3>
        {replyId && !replies.some((reply) => reply.id === replyId) && (
          <p role="status" data-located>
            这条回复已删除。
          </p>
        )}
        {logged && <DailyPreviewComposer variant="reply" onPublish={(submission) => publish(submission)} />}
        <ul className="wb-reply-list" aria-label="回复列表">
          {replies.map((reply) => {
            const parent = replies.find((other) => other.id === reply.parentId);
            return (
              <li
                key={reply.id}
                data-located={replyId === reply.id || undefined}
                className="wb-reply-item"
                style={{ '--wb-reply-depth': parent ? 1 : 0 } as CSSProperties}
              >
                <span className="wb-reply-avatar" aria-hidden="true" />
                <div className="wb-reply-copy">
                  <div className={`wb-reply-header ${control.menu}`}>
                    <div className="wb-reply-byline">
                      <b>{reply.author}</b>
                      <time>{reply.time}</time>
                    </div>
                    {menu(reply.author + '的回复管理操作', !!reply.mine, reply.id)}
                  </div>
                  <p>
                    {parent && '回复 ' + parent.author + '：'}
                    <StickerText text={reply.text} />
                  </p>
                  {reply.files?.map((file, i) => (
                    <ReplyPhoto file={file} key={i} />
                  ))}
                  <button
                    ref={replyTo === reply.id ? replyButton : undefined}
                    type="button"
                    hidden={!logged}
                    disabled={!logged}
                    className={daily.cardAction}
                    aria-label={'回复 ' + reply.author}
                    aria-expanded={replyTo === reply.id}
                    onClick={() => setReplyTo(replyTo === reply.id ? null : reply.id)}
                  >
                    <DailyActionIcon kind="reply" active={replyTo === reply.id} />
                  </button>
                  {logged && replyTo === reply.id && (
                    <DailyPreviewEditor
                      active
                      variant="reply"
                      onCancel={finishReply}
                      onPublish={(submission) => publish(submission, reply.id)}
                    />
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </section>
      <PreviewDeleteDialog
        kind={deleting?.reply ? '回复' : '心愿'}
        open={!!deleting}
        onCancel={() => setDeleting(null)}
        onConfirm={() => {
          if (!deleting) return;
          if (deleting.reply) {
            const removed = new Set([deleting.reply]);
            const retained = replies.filter((reply) => {
              if (reply.parentId && removed.has(reply.parentId)) removed.add(reply.id);
              return !removed.has(reply.id);
            });
            onChange({ ...discussion, replies: retained });
            setDeleting(null);
          } else {
            setDeleting(null);
            onDelete();
          }
        }}
        afterClose={() => {
          if (returnFocus.current?.isConnected) returnFocus.current.focus({ preventScroll: true });
        }}
      />
    </>
  );
}
