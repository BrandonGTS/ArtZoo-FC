import type { Member, Viewer } from '../profile/preview-identity';
import type { Wish, WishDiscussion } from './wish-detail';

type Names = Record<Member, string>;
type Entry = {
  wish: Wish;
  author?: Viewer;
  interested: Set<Viewer>;
  replies: WishDiscussion['replies'];
};

function byline(author: Viewer | undefined, fallback: string, viewer: Viewer, names: Names) {
  if (!author) return { author: fallback, mine: false };
  return {
    author: author === viewer ? '我' : author === 'anonymous' ? '游客' : names[author],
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
      interested: new Set<Viewer>(wish.interested ? ['owner'] : []),
      replies: wish.comments.map((reply, i) => ({ ...reply, id: String(i) }))
    });
  }

  return {
    list(viewer: Viewer, names: Names, profile?: Member) {
      return Array.from(entries.values())
        .filter((item) => !profile || item.author === profile)
        .map(({ wish, author, interested }) => ({
          ...wish,
          ...byline(author, wish.author, viewer, names),
          count: wish.count + interested.size - Number(interested.has(viewer)),
          interested: interested.has(viewer)
        }));
    },
    publish(wish: Wish, viewer: Viewer) {
      if (viewer === 'anonymous' || viewer === 'friend') return;
      entries.set(wish.id, { wish, author: viewer, interested: new Set(), replies: [] });
    },
    remove(id: string, viewer: Viewer, moderate = false) {
      if (viewer !== 'anonymous' && (moderate || entries.get(id)?.author === viewer)) entries.delete(id);
    },
    discussion(id: string, viewer: Viewer, names: Names): WishDiscussion {
      const item = entries.get(id)!;
      return {
        interested: item.interested.has(viewer),
        replies: item.replies.map((reply) => ({
          ...reply,
          ...byline(reply.authorId, reply.author, viewer, names)
        }))
      };
    },
    update(id: string, viewer: Viewer, discussion: WishDiscussion) {
      const item = entries.get(id);
      if (!item || viewer === 'anonymous') return;
      if (discussion.interested && viewer !== item.author) item.interested.add(viewer);
      else item.interested.delete(viewer);
      item.replies = discussion.replies.map((reply) => (reply.mine ? { ...reply, authorId: viewer } : reply));
    }
  };
}
