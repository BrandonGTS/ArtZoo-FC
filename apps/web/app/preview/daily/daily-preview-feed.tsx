'use client';

import { isMemberId as isUuid } from '@artzoo/domain';
import { useDailyFeed, type DailyNotice } from './use-daily-feed';
import { dailyChanged, useDailyReplies } from './use-daily-replies';
import { publishDaily, type DailyPreviewSubmission } from './daily-publish';
import type { Post as PreviewPost, Reply as PreviewReply, Removal } from './daily-feed-client';
import { usePreviewAccount } from '../profile/preview-account';
import { usePreviewIdentity } from '../profile/preview-identity';
import AuthorAvatar, { AuthorProfiles } from '../members/author-avatar';
import PostPhotos from './post-photos';
import { ConfigProvider } from 'antd';
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode
} from 'react';
import { useHydrated } from '../../../components/account/use-hydrated';
import { CollectionSearch, ListPagination } from '../../../components/collection-controls';
import DailyActionIcon from '../../../components/daily/daily-action-icon';
import DailyToolbarIcon from '../../../components/daily/daily-toolbar-icon';
import { PreviewManagementMenu, PreviewDeleteDialog } from '../../../components/content-moderation-dialog';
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
import DailyPreviewEditor, { MemberPicker } from './daily-preview-editor';
import MenuIcon from '../profile/menu-icon';
import styles from './daily-preview.module.css';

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
  const text = post.body;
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
      <AuthorAvatar name={post.author} id={post.authorId} src={post.avatar} />
      <PostByline {...post} />
      {text &&
        (detail ? (
          <p className={styles.detailText}>{content}</p>
        ) : (
          <div className={styles.postExcerpt}>
            <p ref={previewRef} className={styles.postBody}>
              {content}
            </p>
            {(post.truncated || truncated || excerptStart > 0) && (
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
  onLike(): Promise<void>;
  onReplyLike(reply: PreviewReply): Promise<void>;
  onRequestDelete(reason?: string, reply?: PreviewReply): void;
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
  onLike(): Promise<void>;
}) {
  const { logged, hintLogin } = usePreviewIdentity();
  const countId = useId();
  const [busy, setBusy] = useState(false);

  return (
    <button
      type="button"
      className={styles.cardAction}
      aria-label={label}
      aria-pressed={liked}
      aria-describedby={countId}
      aria-busy={busy}
      aria-disabled={busy}
      onClick={async () => {
        if (!logged) return hintLogin('点赞');
        if (busy) return;
        setBusy(true);
        try {
          await onLike();
        } finally {
          setBusy(false);
        }
      }}
    >
      <DailyActionIcon kind="like" active={liked} />
      <span id={countId}>{count}</span>
    </button>
  );
}

function PostActions({
  post,
  panel,
  onLike
}: {
  post: PreviewPost;
  panel: ReplyPanel;
  onLike(): Promise<void>;
}) {
  const liked = post.liked ?? false;

  return (
    <footer className={styles.counts}>
      <button
        type="button"
        className={styles.cardAction}
        aria-label={'回复 ' + post.replyCount}
        aria-expanded={panel.open}
        aria-controls={panel.id}
        onClick={panel.toggle}
      >
        <DailyActionIcon kind="reply" active={panel.open} />
        {post.replyCount}
      </button>
      <LikeButton count={post.likes} liked={liked} onLike={onLike} />
    </footer>
  );
}

function ReplyItem({
  reply,
  publish,
  active,
  onLike,
  onRequestDelete,
  menuDisabled
}: {
  reply: PreviewReply;
  publish(submission: DailyPreviewSubmission): Promise<void>;
  active: boolean;
  onLike(): Promise<void>;
  onRequestDelete(reason?: string): void;
  menuDisabled: boolean;
}) {
  const { logged, hintLogin } = usePreviewIdentity();
  const { access } = usePreviewAccount();
  const [editor, setEditor] = useState<'open' | 'collapsed' | null>(null);
  const editorId = useId();
  const replyButton = useRef<HTMLButtonElement>(null);
  const { author, body, photos, liked, replyTo, depth, replyCount } = reply;
  const open = logged && editor === 'open';

  function closeEditor() {
    setEditor(null);
    replyButton.current?.focus();
  }

  return (
    <li
      className={styles.replyItem}
      style={{ '--reply-depth': depth } as CSSProperties}
      tabIndex={-1}
      data-reply-id={reply.id}
    >
      <AuthorAvatar name={reply.author} id={reply.authorId} src={reply.avatar} />
      <div className={styles.replyCopy}>
        <div className={`${styles.replyMenu} ${controlStyles.menu}`}>
          <PreviewManagementMenu
            label={author + '的回复管理操作'}
            canDelete={reply.mine}
            canModerate={!reply.mine}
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
            onClick={() => (logged ? setEditor(open ? 'collapsed' : 'open') : hintLogin('回复日常'))}
          >
            <DailyActionIcon kind="reply" active={open} />
            {replyCount}
          </button>
          <LikeButton
            label={'给 ' + author + ' 的回复点赞'}
            count={reply.likes}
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
              onPublish={async (submission) => {
                await publish(submission);
                setEditor(null);
              }}
            />
          </>
        )}
      </div>
    </li>
  );
}

function RequestState({ error, retry, loading }: { error?: string; retry(): void; loading: boolean }) {
  if (loading)
    return (
      <p className={styles.requestState} role="status">
        正在加载…
      </p>
    );
  if (!error) return null;
  return (
    <div className={styles.requestState} role="alert">
      {error}{' '}
      <button type="button" className={styles.cancelButton} onClick={retry}>
        重试
      </button>
    </div>
  );
}

function PostReplies({
  postId,
  locate,
  ready = true,
  panel,
  onReplyLike,
  onRequestDelete,
  menuDisabled
}: Pick<PostInteractions, 'onReplyLike' | 'onRequestDelete' | 'menuDisabled'> & {
  postId: string;
  locate?: string;
  ready?: boolean;
  panel: ReplyPanel;
}) {
  const { viewerId: viewer } = usePreviewAccount();
  const { source, list, rows, error, loading, more, retry } = useDailyReplies(
    viewer,
    postId,
    panel.open,
    ready,
    locate
  );
  const warning = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    if (!ready || !panel.open || !rows?.missing) return;
    warning.current?.focus({ preventScroll: true });
    warning.current?.scrollIntoView({ block: 'nearest' });
  }, [ready, panel.open, rows?.missing]);
  const [mounted, mount] = useState(panel.open);
  if (!mounted && !panel.open) return <section id={panel.id} hidden />;
  if (!mounted) mount(true);
  async function publish(submission: DailyPreviewSubmission, parentId?: string) {
    const result = await publishDaily(submission, postId, parentId);
    dailyChanged({ viewer, postId, replyId: result.id, action: 'publish', source });
  }
  return (
    <section
      className={styles.replySection}
      id={panel.id}
      aria-label="回复区"
      tabIndex={-1}
      hidden={!panel.open}
    >
      <DailyPreviewComposer variant="reply" active={panel.open} onPublish={publish} />
      {rows?.missing && (
        <p ref={warning} tabIndex={-1} className={styles.requestState} role="status">
          这条回复已删除。
        </p>
      )}
      {rows && rows.earlier > 0 && (
        <button
          type="button"
          className={styles.cancelButton}
          disabled={loading}
          onClick={() => more('before')}
        >
          查看更早回复（还剩 {rows.earlier} 条）
        </button>
      )}
      {rows && rows.items.length > 0 && (
        <ul ref={list} className={styles.replyList} aria-label="回复列表">
          {rows.items.map((reply) => (
            <ReplyItem
              key={reply.id}
              reply={reply}
              active={panel.open}
              publish={(submission) => publish(submission, reply.id)}
              onLike={() => onReplyLike(reply)}
              onRequestDelete={(reason) => onRequestDelete(reason, reply)}
              menuDisabled={menuDisabled}
            />
          ))}
        </ul>
      )}
      <RequestState loading={loading} error={error} retry={retry} />
      {rows && rows.later > 0 && (
        <button
          type="button"
          className={styles.cancelButton}
          disabled={loading}
          onClick={() => more('after')}
        >
          查看更多回复（还剩 {rows.later} 条）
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
          canDelete={post.mine}
          canModerate={!post.mine}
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
        postId={post.id}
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
  const [ready, setReady] = useState(false);

  return (
    <PaperModal
      title="分享详情"
      afterOpenChange={setReady}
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
          canDelete={post.mine}
          canModerate={!post.mine}
          onRequestDelete={onRequestDelete}
          menuDisabled={menuDisabled}
        />
      </div>
      <div
        className={`${styles.postDetail} ${homeStyles.previewScrollbar}`}
        tabIndex={0}
        role="region"
        aria-label="完整分享内容"
      >
        <PostContent post={post} detail searchPattern={searchPattern} />
        <PostPhotos photos={post.photos} />
        <PostActions post={post} panel={panel} onLike={onLike} />
        <PostReplies
          locate={locate}
          ready={ready}
          postId={post.id}
          panel={panel}
          onReplyLike={onReplyLike}
          onRequestDelete={onRequestDelete}
          menuDisabled={menuDisabled}
        />
      </div>
    </PaperModal>
  );
}

export default function DailyPreviewFeed({ notice, memberId }: { notice?: DailyNotice; memberId?: string }) {
  const { notify, contextHolder } = useFeedbackMessage();
  const feed = useDailyFeed(memberId, notice, (message) => notify('error', message));
  const {
    viewer: identity,
    access,
    query,
    setQuery,
    keyword,
    search,
    clearSearch,
    list,
    detail,
    id,
    locate
  } = feed;
  const { dialog, ready } = usePreviewIdentity();
  const hydrated = useHydrated();
  const detailPost = detail.data;
  const [authorOpen, showAuthors] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Removal>();
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const postsListRef = useRef<HTMLUListElement>(null);
  const deleteReturnFocus = useRef<HTMLElement | null>(null);
  const scope = identity + ':' + id;
  const [previous, remember] = useState(scope);
  if (previous !== scope) {
    remember(scope);
    setDeleteOpen(false);
  }
  const searchPattern = keyword
    ? new RegExp(keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu')
    : undefined;
  const visiblePosts = list.data?.items ?? [];
  function interactions(post: PreviewPost): PostInteractions {
    return {
      post,
      menuDisabled: deleteOpen,
      onLike: () => feed.like(post),
      onReplyLike: (reply) => feed.like(post, reply),
      onRequestDelete(reason, reply) {
        const target = reply ?? post;
        if (!access.signed || (!target.mine && !access.admin) || target.mine !== (reason === undefined))
          return;
        const focused = document.activeElement;
        deleteReturnFocus.current = focused instanceof HTMLElement ? focused : null;
        setDeleteTarget({
          postId: post.id,
          replyId: reply?.id,
          version: target.version,
          reason,
          requestId: crypto.randomUUID()
        });
        setDeleteOpen(true);
      }
    };
  }
  async function confirmDelete() {
    if (!deleteTarget || !deleteOpen || busy) return;
    setBusy(true);
    try {
      if (await feed.remove(deleteTarget)) setDeleteOpen(false);
    } finally {
      setBusy(false);
    }
  }

  function restoreDeleteFocus() {
    const target = deleteReturnFocus.current;
    deleteReturnFocus.current = null;
    if (target?.isConnected) target.focus();
    else postsListRef.current?.closest<HTMLElement>('[role="dialog"], [data-preview-page]')?.focus();
  }

  const unavailable = !!id && (!isUuid(id) || detail.code === 'NOT_FOUND');
  if (feed.directId && unavailable) return <MissingState target="日常" back={feed.close} />;

  const heading = (
    <>
      <PreviewHeader>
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
              {access.signed && (
                <div className={styles.authorFilter} data-active={!!feed.author}>
                  <button
                    type="button"
                    aria-haspopup="dialog"
                    aria-expanded={authorOpen}
                    onClick={() => showAuthors(true)}
                    title={feed.author?.label}
                  >
                    <span>{feed.author?.label ?? '按作者'}</span>
                    <MenuIcon name="down" />
                  </button>
                  {feed.author && (
                    <button type="button" aria-label="清除作者筛选" onClick={() => feed.filterAuthor()}>
                      ×
                    </button>
                  )}
                  <PaperModal
                    title="按作者筛选"
                    width={420}
                    open={authorOpen}
                    destroyOnHidden
                    footer={null}
                    onCancel={() => showAuthors(false)}
                  >
                    <MemberPicker
                      author
                      choose={(id, label) => {
                        feed.filterAuthor({ id, label });
                        showAuthors(false);
                      }}
                    />
                  </PaperModal>
                </div>
              )}
              <CollectionSearch
                className={styles.searchField}
                query={query}
                onQueryChange={setQuery}
                onSearch={search}
                onClear={clearSearch}
                maxLength={200}
                searchLabel="搜索分享"
                placeholder="搜索分享"
              />
            </ConfigProvider>
          </search>
        </div>
      </PreviewHeader>
      {access.signed && <DailyPreviewComposer key={identity} onPublish={feed.publish} />}
    </>
  );
  const cards = (
    <>
      {!memberId && heading}
      <ul ref={postsListRef} className={styles.posts} aria-label="分享列表">
        {visiblePosts.map((post) => (
          <li key={post.id}>
            <DailyPreviewCard
              {...interactions(post)}
              searchPattern={searchPattern}
              onOpen={() => feed.open(post.id)}
            />
          </li>
        ))}
      </ul>
      {!list.data && (
        <RequestState loading={list.loading || !ready} error={list.error} retry={list.refresh} />
      )}
      {list.data && !list.data.total && (
        <EmptyList clear={keyword || feed.author ? feed.resetFilters : undefined}>
          {keyword
            ? '没有找到匹配的分享'
            : feed.author
              ? '这位作者还没有发布日常'
              : memberId
                ? '还没有发布日常'
                : '暂无分享'}
        </EmptyList>
      )}
      <span className={styles.visuallyHidden} role="status">
        {(keyword || feed.author) && list.data?.total ? `找到 ${list.data.total} 条分享。` : ''}
      </span>
      <ListPagination
        numbered
        label="日常分享分页"
        page={list.data?.page ?? 1}
        totalPages={list.data?.totalPages ?? 0}
        loading={list.loading}
        onPageChange={feed.setPage}
        getScrollContainer={(navigation) =>
          navigation.closest<HTMLElement>('.ant-modal-body, [data-preview-page]')
        }
      />
    </>
  );
  return (
    <AuthorProfiles displayed={memberId}>
      {contextHolder}
      {!notice && cards}
      <ConfigProvider theme={artzooTheme} button={{ autoInsertSpace: false }}>
        <PreviewDeleteDialog
          kind={deleteTarget?.replyId ? '回复' : '分享'}
          open={deleteOpen}
          busy={busy}
          onCancel={() => setDeleteOpen(false)}
          onConfirm={confirmDelete}
          afterClose={restoreDeleteFocus}
        />
      </ConfigProvider>
      {hydrated && ready && id && !detailPost && (
        <PaperModal
          open
          title={unavailable ? '分享暂时无法查看' : '分享详情'}
          footer={null}
          onCancel={feed.close}
        >
          {unavailable ? (
            '这条日常已无法查看。'
          ) : (
            <RequestState loading={detail.loading} error={detail.error} retry={detail.refresh} />
          )}
        </PaperModal>
      )}
      {hydrated && detailPost && (
        <DailyPreviewDetail
          key={detailPost.id + ':' + locate}
          {...interactions(detailPost)}
          searchPattern={searchPattern}
          open
          locate={locate}
          onClose={feed.close}
          menuDisabled={deleteOpen || !!dialog}
        />
      )}
    </AuthorProfiles>
  );
}
