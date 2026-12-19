import { containsMention, mentionLabel } from '../../../server/daily/contract';
import { stickerLabelText } from '../../../components/stickers/sticker-codec';
import type { Delivery } from '../messages/inbox';
import type { LocalPhoto } from '../preview-photos';

export type DailyMember = { id: string; name: string; avatar: string; location: string[]; active: boolean };
type Contribution = {
  id: string;
  author: string;
  authorId?: string;
  createdAt: string;
  photos?: LocalPhoto[];
  likedBy?: string[];
  avatar?: string;
  location?: string;
  liked?: boolean;
  mine?: boolean;
};
export type PreviewReply = Contribution & { body: string; parentId?: string };
export type PreviewPost = Contribution & {
  title?: string;
  body?: string;
  replies: readonly PreviewReply[];
  likes: number;
};

export type DailyState = { posts: readonly PreviewPost[]; receipts: Delivery[] };
export type Submission = { body: string; photos: LocalPhoto[]; mentions: string[] };
export type Interaction =
  | { kind: 'like'; postId: string; replyId?: string }
  | { kind: 'publish'; postId?: string; parentId?: string; id: string; content: Submission };

export function mentionOptions(people: DailyMember[]) {
  const active = people.filter((p) => p.active);
  const counts = new Map<string, number>();
  for (const { name } of active) counts.set(name, (counts.get(name) ?? 0) + 1);
  return active.map(({ id, name, avatar, location }) => ({
    id,
    name,
    avatar,
    location: location.join('·'),
    label: mentionLabel({ id, displayName: name, gameServer: location.at(-1) }, counts.get(name)! > 1)
  }));
}

export function postsFor(
  posts: readonly PreviewPost[],
  viewer: string,
  people: DailyMember[],
  memberId?: string
) {
  const profiles = new Map(people.map((p) => [p.id, p]));
  function view<T extends Contribution>(entry: T) {
    const person = entry.authorId && profiles.get(entry.authorId);
    const mine = viewer !== 'anonymous' && entry.authorId === viewer;
    return {
      ...entry,
      mine,
      liked: entry.likedBy?.includes(viewer) ?? false,
      author: mine && entry.id !== 'coast' ? '我' : person ? person.name : entry.author,
      avatar: person ? person.avatar : undefined,
      location: person ? person.location.join('·') : undefined
    };
  }
  const selected = memberId ? posts.filter((post) => post.authorId === memberId) : posts;
  return selected.map((post) => ({ ...view(post), replies: post.replies.map(view) }));
}

function excerpt(entry: PreviewReply | PreviewPost) {
  const text = stickerLabelText(entry.body || ('title' in entry && entry.title) || '图片')
    .replace(/\s+/g, ' ')
    .trim();
  return Array.from(text).slice(0, 72).join('');
}

// Apply the interaction and its deliveries together, even if a card and its dialog are both mounted.
export function interact(
  state: DailyState,
  people: DailyMember[],
  actorId: string,
  event: Interaction,
  now: number
): DailyState {
  const actor = people.find((p) => p.id === actorId && p.active);
  if (!actor || actorId === 'anonymous') return state;
  const { name, avatar } = actor;
  const post = state.posts.find((p) => p.id === event.postId);
  if (event.postId && !post) return state;
  let receipts = state.receipts;
  function send(
    to: string | undefined,
    subjectId: string,
    replyId: string | undefined,
    text: string,
    summary: string
  ) {
    if (!to || to === actorId || !people.some((p) => p.id === to && p.active)) return;
    const like = event.kind === 'like';
    const id = like
      ? 'daily-like-' + (replyId ?? subjectId) + '-' + actorId
      : 'daily-' + (receipts.length + 1);
    // A second click can change the count, but cannot notify twice or resurrect a deleted like.
    if (like && receipts.some((item) => item.id === id)) return;
    receipts = [
      {
        id,
        to,
        subjectId,
        replyId,
        text,
        summary,
        name,
        avatar,
        createdAt: now,
        ...(like
          ? ({ target: 'like', type: '点赞收藏' } as const)
          : ({ target: 'comment', type: '评论' } as const))
      },
      ...receipts
    ];
  }
  let next: PreviewPost;
  if (event.kind === 'like') {
    if (!post) return state;
    const target = event.replyId ? post.replies.find((r) => r.id === event.replyId) : post;
    if (!target) return state;
    const before = target.likedBy ?? [];
    const liked = before.includes(actorId);
    const likedBy = liked ? before.filter((id) => id !== actorId) : [...before, actorId];
    next = event.replyId
      ? { ...post, replies: post.replies.map((r) => (r === target ? { ...r, likedBy } : r)) }
      : { ...post, likedBy };
    if (!liked)
      send(
        target.authorId,
        post.id,
        event.replyId,
        event.replyId ? '赞了你的回复' : '赞了你的日常',
        excerpt(target)
      );
  } else {
    const { body, photos, mentions } = event.content;
    const parent = post?.replies.find((r) => r.id === event.parentId);
    if ((event.parentId && !parent) || (!body.trim() && !photos.length)) return state;
    const entry = {
      id: event.id,
      body,
      photos,
      author: actor.name,
      authorId: actorId,
      createdAt: new Date(now).toISOString()
    };
    const recipients = new Map<string, string>();
    for (const person of mentionOptions(people)) {
      if (mentions.includes(person.id) && containsMention(body, person.label))
        recipients.set(person.id, post ? '在回复中提到了你' : '在日常中提到了你');
    }
    if (post) {
      const replies = [...post.replies];
      replies.splice(parent ? replies.indexOf(parent) + 1 : 0, 0, { ...entry, parentId: event.parentId });
      next = { ...post, replies };
      if (post.authorId) recipients.set(post.authorId, '评论了你的日常');
      if (parent?.authorId) recipients.set(parent.authorId, '回复了你的评论');
    } else next = { ...entry, likes: 0, replies: [] };
    for (const [to, text] of recipients) send(to, next.id, post ? entry.id : undefined, text, excerpt(entry));
  }
  return { posts: post ? state.posts.map((p) => (p === post ? next : p)) : [next, ...state.posts], receipts };
}
