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

export function mentionOptions(people: DailyMember[]) {
  const active = people.filter((p) => p.active);
  const counts = new Map<string, number>();
  for (const { name } of active) counts.set(name, (counts.get(name) ?? 0) + 1);
  return active.map(({ id, name, avatar, location }) => ({
    id,
    name,
    avatar,
    location: location.join('·'),
    label: counts.get(name)! > 1 ? name + '（' + (location.at(-1) || id.slice(0, 8)) + '）' : name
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
      liked: entry.likedBy?.includes(viewer) ?? entry.liked ?? false,
      author: mine ? '我' : person ? person.name : entry.author,
      avatar: person ? person.avatar : entry.avatar,
      location: person ? person.location.join('·') : entry.location
    };
  }
  const selected = memberId ? posts.filter((post) => post.authorId === memberId) : posts;
  return selected.map((post) => ({ ...view(post), replies: post.replies.map(view) }));
}
