import type { PreviewAccess } from '../../../apps/web/app/preview/profile/preview-access';
import { stickerLabelText } from '../../../apps/web/components/stickers/sticker-codec';
import type { Delivery } from '../../../apps/web/app/preview/messages/inbox';
import type { Wish, WishDiscussion } from '../../../apps/web/app/preview/wishes/wish-detail';

type Names = Record<string, string>;
type Member = { id: string; name: string; avatar: string; active: boolean };
type Entry = {
  wish: Wish;
  author?: string;
  interested: Set<string>;
  notified: Set<string>;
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
export function createWishSession(samples: readonly Wish[], seedIds: string[] = []) {
  const entries = new Map<string, Entry>();
  const receipts: Delivery[] = [];
  for (const [index, wish] of samples.entries()) {
    const seeded = seedIds.slice(index, index + wish.count);
    const interested = new Set(seeded);
    if (wish.interested) interested.add('owner');
    entries.set(wish.id, {
      wish: { ...wish, count: wish.count - seeded.length },
      author: wish.mine ? 'owner' : wish.authorId,
      interested,
      notified: new Set(interested),
      replies: wish.comments.map((reply, i) => ({ ...reply, id: String(i) }))
    });
  }

  function interestIds(id: string, people?: Member[]) {
    return Array.from(entries.get(id)?.interested ?? [])
      .reverse()
      .filter((id) => !people || people.some((p) => p.active && p.id === id));
  }

  function redact(id: string, removed?: Set<string>) {
    for (const item of receipts) {
      if (item.subjectId !== id || item.target !== 'wish') continue;
      if (!removed) item.summary = '这张心愿单已删除';
      else if (item.replyId && removed.has(item.replyId)) item.summary = '这条回复已删除';
    }
  }

  return {
    receipts,
    interestIds,
    list(viewer: string, names: Names, profile?: string, people?: Member[]) {
      return Array.from(entries.values())
        .filter((item) => !profile || item.author === profile)
        .map(({ wish, author }) => {
          const ids = interestIds(wish.id, people);
          const interested = ids.includes(viewer);
          return {
            ...wish,
            ...byline(author, wish.author, viewer, names),
            count: wish.count + ids.length - Number(interested),
            interested
          };
        });
    },
    publish(wish: Wish, access: PreviewAccess) {
      if (!access.canPublishWish || entries.has(wish.id)) return false;
      entries.set(wish.id, {
        // The board repaints the draft in place for each viewer. Keep its copy out of the totals.
        wish: { ...wish },
        author: access.accountId,
        interested: new Set(),
        notified: new Set(),
        replies: []
      });
      return true;
    },
    remove(id: string, viewer: string, moderate = false) {
      if (viewer !== 'anonymous' && (moderate || entries.get(id)?.author === viewer) && entries.delete(id))
        redact(id);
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
    update(id: string, viewer: string, discussion: WishDiscussion, people?: Member[]) {
      const item = entries.get(id);
      const actor = people?.find((p) => p.id === viewer && p.active);
      if (!item || viewer === 'anonymous' || (people && !actor)) return;
      const notify = (to?: string, reply?: WishDiscussion['replies'][number]) => {
        if (!actor || !to || to === viewer || !people?.some((p) => p.id === to && p.active)) return;
        receipts.push({
          id: ['wish', id, viewer, reply?.id ?? 'interest', to].join(':'),
          to,
          createdAt: Date.now(),
          subjectId: id,
          target: 'wish',
          type: '心愿',
          name: actor.name,
          avatar: actor.avatar,
          replyId: reply?.id,
          text: !reply ? '对你的心愿感兴趣' : to === item.author ? '回复了你的心愿' : '回复了你的留言',
          summary: reply
            ? Array.from(stickerLabelText(reply.text).replace(/\s+/g, ' ').trim()).slice(0, 72).join('') ||
              '图片回复'
            : item.wish.title
        });
      };
      if (discussion.interested && viewer !== item.author) {
        item.interested.add(viewer);
        if (!item.notified.has(viewer)) notify(item.author);
        item.notified.add(viewer);
      } else item.interested.delete(viewer);
      const previous = new Map(item.replies.map((r) => [r.id, r]));
      item.replies = discussion.replies.flatMap((reply) => {
        const existing = previous.get(reply.id);
        if (existing) return [existing];
        const parent = reply.parentId ? previous.get(reply.parentId) : undefined;
        if (!reply.mine || (reply.parentId && !parent)) return [];
        for (const to of new Set([item.author, parent?.authorId])) notify(to, reply);
        return [{ ...reply, authorId: viewer }];
      });
      for (const reply of item.replies) previous.delete(reply.id);
      if (previous.size) redact(id, new Set(previous.keys()));
    }
  };
}
