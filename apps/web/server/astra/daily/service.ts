import { randomUUID } from 'node:crypto';
import { lock, type Tx } from '@artzoo/db/astra';
import { stickerLabelText } from '../../../components/stickers/sticker-codec';
import { id, signed, reject, missing, assertVersion, type Context, type Registry } from '../contract';
import { contribution, mentioned, removal } from '../content';
import { setImages, detachImages } from '../media/references';
import { notify, notifyAll } from '../messages/deliver';

async function livePost(tx: Tx, postId: string) {
  await lock(tx, 'daily:' + postId);
  const post = await tx.dailyPost.findFirst({
    where: { id: postId, deletedAt: null },
    select: { authorId: true, version: true }
  });
  return post ?? missing();
}

async function liveReply(tx: Tx, postId: string, replyId: string) {
  const reply = await tx.dailyReply.findFirst({
    where: { id: replyId, postId, deletedAt: null },
    select: { authorId: true, depth: true, version: true }
  });
  return reply ?? missing();
}

async function publish(tx: Tx, ctx: Context) {
  const authorId = signed(ctx).id;
  const input = ctx.body;
  const key = randomUUID();
  const postId = input.postId === undefined ? undefined : id(input.postId, 'postId');
  const parentId = input.parentId === undefined ? undefined : id(input.parentId, 'parentId');
  if (!postId && parentId) reject('VALIDATION_ERROR', '请先选择要回复的分享。', 400, 'postId');
  const { body, images } = contribution(input, postId ? 2000 : 5000);
  const post = postId ? await livePost(tx, postId) : undefined;
  const parent = postId && parentId ? await liveReply(tx, postId, parentId) : undefined;
  const mentionIds = await mentioned(tx, body, input.mentions);
  const data = { id: key, body, images, authorId, mentionIds, createdAt: ctx.now };
  if (postId) {
    await tx.dailyReply.create({ data: { ...data, postId, parentId, depth: parent ? parent.depth + 1 : 0 } });
  } else {
    await lock(tx, 'daily-feed');
    await tx.dailyPost.create({ data: { ...data, searchText: stickerLabelText(body) } });
  }
  if (images.length) {
    const kind = postId ? 'daily-reply' : 'daily';
    await setImages(
      tx,
      { kind, subject: kind, targetId: key, ownerId: authorId, audience: 'PUBLIC' },
      images
    );
  }
  const receivers = new Map(mentionIds.map((recipient) => [recipient, 'daily-mention']));
  if (post) receivers.set(post.authorId, 'daily-comment');
  if (parent) receivers.set(parent.authorId, 'daily-comment');
  await notifyAll(
    tx,
    [...receivers].map(([recipientId, source]) => ({
      recipientId,
      actorId: authorId,
      type: '评论',
      source,
      eventKey: 'daily:' + key,
      createdAt: ctx.now,
      subjectId: postId ?? key,
      replyId: postId ? key : undefined
    }))
  );
  return { id: key, postId: postId ?? key };
}

async function subject(tx: Tx, ctx: Context) {
  const postId = id(ctx.body.postId, 'postId');
  const replyId = ctx.body.replyId === undefined ? undefined : id(ctx.body.replyId, 'replyId');
  const post = await livePost(tx, postId);
  const target = replyId ? await liveReply(tx, postId, replyId) : post;
  return { postId, replyId, target };
}

async function like(tx: Tx, ctx: Context) {
  const accountId = signed(ctx).id;
  const { liked } = ctx.body;
  if (typeof liked !== 'boolean') reject('VALIDATION_ERROR', '请选择点赞状态。', 400, 'liked');
  const { postId, replyId, target } = await subject(tx, ctx);
  let likes: number;
  if (replyId) {
    const pair = { accountId, replyId };
    if (liked) await tx.dailyReplyLike.createMany({ data: [pair], skipDuplicates: true });
    else await tx.dailyReplyLike.deleteMany({ where: pair });
    likes = await tx.dailyReplyLike.count({ where: { replyId } });
  } else {
    const pair = { accountId, postId };
    if (liked) await tx.dailyPostLike.createMany({ data: [pair], skipDuplicates: true });
    else await tx.dailyPostLike.deleteMany({ where: pair });
    likes = await tx.dailyPostLike.count({ where: { postId } });
  }
  if (liked)
    await notify(tx, {
      actorId: accountId,
      recipientId: target.authorId,
      eventKey: 'daily-like:' + accountId + ':' + (replyId ?? postId),
      source: 'daily-like',
      type: '点赞收藏',
      subjectId: postId,
      replyId,
      createdAt: ctx.now
    });
  return { liked, likes };
}

async function remove(tx: Tx, ctx: Context) {
  const actor = signed(ctx);
  const { postId, replyId, target } = await subject(tx, ctx);
  const { intent, reason } = removal(actor, target.authorId, ctx.body);
  assertVersion(ctx.body.version, target.version);
  const targetId = replyId ?? postId;
  const marker = { deletedAt: ctx.now, version: { increment: 1 } };
  if (!replyId) {
    await lock(tx, 'daily-feed');
    await tx.dailyPost.update({ where: { id: postId }, data: marker });
    await detachImages(tx, 'daily', [postId]);
  }
  // Parents necessarily predate descendants. A forward scan avoids unbounded
  // recursion and never follows ids into another thread.
  const live = await tx.dailyReply.findMany({
    where: { postId, deletedAt: null },
    select: { id: true, parentId: true },
    orderBy: { seq: 'asc' }
  });
  const removed = new Set<string>();
  for (const r of live)
    if (!replyId || r.id === replyId || (r.parentId && removed.has(r.parentId))) removed.add(r.id);
  const children = [...removed];
  for (let i = 0; i < children.length; i += 1000) {
    await tx.dailyReply.updateMany({
      where: { postId, id: { in: children.slice(i, i + 1000) } },
      data: marker
    });
  }
  await detachImages(tx, 'daily-reply', children);
  await tx.audit.create({
    data: {
      actorId: actor.id,
      action: (replyId ? 'daily.reply.' : 'daily.post.') + intent,
      targetId,
      reason,
      before: { authorId: target.authorId, version: target.version },
      after: { postId, removedReplies: children.length }
    }
  });
  return { id: targetId };
}

export const dailyWrites: Registry = {
  'daily/publish': { access: 'user', write: true, run: publish },
  'daily/like': { access: 'user', write: true, run: like },
  'daily/remove': { access: 'user', write: true, run: remove }
};
