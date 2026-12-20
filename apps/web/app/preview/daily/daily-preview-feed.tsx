'use client';

import { useListState } from '../list-history';
import { usePreviewAccount } from '../profile/preview-account';
import { usePreviewIdentity } from '../profile/preview-identity';
import AuthorAvatar, { AuthorProfiles } from '../members/author-avatar';
import { usePathname, useSearchParams } from 'next/navigation';
import { closeDetail, openDetail } from '../list-navigation';
import { postsFor, type PreviewPost, type PreviewReply } from './daily-session';
import PostPhotos from './post-photos';
import { ConfigProvider } from 'antd';
import {
  createContext,
  useContext,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode
} from 'react';
import { CollectionSearch, ListPagination } from '../../../components/collection-controls';
import DailyActionIcon from '../../../components/daily/daily-action-icon';
import DailyToolbarIcon from '../../../components/daily/daily-toolbar-icon';
import { PreviewManagementMenu, PreviewDeleteDialog } from '../preview-management';
import { artzooTheme } from '../../../components/astra-theme';
import { stickerLabelText } from '../../../components/stickers/sticker-codec';
import StickerText from '../../../components/stickers/sticker-text';
import PaperModal from '../../../components/ui/paper-modal';
import { useFeedbackMessage } from '../../../components/use-feedback-message';
import homeStyles from '../home/home-preview.module.css';
import { formatPreviewDateTime } from '../preview-format';
import { EmptyList, MissingState } from '../page-state';
import PreviewHeader from '../preview-header';
import controlStyles from '../preview-icon-controls.module.css';
import DailyPreviewComposer from './daily-preview-composer';
import DailyPreviewEditor from './daily-preview-editor';
import styles from './daily-preview.module.css';

type DeleteTarget = { postId: string; replyId?: string };

const POSTS_PER_PAGE = 5;
const graphemeSegmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter() : undefined;

function PostByline({ author, createdAt, location }: Pick<PreviewPost, 'author' | 'createdAt' | 'location'>) {
  return (
    <header className={styles.byline}>
      <div className={styles.person}>
        <span className={styles.authorName}>{author}</span>
        {location && (
          <span className={styles.location}>
            <DailyToolbarIcon kind="server" />
            {location}
          </span>
        )}
      </div>
      <time dateTime={createdAt}>{formatPreviewDateTime(createdAt).label}</time>
    </header>
  );
}

function postText({ title, body }: PreviewPost) {
  return [title, body].filter(Boolean).join('\n');
}

function excerptStartNearMatch(text: string, { start, end }: { start: number; end: number }) {
  const openingBudget = 16;
  if (end <= openingBudget && text.slice(0, start).split('\n').length <= 2) return 0;

  // Keep the hit near the first line at narrow widths and give long hits more room.
  const contextLimit = Math.max(0, Math.min(6, openingBudget - (end - start)));
  if (!contextLimit || !start) return start;

  const lineStart = text.lastIndexOf('\n', start - 1) + 1;
  const context = text.slice(lineStart, start);
  const characters = graphemeSegmenter
    ? Array.from(graphemeSegmenter.segment(context), ({ segment }) => segment)
    : Array.from(context);
  return start - characters.slice(-contextLimit).join('').length;
}

