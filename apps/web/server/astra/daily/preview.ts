import type { Tx } from '@artzoo/db/astra';
import { stickerLabelText } from '../../../components/stickers/sticker-codec';
import type { Actor } from '../contract';
import { imageId, imageUrl } from '../media/references';

type Reference = {
  source: string;
  type: string;
  actorId: string | null;
  subjectId: string | null;
  replyId: string | null;
};

const fields = { body: true, images: true, mentionIds: true } as const;

// An inbox reader already holds the recipient's shared lock. A writer locks
// the post before the inbox, so never acquire a post lock from this resolver.
async function content(tx: Tx, recipientId: string, row: Reference) {
  const { subjectId, actorId, replyId, source, type } = row;
  if (!subjectId || !actorId || actorId === recipientId) return null;
  const like = source === 'daily-like';
  if (like ? type !== '点赞收藏' : type !== '评论') return null;
  if (!like && source !== 'daily-comment' && source !== 'daily-mention') return null;
  const relation = like
    ? { authorId: recipientId, likes: { some: { accountId: actorId } } }
    : { authorId: actorId };

  if (!replyId) {
    if (source === 'daily-comment') return null;
    const post = await tx.dailyPost.findFirst({
      where: { id: subjectId, deletedAt: null, ...relation },
      select: fields
    });
    if (!post || (!like && !post.mentionIds.includes(recipientId))) return null;
    return { item: post, text: like ? '赞了你的日常' : '在日常中提到了你' };
  }

  const reply = await tx.dailyReply.findFirst({
    where: { id: replyId, postId: subjectId, deletedAt: null, post: { deletedAt: null }, ...relation },
    select: {
      ...fields,
      post: { select: { authorId: true } },
      parent: { select: { authorId: true, deletedAt: true } }
    }
  });
  if (!reply || reply.parent?.deletedAt) return null;
  if (like) return { item: reply, text: '赞了你的回复' };
  const parentAuthor = reply.parent?.authorId === recipientId;
  if (source === 'daily-comment') {
    if (!parentAuthor && reply.post.authorId !== recipientId) return null;
    return { item: reply, text: parentAuthor ? '回复了你的评论' : '评论了你的日常' };
  }
  if (!reply.mentionIds.includes(recipientId)) return null;
  return { item: reply, text: '在回复中提到了你' };
}

export async function dailyPreview(tx: Tx, actor: Actor, row: Reference) {
  if (!row.actorId || !row.subjectId) return null;
  const delivery = await content(tx, actor.id, row);
  if (!delivery) return null;
  const sender = await tx.account.findUnique({
    where: { id: row.actorId },
    select: { name: true, avatar: true, disabledAt: true }
  });
  if (!sender) return null;
  if (sender.disabledAt) return { name: '已停用成员', text: '对方账号已停用。', icon: 'bell' as const };

  const { item, text } = delivery;
  const readable = stickerLabelText(item.body).replace(/\s+/g, ' ').trim();
  const first = item.images[0];
  return {
    name: sender.name,
    avatar: sender.avatar,
    text,
    summary: Array.from(readable || '图片')
      .slice(0, 72)
      .join(''),
    ...(first && { picture: imageUrl(imageId(first), 'thumbnail') }),
    subjectId: row.subjectId,
    ...(row.replyId && { replyId: row.replyId }),
    ...(row.source === 'daily-like'
      ? ({ target: 'like', icon: 'heart' } as const)
      : ({ target: 'comment', icon: 'reply' } as const))
  };
}
