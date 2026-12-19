import type { PreviewAccess } from '../profile/preview-access';
import type { Wish, WishDiscussion } from './wish-detail';

type Names = Record<string, string>;
type Entry = {
  wish: Wish;
  author?: string;
  interested: Set<string>;
  replies: WishDiscussion['replies'];
};

function byline(author: string | undefined, fallback: string, viewer: string, names: Names) {
  if (!author) return { author: fallback, mine: false };
  return {
    author: author === viewer ? '我' : author === 'anonymous' ? '游客' : (names[author] ?? fallback),
    mine: author === viewer
  };
}

// One session per preview layout. The board owns positioning and animation, not member data.
export function createWishSession(samples: readonly Wish[]) {
  const entries = new Map<string, Entry>();
  for (const wish of samples) {
    entries.set(wish.id, {
      wish,
      author: wish.mine ? 'owner' : wish.authorId,
      interested: new Set<string>(wish.interested ? ['owner'] : []),
      replies: wish.comments.map((reply, i) => ({ ...reply, id: String(i) }))
    });
  }

  return {
    list(viewer: string, names: Names, profile?: string) {
      return Array.from(entries.values())
        .filter((item) => !profile || item.author === profile)
        .map(({ wish, author, interested }) => ({
          ...wish,
          ...byline(author, wish.author, viewer, names),
          count: wish.count + interested.size - Number(interested.has(viewer)),
          interested: interested.has(viewer)
        }));
    },
    publish(wish: Wish, access: PreviewAccess) {
      if (!access.canPublishWish || entries.has(wish.id)) return false;
      entries.set(wish.id, { wish, author: access.accountId, interested: new Set(), replies: [] });
      return true;
    },
    remove(id: string, viewer: string, moderate = false) {
      if (viewer !== 'anonymous' && (moderate || entries.get(id)?.author === viewer)) entries.delete(id);
    },
    discussion(id: string, viewer: string, names: Names): WishDiscussion {
      const item = entries.get(id)!;
      return {
        interested: item.interested.has(viewer),
        replies: item.replies.map((reply) => ({
          ...reply,
          ...byline(reply.authorId, reply.author, viewer, names)
        }))
      };
    },
    update(id: string, viewer: string, discussion: WishDiscussion) {
      const item = entries.get(id);
      if (!item || viewer === 'anonymous') return;
      if (discussion.interested && viewer !== item.author) item.interested.add(viewer);
      else item.interested.delete(viewer);
      item.replies = discussion.replies.map((reply) => (reply.mine ? { ...reply, authorId: viewer } : reply));
    }
  };
}