function PostContent({
  post,
  detail = false,
  searchPattern,
  actions
}: {
  post: PreviewPost;
  detail?: boolean;
  searchPattern?: RegExp;
  actions?: ReactNode;
}) {
  const previewRef = useRef<HTMLParagraphElement>(null);
  const [truncated, setTruncated] = useState(false);
  const text = postText(post);
  const readableText = searchPattern ? stickerLabelText(text) : '';
  const highlights =
    searchPattern &&
    Array.from(readableText.matchAll(searchPattern), (match) => ({
      start: match.index,
      end: match.index + match[0].length
    }));
  const firstMatch = highlights?.[0];
  const excerptStart = !detail && firstMatch ? excerptStartNearMatch(readableText, firstMatch) : 0;

  useLayoutEffect(() => {
    const preview = previewRef.current;
    if (!preview) return;

    const measure = () => setTruncated(preview.scrollHeight > preview.clientHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(preview);
    document.fonts.addEventListener('loadingdone', measure);
    return () => {
      observer.disconnect();
      document.fonts.removeEventListener('loadingdone', measure);
    };
  }, [text, excerptStart]);

  const content = <StickerText text={text} highlights={highlights} excerptStart={excerptStart} />;

  return (
    <div className={styles.copy}>
      <AuthorAvatar id={post.authorId} src={post.avatar} />
      <PostByline {...post} />
      {text &&
        (detail ? (
          <p className={styles.detailText}>{content}</p>
        ) : (
          <div className={styles.postExcerpt}>
            <p ref={previewRef} className={styles.postBody}>
              {content}
            </p>
            {(truncated || excerptStart > 0) && (
              <span className={styles.fullPostHint} aria-hidden="true">
                查看全文
              </span>
            )}
          </div>
        ))}
      {actions}
    </div>
  );
}

type ReplyPanel = {
  id: string;
  open: boolean;
  toggle(): void;
};

type PostInteractions = {
  post: PreviewPost;
  onLike(): void;
  onReplyLike(replyId: string): void;
  onRequestDelete(replyId?: string): void;
  menuDisabled: boolean;
};

function useReplyPanel(initiallyOpen = false): ReplyPanel {
  const id = useId();
  const [open, setOpen] = useState(initiallyOpen);
  return { id, open, toggle: () => setOpen((current) => !current) };
}

function LikeButton({
  count,
  liked,
  label = '点赞',
  onLike
}: {
  count: number;
  liked: boolean;
  label?: string;
  onLike(): void;
}) {
  const { logged, loginFor } = usePreviewIdentity();
  const countId = useId();

  return (
    <button
      type="button"
      className={styles.cardAction}
      aria-label={label}
      aria-pressed={liked}
      aria-describedby={countId}
      onClick={logged ? onLike : () => loginFor('这条日常')}
    >
      <DailyActionIcon kind="like" active={liked} />
      <span id={countId}>{count}</span>
    </button>
  );
}

function PostActions({ post, panel, onLike }: { post: PreviewPost; panel: ReplyPanel; onLike(): void }) {
  const liked = post.liked ?? false;

  return (
    <footer className={styles.counts}>
      <button
        type="button"
        className={styles.cardAction}
        aria-label={'回复 ' + post.replies.length}
        aria-expanded={panel.open}
        aria-controls={panel.id}
        onClick={panel.toggle}
      >
        <DailyActionIcon kind="reply" active={panel.open} />
        {post.replies.length}
      </button>
      <LikeButton count={post.likes + (post.likedBy?.length ?? 0)} liked={liked} onLike={onLike} />
    </footer>
  );
}

function ReplyItem({
  reply,
  replyTo,
  depth,
  replyCount,
  active,
  onLike,
  onRequestDelete,
  menuDisabled
}: {
  reply: PreviewReply;
  replyTo?: string;
  depth: number;
  replyCount: number;
  active: boolean;
  onLike(): void;
  onRequestDelete(): void;
  menuDisabled: boolean;
}) {
  const { logged, loginFor } = usePreviewIdentity();
  const { access } = usePreviewAccount();
  const [editor, setEditor] = useState<'open' | 'collapsed' | null>(null);
  const editorId = useId();
  const replyButton = useRef<HTMLButtonElement>(null);
  const { author, body, photos, liked = false } = reply;
  const open = logged && editor === 'open';

  function closeEditor() {
    setEditor(null);
    replyButton.current?.focus();
  }

  return (
    <li
      className={styles.replyItem}
      style={{ '--reply-depth': depth } as CSSProperties}
      data-reply-id={reply.id}
    >
      <AuthorAvatar id={reply.authorId} src={reply.avatar} />
      <div className={styles.replyCopy}>
        <div className={`${styles.replyMenu} ${controlStyles.menu}`}>
          <PreviewManagementMenu
            label={author + '的回复管理操作'}
            canDelete={!!reply.mine}
            onRequestDelete={onRequestDelete}
            menuDisabled={menuDisabled}
          />
        </div>
        <PostByline {...reply} />
        {(body || replyTo) && (
          <p>
            {replyTo && <span className={styles.replyTarget}>回复 {replyTo}：</span>}
            <StickerText text={body} />
          </p>
        )}
        <PostPhotos photos={photos} />
        <div className={styles.replyActions}>
          <button
            ref={replyButton}
            type="button"
            className={styles.cardAction}
            aria-label={'回复 ' + author + '，' + replyCount + ' 条回复'}
            aria-expanded={open}
            aria-controls={editorId}
            onClick={() =>
              logged ? setEditor(open ? 'collapsed' : 'open') : loginFor('这条日常', () => setEditor('open'))
            }
          >
            <DailyActionIcon kind="reply" active={open} />
            {replyCount}
          </button>
          <LikeButton
            label={'给 ' + author + ' 的回复点赞'}
            count={reply.likedBy?.length ?? 0}
            liked={liked}
            onLike={onLike}
          />
        </div>
      </div>
      <div
        className={styles.replyInlineEditor}
        id={editorId}
        role="group"
        aria-label={'回复 ' + author}
        hidden={!open}
      >
        {logged && editor !== null && (
          <>
            <p className={styles.replyTarget}>回复 {author}</p>
            <DailyPreviewEditor
              key={access.accountId}
              variant="reply"
              active={active && open}
              onCancel={closeEditor}
            />
          </>
        )}
      </div>
    </li>
  );
}

const replyBatch = 24;

function PostReplies({
  replies,
  locate,
  panel,
  onReplyLike,
  onRequestDelete,
  menuDisabled
}: Pick<PostInteractions, 'onReplyLike' | 'onRequestDelete' | 'menuDisabled'> & {
  replies: readonly PreviewReply[];
  locate?: string;
  panel: ReplyPanel;
}) {
  // Mount on first expansion. Keep editors alive when the thread collapses again.
  const [limit, setLimit] = useState(panel.open ? replyBatch : 0);
  if (!limit && !panel.open) return <section id={panel.id} hidden />;
  if (!limit) setLimit(replyBatch);
  const visible = locate ? Math.max(limit, replies.findIndex((r) => r.id === locate) + 1) : limit;
  const replyById = new Map<string, { author: string; depth: number }>();
  const replyCounts = new Map<string, number>();

  for (const { id, author, parentId } of replies) {
    const parent = parentId ? replyById.get(parentId) : undefined;
    replyById.set(id, { author, depth: parent ? parent.depth + 1 : 0 });
    if (parentId) replyCounts.set(parentId, (replyCounts.get(parentId) ?? 0) + 1);
  }

  return (
    <section
      className={styles.replySection}
      id={panel.id}
      aria-label="回复区"
      tabIndex={-1}
      hidden={!panel.open}
    >
      <DailyPreviewComposer variant="reply" active={panel.open} />
      {replies.length > 0 && (
        <ul className={styles.replyList} aria-label="回复列表">
          {replies.slice(0, visible).map((reply) => (
            <ReplyItem
              key={reply.id}
              reply={reply}
              replyTo={reply.parentId ? replyById.get(reply.parentId)?.author : undefined}
              depth={replyById.get(reply.id)?.depth ?? 0}
              replyCount={replyCounts.get(reply.id) ?? 0}
              active={panel.open}
              onLike={() => onReplyLike(reply.id)}
              onRequestDelete={() => onRequestDelete(reply.id)}
              menuDisabled={menuDisabled}
            />
          ))}
        </ul>
      )}
      {visible < replies.length && (
        <button
          type="button"
          className={styles.cancelButton}
          onClick={(event) => {
            const list = event.currentTarget.previousElementSibling;
            setLimit(visible + replyBatch);
            requestAnimationFrame(() =>
              list?.children[visible]?.querySelector<HTMLElement>('button')?.focus({ preventScroll: true })
            );
          }}
        >
          查看更多回复（还剩 {replies.length - visible} 条）
        </button>
      )}
    </section>
  );
}

function DailyPreviewCard({
  post,
  searchPattern,
  onOpen,
  onLike,
  onReplyLike,
  onRequestDelete,
  menuDisabled
}: PostInteractions & { onOpen(): void; searchPattern?: RegExp }) {
  const panel = useReplyPanel();

  return (
    <article className={styles.card}>
      <button
        className={styles.openPost}
        type="button"
        aria-label={'查看 ' + post.author + ' ' + formatPreviewDateTime(post.createdAt).label + ' 的分享详情'}
        aria-haspopup="dialog"
        onClick={onOpen}
      />
      <div className={`${styles.cardMenu} ${controlStyles.menu}`}>
        <PreviewManagementMenu
          label={post.author + '的管理操作'}
          canDelete={!!post.mine}
          onRequestDelete={onRequestDelete}
          menuDisabled={menuDisabled}
        />
      </div>
      <PostContent
        post={post}
        searchPattern={searchPattern}
        actions={<PostActions post={post} panel={panel} onLike={onLike} />}
      />
      <PostPhotos photos={post.photos} compact />
      <PostReplies
        replies={post.replies}
        panel={panel}
        onReplyLike={onReplyLike}
        onRequestDelete={onRequestDelete}
        menuDisabled={menuDisabled}
      />
    </article>
  );
}

function cycleDetailFocus(event: KeyboardEvent<HTMLDivElement>) {
  if (event.key !== 'Tab' || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;

  const target = event.target;
  if (!(target instanceof HTMLElement)) return;

  const dialog = event.currentTarget.querySelector<HTMLElement>('[role="dialog"]');
  if (!dialog || target.closest('[role="dialog"]') !== dialog) return;

  const controls = Array.from(
    dialog.querySelectorAll<HTMLElement>(
      'a[href], button, input, select, textarea, [tabindex], [contenteditable]'
    )
  ).filter((control) => {
    const canTab =
      control.tabIndex >= 0 ||
      (control.hasAttribute('contenteditable') &&
        !control.hasAttribute('tabindex') &&
        control.isContentEditable);
    return (
      canTab &&
      !control.matches(':disabled') &&
      !control.closest('[inert], [hidden], [aria-hidden="true"]') &&
      control.getClientRects().length > 0 &&
      getComputedStyle(control).visibility === 'visible'
    );
  });
  const first = controls[0];
  const last = controls.at(-1);
  const boundary = event.shiftKey ? first : last;
  const next = event.shiftKey ? last : first;

  if (!next || (target !== boundary && !(event.shiftKey && target === dialog))) return;

  event.preventDefault();
  event.stopPropagation();
  next.focus();
}

function DailyPreviewDetail({
  post,
  locate,
  searchPattern,
  open,
  onClose,
  onLike,
  onReplyLike,
  onRequestDelete,
  menuDisabled
}: PostInteractions & { locate?: string; open: boolean; onClose(): void; searchPattern?: RegExp }) {
  const panel = useReplyPanel(true);
  const region = useRef<HTMLDivElement>(null);

  return (
    <PaperModal
      title="分享详情"
      afterOpenChange={(visible) => {
        if (!visible || !locate) return;
        const row = region.current?.querySelector<HTMLElement>(
          '[data-reply-id="' + CSS.escape(locate) + '"]'
        );
        if (!row) return;
        row.scrollIntoView({ block: 'nearest' });
        if (!matchMedia('(prefers-reduced-motion: reduce)').matches)
          row.animate([{ background: 'var(--wish)' }, { background: 'transparent' }], 1800);
      }}
      closeIcon={<span className={controlStyles.closeIcon} aria-hidden="true" />}
      width={840}
      open={open}
      onCancel={onClose}
      footer={null}
      keyboard={!menuDisabled}
      focusable={{ trap: !menuDisabled }}
      wrapProps={{
        inert: menuDisabled,
        onKeyDownCapture: open && !menuDisabled ? cycleDetailFocus : undefined
      }}
      destroyOnHidden
      className={homeStyles.previewDialog + ' ' + styles.detailDialog}
      classNames={{
        close: controlStyles.close,
        container: styles.detailFrame,
        header: styles.visuallyHidden,
        body: styles.detailBody
      }}
      styles={{
        container: {
          background: 'var(--cream)',
          paddingBlockStart: '2.5rem',
          paddingInlineStart: 'clamp(0.875rem, 1.5vw, 1.25rem)',
          paddingInlineEnd: '0.75rem'
        },
        close: {
          insetBlockStart: 'var(--detail-control-top)',
          insetInlineEnd: 'var(--detail-control-end)'
        }
      }}
    >
      <div className={`${styles.detailMenu} ${controlStyles.menu}`}>
        <PreviewManagementMenu
          label={post.author + '的管理操作'}
          canDelete={!!post.mine}
          onRequestDelete={onRequestDelete}
          menuDisabled={menuDisabled}
        />
      </div>
      <div
        className={`${styles.postDetail} ${homeStyles.previewScrollbar}`}
        tabIndex={0}
        role="region"
        ref={region}
        aria-label="完整分享内容"
      >
        {locate && !post.replies.some((r) => r.id === locate) && (
          <p className={styles.missing} role="status">
            这条回复已删除。
          </p>
        )}
        <PostContent post={post} detail searchPattern={searchPattern} />
        <PostPhotos photos={post.photos} />
        <PostActions post={post} panel={panel} onLike={onLike} />
        <PostReplies
          locate={locate}
          replies={post.replies}
          panel={panel}
          onReplyLike={onReplyLike}
          onRequestDelete={onRequestDelete}
          menuDisabled={menuDisabled}
        />
      </div>
    </PaperModal>
  );
}

const Session = createContext<readonly PreviewPost[]>([]);
export function DailySession({
  children,
  posts = []
}: {
  children: ReactNode;
  posts?: readonly PreviewPost[];
}) {
  return <Session.Provider value={posts}>{children}</Session.Provider>;
}

type DailyNotice = { postId: string; replyId?: string; close(): void };

export default function DailyPreviewFeed({ notice, memberId }: { notice?: DailyNotice; memberId?: string }) {
  const { notify, contextHolder } = useFeedbackMessage();
  const records = useContext(Session);
  const path = usePathname();
  const params = useSearchParams();
  const directId = !memberId && !notice && path.startsWith('/daily/') ? path.slice('/daily/'.length) : null;
  const { access, community } = usePreviewAccount();
  const { dialog } = usePreviewIdentity();
  const identity = access.accountId;
  const posts = postsFor(records, identity, community, memberId);
  const [requestedPage, setPage] = useListState('requestedPage', 1, !memberId && !notice);
  const [query, setQuery] = useListState('query', '', !memberId && !notice);
  const [keyword, setKeyword] = useListState('keyword', '', !memberId && !notice);
  const [detailPostId, setDetailPostId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);

  const postsListRef = useRef<HTMLUListElement>(null);
  const deleteReturnFocus = useRef<HTMLElement | null>(null);
  const [previous, remember] = useState(identity + access.admin);
  if (previous !== identity + access.admin) {
    remember(identity + access.admin);
    setDeleteOpen(false);
  }
  const searchPattern = keyword
    ? new RegExp(keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu')
    : undefined;
  const matchingPosts = searchPattern
    ? posts.filter((post) => stickerLabelText(postText(post)).search(searchPattern) !== -1)
    : posts;
  const totalPages = Math.max(1, Math.ceil(matchingPosts.length / POSTS_PER_PAGE));
  const page = Math.min(requestedPage, totalPages);
  const pageOffset = (page - 1) * POSTS_PER_PAGE;
  const visiblePosts = matchingPosts.slice(pageOffset, pageOffset + POSTS_PER_PAGE);
  const detailPost = posts.find((post) => post.id === (notice?.postId ?? directId ?? detailPostId));

  function search(value: string) {
    setKeyword(value.trim());
    setPage(1);
  }

  function clearSearch() {
    setQuery('');
    search('');
  }

  function requestDelete(postId: string, replyId?: string) {
    const focused = document.activeElement;
    deleteReturnFocus.current = focused instanceof HTMLElement ? focused : null;
    setDeleteTarget({ postId, replyId });
    setDeleteOpen(true);
  }

  function confirmDelete() {
    if (!deleteTarget || !deleteOpen) return;
    notify('error', '暂时无法删除，请稍后重试。');
    setDeleteOpen(false);
  }

  function restoreDeleteFocus() {
    const target = deleteReturnFocus.current;
    deleteReturnFocus.current = null;
    if (target?.isConnected) target.focus();
    else postsListRef.current?.closest<HTMLElement>('[role="dialog"], [data-preview-page]')?.focus();
  }

  function like() {
    notify('error', '暂时无法点赞，请稍后重试。');
  }

  if (directId && !detailPost) return <MissingState target="日常" back={() => closeDetail('/daily')} />;

  const heading = (
    <>
      <PreviewHeader announcement="暂无公告">
        <div className={homeStyles.hero + ' ' + styles.hero}>
          <h1 className={homeStyles.visuallyHidden}>公会日常</h1>
          <div
            className={homeStyles.title + ' ' + styles.title + ' ' + homeStyles.dailyTitle}
            lang="en"
            aria-hidden="true"
          >
            <span>
              Guild <em>Life</em>
            </span>
            <span className={homeStyles.dailyTitleMeasure}>
              <em />
            </span>
          </div>
          <p className={homeStyles.subtitle + ' ' + styles.subtitle} aria-hidden="true">
            公会日常
          </p>
          <search
            className={styles.shareSearch}
            aria-label="日常分享"
            onKeyDownCapture={(event) => {
              // Safari can deliver the confirming Enter after compositionend.
              if (event.key === 'Enter' && event.nativeEvent.keyCode === 229) event.stopPropagation();
            }}
          >
            <ConfigProvider theme={artzooTheme}>
              <CollectionSearch
                className={styles.searchField}
                query={query}
                onQueryChange={setQuery}
                onSearch={search}
                onClear={clearSearch}
                searchLabel="搜索分享"
                placeholder="搜索分享"
              />
            </ConfigProvider>
          </search>
        </div>
      </PreviewHeader>
      {access.signed && <DailyPreviewComposer key={identity} />}
    </>
  );
  const feed = (
    <>
      {!memberId && heading}
      <ul ref={postsListRef} className={styles.posts} aria-label="分享列表">
        {visiblePosts.map((post) => (
          <li key={post.id}>
            <DailyPreviewCard
              post={post}
              searchPattern={searchPattern}
              onOpen={() => {
                if (memberId) setDetailPostId(post.id);
                else openDetail('/daily/' + encodeURIComponent(post.id));
              }}
              onLike={like}
              onReplyLike={like}
              onRequestDelete={(replyId) => requestDelete(post.id, replyId)}
              menuDisabled={deleteOpen}
            />
          </li>
        ))}
      </ul>
      {matchingPosts.length === 0 && (
        <EmptyList clear={keyword ? clearSearch : undefined}>
          {keyword ? '没有找到匹配的分享' : memberId ? '还没有发布日常' : '暂无分享'}
        </EmptyList>
      )}
      <span className={styles.visuallyHidden} role="status">
        {keyword && matchingPosts.length ? `找到 ${matchingPosts.length} 条分享。` : ''}
      </span>
      <ListPagination
        numbered
        label="日常分享分页"
        page={page}
        totalPages={totalPages}
        onPageChange={setPage}
        getScrollContainer={(navigation) =>
          navigation.closest<HTMLElement>('.ant-modal-body, [data-preview-page]')
        }
      />
    </>
  );
  return (
    <AuthorProfiles displayed={memberId}>
      {contextHolder}
      {!notice && feed}
      <ConfigProvider theme={artzooTheme} button={{ autoInsertSpace: false }}>
        <PreviewDeleteDialog
          kind={deleteTarget?.replyId ? '回复' : '分享'}
          open={deleteOpen}
          onCancel={() => setDeleteOpen(false)}
          onConfirm={confirmDelete}
          afterClose={restoreDeleteFocus}
        />
      </ConfigProvider>
      {notice && !detailPost && (
        <PaperModal open title="分享暂时无法查看" footer={null} onCancel={notice.close}>
          这条日常已无法查看。
        </PaperModal>
      )}
      {detailPost && (
        <DailyPreviewDetail
          key={detailPost.id}
          post={detailPost}
          searchPattern={searchPattern}
          open
          locate={notice?.replyId ?? (directId ? (params.get('commentId') ?? undefined) : undefined)}
          onClose={notice?.close ?? (directId ? () => closeDetail('/daily') : () => setDetailPostId(null))}
          onLike={like}
          onReplyLike={like}
          onRequestDelete={(replyId) => requestDelete(detailPost.id, replyId)}
          menuDisabled={deleteOpen || !!dialog}
        />
      )}
    </AuthorProfiles>
  );
}
