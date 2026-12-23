import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode
} from 'react';
import { mergeReplies } from '../app/preview/daily/daily-feed-client';
import DailyActionIcon from './daily/daily-action-icon';
import daily from '../app/preview/daily/daily-preview.module.css';
import StickerText from './stickers/sticker-text';
import { errorDetail } from '../app/preview/client';
import type { DailyPreviewSubmission } from '../app/preview/daily/daily-publish';
import DailyPreviewComposer from '../app/preview/daily/daily-preview-composer';
import DailyPreviewEditor from '../app/preview/daily/daily-preview-editor';
import { formatPreviewDateTime } from '../app/preview/preview-format';
import AuthorAvatar from '../app/preview/members/author-avatar';
import PreviewImage from '../app/preview/preview-image';
import { usePreviewIdentity } from '../app/preview/profile/preview-identity';
import { readDiscussion, replyToWish, type Cursor } from '../app/preview/wishes/wish-discussion-client';
import type { WishReply } from '../app/preview/wishes/wish-session';
import control from '../app/preview/preview-icon-controls.module.css';

type Thread = Awaited<ReturnType<typeof readDiscussion>>;
type RequestCursor = Cursor & { background?: boolean; published?: boolean };
type Result = { request?: RequestCursor; rows?: Thread; error?: string; reset?: boolean; focus?: string };

export function useDiscussion(id: string, locate: string | undefined, enabled: boolean, revision: number) {
  const [request, select] = useState<RequestCursor>({ direction: 'locate', id: locate });
  const [result, display] = useState<Result>({});
  const { rows } = result;
  const loading = request !== result.request;
  const [seen, track] = useState(revision);
  if (seen !== revision) {
    track(revision);
    if (rows && !loading) select({ direction: 'locate', id: locate ?? rows.items[0]?.id, background: true });
  }
  useEffect(() => {
    if (!enabled || !loading) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function run() {
      try {
        const next = await readDiscussion(id, request, signal);
        if (signal.aborted) return;
        const focus =
          request.direction === 'locate'
            ? request.id
            : request.direction === 'before'
              ? next.items.at(-1)?.id
              : next.items[0]?.id;
        display({
          request,
          rows: mergeReplies(rows, next, request.direction),
          focus: request.background ? undefined : focus
        });
      } catch (reason) {
        if (signal.aborted) return;
        const { code, message } = errorDetail(reason);
        const reset = [
          'NOT_FOUND',
          'FORBIDDEN',
          'UNAUTHENTICATED',
          'ACCOUNT_DISABLED',
          'SESSION_CHANGED'
        ].includes(code);
        display({ request, rows: reset ? undefined : rows, error: message, reset });
      }
    }
    void run();
    return () => controller.abort();
  }, [id, enabled, request, loading, rows]);
  function reload() {
    display({});
    select({ direction: 'locate', id: locate });
  }
  function retry() {
    if (result.reset) reload();
    else select({ ...request });
  }
  function more(direction: 'before' | 'after') {
    const cursor = rows?.items.at(direction === 'before' ? 0 : -1)?.id;
    if (cursor && !loading) select({ direction, id: cursor });
  }
  return {
    result,
    loading,
    more,
    retry,
    reload,
    show: (id: string) => select({ direction: 'locate', id, published: true })
  };
}

