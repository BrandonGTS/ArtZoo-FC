'use client';

import { useListState } from '../list-history';
import { usePreviewAccount } from '../profile/preview-account';
import { usePreviewIdentity } from '../profile/preview-identity';
import AuthorAvatar, { AuthorProfiles } from '../members/author-avatar';
import { Deliveries } from '../messages/received';
import { useLocalPhotos } from '../preview-photos';
import {
  interact,
  postsFor,
  type DailyState,
  type Interaction,
  type PreviewPost,
  type PreviewReply
} from './daily-session';
import PostPhotos from './post-photos';
import { comment, sunset } from '../messages/inbox';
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
import { artzooTheme } from '../../../components/providers';
import { stickerLabelText } from '../../../components/stickers/sticker-codec';
import StickerText from '../../../components/stickers/sticker-text';
import PaperModal from '../../../components/ui/paper-modal';
import { useFeedbackMessage } from '../../../components/use-feedback-message';
import homeStyles from '../home/home-preview.module.css';
import { formatPreviewDateTime } from '../preview-format';
import { EmptyList } from '../page-state';
import PreviewHeader from '../preview-header';
import controlStyles from '../preview-icon-controls.module.css';
import DailyPreviewComposer from './daily-preview-composer';
import DailyPreviewEditor, { type DailyPreviewSubmission } from './daily-preview-editor';
import styles from './daily-preview.module.css';

type DeleteTarget = { postId: string; replyId?: string };

const POSTS_PER_PAGE = 5;
const graphemeSegmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter() : undefined;

const scenery = (...names: string[]) =>
  names.map((name) => ({
    id: name,
    name: '日常照片',
    url: '/artzoo/preview/profile/' + name + '.webp'
  }));

const samplePosts: readonly PreviewPost[] = [
  {
    id: 'sample-sunset',
    author: '松枝',
    authorId: 'writer-pine',
    createdAt: '2026-11-21T18:40:00+08:00',
    body: '海都的晚霞，今天也赶上了。',
    photos: scenery('sunset', 'bay'),
    replies: [
      {
        id: 'sunset-1',
        author: '浅湾',
        authorId: 'writer-inlet',
        createdAt: '2026-11-21T18:43:00+08:00',
        body: '今天的云特别好看。'
      },
      {
        id: 'sunset-2',
        author: '栗子',
        authorId: 'writer-chestnut',
        createdAt: '2026-11-21T18:51:00+08:00',
        body: '下次我也去码头等晚霞！'
      }
    ],
    likes: 36
  },
  {
    id: 'sample-walk',
    author: '浅湾',
    authorId: 'writer-inlet',
    createdAt: '2026-11-21T17:20:00+08:00',
    title: '海都散步拍摄手记',
    body: '从码头走到上层甲板，记下三个适合看日落的地方。',
    photos: scenery('pier'),
    replies: [
      {
        id: 'walk-1',
        author: '澄叶',
        authorId: 'writer-leaf',
        createdAt: '2026-11-21T17:35:00+08:00',
        body: '记下了，下次从码头走一遍。'
      }
    ],
    likes: 24
  },
  {
    id: 'sample-treasure',
    author: '澄叶',
    authorId: 'writer-leaf',
    createdAt: '2026-11-21T16:05:00+08:00',
    body: '今晚有人一起挖宝吗？',
    replies: [
      {
        id: 'treasure-1',
        author: '松枝',
        authorId: 'writer-pine',
        createdAt: '2026-11-21T16:12:00+08:00',
        body: '我来，晚一点上线。'
      }
    ],
    likes: 21
  },
  {
    id: 'sample-lamp',
    author: '栗子',
    authorId: 'writer-chestnut',
    createdAt: '2026-11-21T14:30:00+08:00',
    title: '给部队房换了一盏灯',
    body: '试了几种灯光，最后把窗边留给了那盏暖色小灯。',
    photos: scenery('welcome'),
    replies: [
      {
        id: 'lamp-1',
        author: '浅湾',
        authorId: 'writer-inlet',
        createdAt: '2026-11-21T14:44:00+08:00',
        body: '暖色小灯和窗边很搭。'
      }
    ],
    likes: 18
  },
  {
    id: 'sample-market',
    author: '浅湾',
    authorId: 'writer-inlet',
    createdAt: '2026-11-21T12:15:00+08:00',
    body: '中午去了一趟格里达尼亚，顺手拍了市集旁的小路。',
    photos: scenery('flowers'),
    replies: [],
    likes: 9
  },
  {
    id: 'sample-fishing',
    author: '澄叶',
    authorId: 'writer-leaf',
    createdAt: '2026-11-21T10:50:00+08:00',
    body: '在湾边钓到一条新鱼，终于补齐了这一页图鉴。',
    replies: [],
    likes: 6
  },
  {
    id: 'coast',
    authorId: 'owner',
    author: '白桃乌龙',
    createdAt: '2026-11-20T18:55:00+08:00',
    body: sunset,
    photos: scenery('sunset', 'wave'),
    likes: 36,
    replies: [
      {
        id: 'coast-comment',
        authorId: 'traveler-5',
        author: '薄荷拿铁',
        createdAt: '2026-11-21T19:10:00+08:00',
        body: comment
      },
      {
        id: 'coast-cloud',
        author: '浅湾',
        authorId: 'writer-inlet',
        createdAt: '2026-11-20T19:00:00+08:00',
        body: '好漂亮！'
      }
    ]
  }
];

