import type { Wish, WishDiscussion } from './wish-detail';

// Only public records returned by the service belong on this board.
export type WishRecord = Wish & {
  discussion: WishDiscussion;
  interestedIds?: string[];
};
const records: readonly WishRecord[] = [];

export function wishList(memberId?: string) {
  return records.filter((wish) => !memberId || wish.authorId === memberId);
}
