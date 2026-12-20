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

async function describe(tx: Tx, recipientId: string, row: Reference) {
  const { subjectId, actorId, replyId, source, type } = row;
  if (!subjectId || !actorId || actorId === recipientId || type !== '心愿') return null;
  if (source === 'wish-interest') {
    if (replyId) return null;
    const wish = await tx.wish.findFirst({
      where: {
        id: subjectId,
        authorId: recipientId,
        deletedAt: null,
        interests: { some: { accountId: actorId } }
      },
      select: { title: true, coverUrl: true }
    });
    return wish && { text: '对你的心愿感兴趣', summary: wish.title, picture: wish.coverUrl };
  }
  if (!replyId || !['wish-comment', 'wish-mention'].includes(source)) return null;
  const reply = await tx.wishReply.findFirst({
    where: { id: replyId, wishId: subjectId, authorId: actorId, deletedAt: null, wish: { deletedAt: null } },
    select: {
      body: true,
      images: true,
      mentionIds: true,
      wish: { select: { authorId: true } },
      parent: { select: { authorId: true, deletedAt: true } }
    }
  });
  if (!reply || reply.parent?.deletedAt) return null;
  const parent = reply.parent?.authorId === recipientId;
  const mention = source === 'wish-mention';
  if (mention ? !reply.mentionIds.includes(recipientId) : !parent && reply.wish.authorId !== recipientId)
    return null;
  return {
    text: mention ? '在心愿讨论中提到了你' : parent ? '回复了你的评论' : '回复了你的心愿',
    summary: stickerLabelText(reply.body) || '图片',
    picture: reply.images[0]
  };
}

export async function wishPreview(tx: Tx, actor: Actor, row: Reference) {
  if (!row.actorId || !row.subjectId) return null;
  const result = await describe(tx, actor.id, row);
  if (!result) return null;
  const sender = await tx.account.findUnique({
    where: { id: row.actorId },
    select: { name: true, avatar: true, disabledAt: true }
  });
  if (!sender) return null;
  if (sender.disabledAt) return { name: '已停用成员', text: '对方账号已停用。', icon: 'bell' as const };
  return {
    name: sender.name,
    avatar: sender.avatar,
    text: result.text,
    summary: Array.from(result.summary.replace(/\s+/g, ' ').trim()).slice(0, 72).join(''),
    ...(result.picture && { picture: imageUrl(imageId(result.picture), 'thumbnail') }),
    subjectId: row.subjectId,
    ...(row.replyId && { replyId: row.replyId }),
    target: 'wish',
    icon: row.replyId ? ('reply' as const) : ('heart' as const)
  };
}