export function Discussion({
  id,
  thread,
  ready,
  menu,
  changed
}: {
  id: string;
  thread: ReturnType<typeof useDiscussion>;
  ready: boolean;
  menu(reply: WishReply): ReactNode;
  changed(): void;
}) {
  const heading = useId();
  const { logged } = usePreviewIdentity();
  const [target, replyTo] = useState<string>();
  const replyButton = useRef<HTMLButtonElement>(null);
  const section = useRef<HTMLElement>(null);
  const moved = useRef<Cursor>(undefined);
  const { result, loading, more, retry, show } = thread;
  const { rows, error, request, focus } = result;
  const [located, highlight] = useState<string>();
  useLayoutEffect(() => {
    if (!ready || loading || !request || request === moved.current || !focus) return;
    const target =
      section.current?.querySelector<HTMLElement>('[data-reply-id="' + CSS.escape(focus) + '"]') ??
      section.current?.querySelector<HTMLElement>('[data-missing]');
    if (!target) return;
    const frame = requestAnimationFrame(() => {
      moved.current = request;
      if (!request.published) target.focus({ preventScroll: true });
      target.scrollIntoView({ block: request.direction === 'locate' ? 'center' : 'nearest' });
      if (request.direction === 'locate') highlight(request.published ? undefined : focus);
    });
    return () => cancelAnimationFrame(frame);
  }, [ready, loading, request, focus]);
  async function publish(draft: DailyPreviewSubmission, parentId?: string) {
    const key = await replyToWish(id, draft, parentId);
    if (parentId) replyTo(undefined);
    show(key);
    changed();
  }
  return (
    <section ref={section} className="wb-discussion" aria-labelledby={heading}>
      <h3 id={heading}>
        回复<span className="wb-discussion-count">{rows?.total}</span>
      </h3>
      {rows?.missing && (
        <p role="status" tabIndex={-1} data-located data-missing>
          这条回复已删除。
        </p>
      )}
      {logged && <DailyPreviewComposer variant="reply" imageKind="wish-reply" onPublish={publish} />}
      {rows && rows.earlier > 0 && (
        <button className="wb-cancel" type="button" disabled={loading} onClick={() => more('before')}>
          查看更早回复（还剩 {rows.earlier} 条）
        </button>
      )}
      <ul className={daily.replyList} aria-label="回复列表">
        {rows?.items.map((reply) => (
          <li
            key={reply.id}
            tabIndex={-1}
            data-reply-id={reply.id}
            data-located={located === reply.id || undefined}
            className={'wb-reply-item ' + daily.replyItem}
            style={{ '--reply-depth': reply.depth ?? (reply.parentId ? 1 : 0) } as CSSProperties}
          >
            {reply.avatar && <AuthorAvatar id={reply.authorId} name={reply.author} src={reply.avatar} />}
            <div className="wb-reply-copy">
              <div className={'wb-reply-header ' + control.menu}>
                <div className="wb-reply-byline">
                  <b>{reply.author}</b>
                  <time dateTime={reply.createdAt}>{formatPreviewDateTime(reply.createdAt).label}</time>
                </div>
                {menu(reply)}
              </div>
              {(reply.text || reply.replyTo) && (
                <p>
                  {reply.replyTo && <span className="wb-reply-target">回复 {reply.replyTo}：</span>}
                  <StickerText text={reply.text} />
                </p>
              )}
              {reply.images.map((src, i) => (
                <picture key={src}>
                  <PreviewImage
                    src={src}
                    alt={'第 ' + (i + 1) + ' 张回复图片'}
                    width={128}
                    height={128}
                    style={{ height: 'auto' }}
                  />
                </picture>
              ))}
              {logged && (
                <div className={daily.replyActions}>
                  <button
                    ref={target === reply.id ? replyButton : undefined}
                    type="button"
                    className={daily.cardAction}
                    aria-label={'回复 ' + reply.author + '，' + reply.replyCount + ' 条回复'}
                    aria-expanded={target === reply.id}
                    onClick={() => replyTo(target === reply.id ? undefined : reply.id)}
                  >
                    <DailyActionIcon kind="reply" active={target === reply.id} />
                    {reply.replyCount}
                  </button>
                </div>
              )}
              {logged && target === reply.id && (
                <DailyPreviewEditor
                  active
                  variant="reply"
                  imageKind="wish-reply"
                  onPublish={(submission) => publish(submission, reply.id)}
                  onCancel={() => {
                    replyButton.current?.focus({ preventScroll: true });
                    replyTo(undefined);
                  }}
                />
              )}
            </div>
          </li>
        ))}
      </ul>
      {loading ? (
        <p role="status">正在加载回复…</p>
      ) : (
        error && (
          <p role="alert">
            {error}{' '}
            <button type="button" className="wb-cancel" onClick={retry}>
              重试
            </button>
          </p>
        )
      )}
      {rows && rows.later > 0 && (
        <button className="wb-cancel" type="button" disabled={loading} onClick={() => more('after')}>
          查看更多回复（还剩 {rows.later} 条）
        </button>
      )}
    </section>
  );
}
