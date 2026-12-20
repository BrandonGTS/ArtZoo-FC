export const wishChanged = 'astra:wish-change';
export type WishCard = {
  id: string;
  version: number;
  title: string;
  author: string;
  authorId?: string;
  time: string;
  category: string;
  count: number;
  interested: boolean;
  mine: boolean;
  coverUrl?: string;
  size: 's' | 'm' | 'l';
  surface: string;
};
export type Wish = WishCard & { body: string };
export type WishReply = {
  id: string;
  version: number;
  text: string;
  author: string;
  authorId?: string;
  mine: boolean;
  createdAt: string;
  parentId?: string;
  replyTo?: string;
  images: string[];
};