function PostByline({ author, createdAt, location }: Pick<PreviewPost, 'author' | 'createdAt' | 'location'>) {
  return (
    <header className={styles.byline}>
      <div className={styles.person}>
        <span className={styles.authorName}>{author}</span>
        <span className={styles.location}>
          <DailyToolbarIcon kind="server" />
          {location ?? '莫古力·神拳痕'}
        </span>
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
  onReply(submission: DailyPreviewSubmission, parentId?: string): void;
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
  onReply,
  onLike,
  onRequestDelete,
  menuDisabled
}: {
  reply: PreviewReply;
  replyTo?: string;
  depth: number;
  replyCount: number;
  active: boolean;
  onReply(submission: DailyPreviewSubmission): void;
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
              onPublish={(submission) => {
                onReply(submission);
                closeEditor();
              }}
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
  onReply,
  onReplyLike,
  onRequestDelete,
  menuDisabled
}: Pick<PostInteractions, 'onReply' | 'onReplyLike' | 'onRequestDelete' | 'menuDisabled'> & {
  replies: readonly PreviewReply[];
  locate?: string;
  panel: ReplyPanel;
}) {
  const [announcement, setAnnouncement] = useState('');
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

  function publishReply(submission: DailyPreviewSubmission, parentId?: string) {
    onReply(submission, parentId);
    setLimit(visible + 1);
    setAnnouncement('回复已发布，共 ' + (replies.length + 1) + ' 条回复。');
  }

  return (
    <section
      className={styles.replySection}
      id={panel.id}
      aria-label="回复区"
      tabIndex={-1}
      hidden={!panel.open}
    >
      <DailyPreviewComposer variant="reply" active={panel.open} onPublish={publishReply} />
      <span className={styles.visuallyHidden} role="status">
        {announcement}
      </span>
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
              onReply={(submission) => publishReply(submission, reply.id)}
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
  onReply,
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
        onReply={onReply}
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
  onReply,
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
          onReply={onReply}
          onReplyLike={onReplyLike}
          onRequestDelete={onRequestDelete}
          menuDisabled={menuDisabled}
        />
      </div>
    </PaperModal>
  );
}

function usePostSession() {
  const [state, setState] = useState<DailyState>({ posts: samplePosts, receipts: [] });
  const { access, community } = usePreviewAccount();
  function dispatch(event: Interaction) {
    const now = Date.now();
    setState((current) => interact(current, community, access.accountId, event, now));
  }
  return { state, setState, dispatch, media: useLocalPhotos(), sequenceRef: useRef(0) };
}
const Session = createContext<ReturnType<typeof usePostSession> | null>(null);
export function DailySession({ children }: { children: ReactNode }) {
  const session = usePostSession();
  const { access } = usePreviewAccount();
  return (
    <Session.Provider value={session}>
      <Deliveries items={session.state.receipts} accountId={access.accountId}>
        {children}
      </Deliveries>
    </Session.Provider>
  );
}

type DailyNotice = { postId: string; replyId?: string; close(): void };

