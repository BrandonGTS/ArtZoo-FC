import { isMemberId as isUuid } from '@artzoo/domain';
import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { errorDetail, useAstra } from '../client';
import { useListState } from '../list-history';
import { closeDetail, openDetail } from '../list-navigation';
import { usePreviewIdentity } from '../profile/preview-identity';
import { useInbox, usePreviewAccount } from '../profile/preview-account';
import {
  createLikeWriter,
  feedPath,
  readFeed,
  readPost,
  removeDaily,
  type Post,
  type Reply,
  type Removal
} from './daily-feed-client';
import { dailyChanged, useDailyChanges } from './use-daily-replies';
import { publishDaily, type DailyPreviewSubmission } from './daily-publish';

export type DailyNotice = { postId: string; replyId?: string; close(): void };

// A profile can itself be a dialog over another post. Keep its URL and author
// stack intact while Back dismisses only the post opened in this profile.
function useProfilePost(memberId?: string) {
  const key = useId();
  const [id, set] = useState<string>();
  useEffect(() => {
    if (!memberId) return;
    const depth = history.state?.astraAuthors?.length ?? 0;
    function sync() {
      if ((history.state?.astraAuthors?.length ?? 0) > depth) return;
      const record = history.state?.astraProfilePost;
      set(record?.key === key ? record.id : undefined);
    }
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, [memberId, key]);
  function open(postId: string) {
    if (!memberId) return openDetail('/daily/' + encodeURIComponent(postId));
    history.pushState(
      { astraAuthors: history.state?.astraAuthors, astraProfilePost: { key, id: postId } },
      '',
      location.href
    );
    set(postId);
  }
  function close() {
    if (!memberId) return closeDetail('/daily');
    if (history.state?.astraProfilePost?.key === key) history.back();
    else set(undefined);
  }
  return { id, open, close };
}

export function useDailyFeed(
  memberId: string | undefined,
  notice: DailyNotice | undefined,
  fail: (message: string) => void
) {
  const { viewerId: viewer, access } = usePreviewAccount();
  const { ready, scopeKey } = usePreviewIdentity();
  const { refresh: refreshInbox } = useInbox();
  const path = usePathname();
  const params = useSearchParams();
  const profile = useProfilePost(memberId);
  const main = !memberId && !notice;
  const directId = main && path.startsWith('/daily/') ? path.slice('/daily/'.length) : undefined;
  const id = (notice?.postId ?? directId ?? profile.id)?.toLowerCase();
  const locate = (notice?.replyId ?? (directId ? params.get('commentId') : null))?.toLowerCase();
  const close = notice?.close ?? profile.close;
  const [page, setPage] = useListState('requestedPage', 1, main);
  const [query, setQuery] = useListState('query', '', main);
  const [keyword, setKeyword] = useListState('keyword', '', main);
  const [author, setAuthor] = useListState<{ id: string; label: string } | undefined>(
    'author',
    undefined,
    main
  );
  const filter = main && access.signed ? author : undefined;
  const visible = !notice && (memberId ? access.signed : path === '/daily' || !!directId);
  // AccountScope is remounted on every identity/permission change except a
  // guest logging in here. In that case keep the open editor mounted and
  // revalidate its public data in place.
  const [initialViewer] = useState(viewer);
  const [visit, track] = useState({ id, revision: 0 });
  if (visit.id !== id) track({ id, revision: visit.revision + 1 });
  const list = useAstra(
    ready && visible ? feedPath(page, keyword, memberId ?? filter?.id) : null,
    String(scopeKey),
    0,
    readFeed
  );
  const detail = useAstra(
    ready && id && isUuid(id) ? 'daily/detail?id=' + id : null,
    scopeKey + ':' + visit.revision,
    0,
    readPost
  );
  const { refresh: readList } = list;
  const { refresh: readDetail } = detail;
  useEffect(() => {
    if (initialViewer === viewer) return;
    readList();
    readDetail();
  }, [viewer, initialViewer, readList, readDetail]);
  const current = useRef<{ id?: string; viewer: string }>(undefined);
  useLayoutEffect(() => {
    current.current = { id, viewer };
    return () => {
      current.current = undefined;
    };
  }, [id, viewer]);
  const [writeLike] = useState(createLikeWriter);
  useDailyChanges(viewer, (change) => {
    if (visible) list.refresh();
    if (change.postId === id) detail.refresh();
  });
  function search(value: string) {
    if (Array.from(value.trim()).length > 100) return fail('搜索内容不能超过 100 字。');
    setKeyword(value.trim());
    setPage(1);
    if (keyword === value.trim() && page === 1) list.refresh();
  }
  function clearSearch() {
    setQuery('');
    search('');
  }
  function filterAuthor(next?: typeof author) {
    setAuthor(next);
    setPage(1);
  }
  function resetFilters() {
    filterAuthor();
    clearSearch();
  }
  async function publish(submission: DailyPreviewSubmission) {
    const saved = await publishDaily(submission);
    if (current.current?.viewer === viewer) {
      setQuery('');
      setKeyword('');
      filterAuthor();
    }
    dailyChanged({ viewer, postId: saved.postId, action: 'publish' });
  }
  function rejected(reason: unknown, postId: string, replyId?: string) {
    const { code, message } = errorDetail(reason);
    if (current.current?.viewer === viewer) fail(message);
    if (['NOT_FOUND', 'CONFLICT', 'FORBIDDEN'].includes(code)) {
      dailyChanged({ viewer, postId, replyId, action: 'refresh' });
      return true;
    }
    return false;
  }
  async function like(post: Post, reply?: Reply) {
    const target = { postId: post.id, replyId: reply?.id };
    try {
      await writeLike({ ...target, liked: !(reply ?? post).liked });
      dailyChanged({ viewer, ...target, action: 'like' });
    } catch (reason) {
      rejected(reason, post.id, reply?.id);
    }
  }
  async function remove(target: Removal) {
    const { postId, replyId } = target;
    try {
      await removeDaily(target);
      dailyChanged({ viewer, postId, replyId, action: 'remove' });
      if (current.current?.viewer === viewer) {
        refreshInbox();
        if (!replyId && postId === id && current.current.id === id) close();
      }
      return true;
    } catch (reason) {
      return rejected(reason, postId, replyId);
    }
  }
  return {
    viewer,
    access,
    id,
    directId,
    locate,
    close,
    list,
    detail,
    query,
    setQuery,
    keyword,
    search,
    clearSearch,
    author: filter,
    filterAuthor,
    resetFilters,
    setPage,
    open: profile.open,
    publish,
    like,
    remove
  };
}