export default function DailyPreviewFeed({ notice, memberId }: { notice?: DailyNotice; memberId?: string }) {
  const { notify, contextHolder } = useFeedbackMessage();
  const { state, setState, sequenceRef, media, dispatch } = useContext(Session)!;
  const { access, community } = usePreviewAccount();
  const { dialog } = usePreviewIdentity();
  const identity = access.accountId;
  const posts = postsFor(state.posts, identity, community, memberId);
  const [requestedPage, setPage] = useListState('requestedPage', 1, !memberId && !notice);
  const [query, setQuery] = useListState('query', '', !memberId && !notice);
  const [keyword, setKeyword] = useListState('keyword', '', !memberId && !notice);
  const [publishedCount, setPublishedCount] = useState(0);
  const [detailPostId, setDetailPostId] = useState<string | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);

  const postsListRef = useRef<HTMLUListElement>(null);
  const deleteReturnFocus = useRef<HTMLElement | null>(null);
  const [previous, remember] = useState(identity + access.admin);
  if (previous !== identity + access.admin) {
    remember(identity + access.admin);
    setDeleteOpen(false);
    setPublishedCount(0);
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
  const detailPost = posts.find((post) => post.id === (notice?.postId ?? detailPostId));

  function search(value: string) {
    setKeyword(value.trim());
    setPage(1);
  }

  function clearSearch() {
    setQuery('');
    search('');
  }

  function submit({ body, files, mentions }: DailyPreviewSubmission, postId?: string, parentId?: string) {
    if (!access.signed) return;
    dispatch({
      kind: 'publish',
      id: 'local-' + ++sequenceRef.current,
      postId,
      parentId,
      content: { body, photos: files.map(media.create), mentions }
    });
  }

  function publish(submission: DailyPreviewSubmission) {
    if (!access.signed) return;
    submit(submission);
    clearSearch();
    setPublishedCount((count) => count + 1);
  }

  function requestDelete(postId: string, replyId?: string) {
    const focused = document.activeElement;
    deleteReturnFocus.current = focused instanceof HTMLElement ? focused : null;
    setDeleteTarget({ postId, replyId });
    setDeleteOpen(true);
  }

  function removeReply(postId: string, replyId: string) {
    const post = posts.find((current) => current.id === postId);
    if (!post) return;

    const removed = new Set([replyId]);
    for (const reply of post.replies) {
      if (reply.parentId && removed.has(reply.parentId)) removed.add(reply.id);
    }

    const row = deleteReturnFocus.current?.closest('[data-reply-id]');
    let next = row?.nextElementSibling;
    while (next instanceof HTMLElement && removed.has(next.dataset.replyId ?? '')) {
      next = next.nextElementSibling;
    }
    const neighbor = next ?? row?.previousElementSibling;
    deleteReturnFocus.current =
      neighbor?.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]') ??
      row?.closest<HTMLElement>('[aria-label="回复区"]') ??
      null;

    remove(postId, removed);
    notify('success', '已从预览移除回复');
  }

  function removePost(postId: string) {
    const index = visiblePosts.findIndex((post) => post.id === postId);
    const item = postsListRef.current?.children[index];
    const neighbor = item?.nextElementSibling ?? item?.previousElementSibling;
    deleteReturnFocus.current =
      neighbor?.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]') ?? null;
    if (detailPostId === postId) {
      setDetailOpen(false);
      setDetailPostId(null);
    }

    remove(postId);
    if (notice) notice.close();
    else notify('success', '已从预览移除这条分享');
  }

  function confirmDelete() {
    if (!deleteOpen || !deleteTarget) return;

    const { postId, replyId } = deleteTarget;
    const post = posts.find((item) => item.id === postId);
    const target = replyId ? post?.replies.find((item) => item.id === replyId) : post;
    if (!target || !(target.mine || access.admin)) return;
    if (replyId) removeReply(postId, replyId);
    else removePost(postId);
    setDeleteOpen(false);
  }

  function restoreDeleteFocus() {
    const target = deleteReturnFocus.current;
    deleteReturnFocus.current = null;
    if (target?.isConnected) target.focus();
    else postsListRef.current?.closest<HTMLElement>('[role="dialog"], [data-preview-page]')?.focus();
  }

  function remove(postId: string, ids?: Set<string>) {
    const post = state.posts.find((p) => p.id === postId);
    if (!post) return;
    const entries = ids ? post.replies.filter((reply) => ids.has(reply.id)) : [post, ...post.replies];
    media.release(entries.flatMap((entry) => entry.photos ?? []));
    setState((current) => ({
      posts: current.posts.flatMap((p) =>
        p.id !== postId
          ? [p]
          : ids
            ? [{ ...p, replies: p.replies.filter((reply) => !ids.has(reply.id)) }]
            : []
      ),
      receipts: current.receipts.map((item) =>
        item.subjectId === postId && (!ids || ('replyId' in item && item.replyId && ids.has(item.replyId)))
          ? { ...item, summary: ids ? '这条回复已删除' : '这条日常已删除' }
          : item
      )
    }));
  }

  function like(postId: string, replyId?: string) {
    dispatch({ kind: 'like', postId, replyId });
  }

  const heading = (
    <>
      <PreviewHeader announcement="本周六 20:00 公会团本开荒，记得提前上线集合。">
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
      {access.signed && <DailyPreviewComposer key={identity} onPublish={publish} />}
      <span className={styles.visuallyHidden} role="status">
        {publishedCount > 0 ? `已发布到列表顶部，本次共发布 ${publishedCount} 条分享。` : ''}
      </span>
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
                setDetailPostId(post.id);
                setDetailOpen(true);
              }}
              onLike={() => like(post.id)}
              onReply={(submission, parentId) => submit(submission, post.id, parentId)}
              onReplyLike={(replyId) => like(post.id, replyId)}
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
        <PaperModal open title="分享已删除" footer={null} onCancel={notice.close}>
          这条日常已无法查看。
        </PaperModal>
      )}
      {detailPost && (
        <DailyPreviewDetail
          key={detailPost.id}
          post={detailPost}
          searchPattern={searchPattern}
          open={!!notice || detailOpen}
          locate={notice?.replyId}
          onClose={notice?.close ?? (() => setDetailOpen(false))}
          onLike={() => like(detailPost.id)}
          onReply={(submission, parentId) => submit(submission, detailPost.id, parentId)}
          onReplyLike={(replyId) => like(detailPost.id, replyId)}
          onRequestDelete={(replyId) => requestDelete(detailPost.id, replyId)}
          menuDisabled={deleteOpen || !!dialog}
        />
      )}
    </AuthorProfiles>
  );
}
