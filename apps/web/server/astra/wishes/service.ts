import { randomUUID } from 'node:crypto';
import { lock, type Tx } from '@artzoo/db/astra';
import {
  id,
  signed,
  choice,
  text,
  forbidden,
  reject,
  missing,
  assertVersion,
  type Context,
  type Registry
} from '../contract';
import { contribution, mentioned, removal, replyBranch } from '../content';
import { imageUrl, imageId, setImages, detachImages } from '../media/references';
import { linkedNotice } from './activity';
import { notifyAll, type EventNotice } from '../messages/deliver';

const categories = ['坐骑收集', '高难挑战', '生产采集', '探索冒险', '成就收集', '其他心愿'] as const;
const ownership = { authorId: true, version: true } as const;
export async function liveWish(tx: Tx, wishId: string) {
  await lock(tx, 'wish:' + wishId);
  const row = await tx.wish.findFirst({ where: { id: wishId, deletedAt: null }, select: ownership });
  return row ?? missing();
}
async function liveReply(tx: Tx, wishId: string, replyId: string) {
  const row = await tx.wishReply.findFirst({
    where: { id: replyId, wishId, deletedAt: null },
    select: ownership
  });
  return row ?? missing();
}
async function save(tx: Tx, ctx: Context, edit: boolean) {
  const authorId = signed(ctx).id;
  const input = ctx.body;
  const wishId = edit ? id(input.id) : randomUUID();
  if (edit) {
    const current = await liveWish(tx, wishId);
    if (current.authorId !== authorId) forbidden();
    assertVersion(input.version, current.version);
  }
  const data = {
    title: text(input.title, 'title', 100),
    time: text(input.time, 'time', 120),
    body: text(input.body, 'body', 1000),
    category: choice(input.category, categories, 'category'),
    coverUrl: input.coverUrl === undefined || input.coverUrl === '' ? null : imageUrl(imageId(input.coverUrl))
  };
  await lock(tx, 'wish-board');
  const select = { id: true, version: true } as const;
  const saved = edit
    ? await tx.wish.update({ where: { id: wishId }, data: { ...data, version: { increment: 1 } }, select })
    : await tx.wish.create({ data: { ...data, id: wishId, authorId, createdAt: ctx.now }, select });
  if (edit || data.coverUrl)
    await setImages(
      tx,
      { kind: 'wish', subject: 'wish', targetId: wishId, ownerId: authorId, audience: 'PUBLIC' },
      data.coverUrl ? [data.coverUrl] : []
    );
  return saved;
}

async function interest(tx: Tx, ctx: Context) {
  const accountId = signed(ctx).id;
  const wishId = id(ctx.body.id);
  const { interested } = ctx.body;
  if (typeof interested !== 'boolean') reject('VALIDATION_ERROR', '请选择兴趣状态。', 400, 'interested');
  const wish = await liveWish(tx, wishId);
  if (wish.authorId === accountId) forbidden();
  const key = { wishId, accountId };
  if (interested) {
    await tx.wishInterest.createMany({ data: [{ ...key, createdAt: ctx.now }], skipDuplicates: true });
    const events: EventNotice[] = [
      {
        recipientId: wish.authorId,
        actorId: accountId,
        eventKey: 'wish-interest:' + accountId + ':' + wishId,
        type: '心愿',
        source: 'wish-interest',
        subjectId: wishId,
        createdAt: ctx.now
      }
    ];
    const link = await tx.wishActivity.findUnique({ where: { wishId }, select: { detachedAt: true } });
    if (link && !link.detachedAt) events.push(linkedNotice(wishId, wish.authorId, accountId, ctx.now));
    await notifyAll(tx, events);
  } else await tx.wishInterest.deleteMany({ where: key });
  const count = await tx.wishInterest.count({ where: { wishId, account: { disabledAt: null } } });
  return { id: wishId, interested, count };
}
async function reply(tx: Tx, ctx: Context) {
  const authorId = signed(ctx).id;
  const input = ctx.body;
  const wishId = id(input.id);
  const parentId = input.parentId === undefined ? undefined : id(input.parentId, 'parentId');
  const { body, images } = contribution(input, 2000);
  const wish = await liveWish(tx, wishId);
  const parent = parentId ? await liveReply(tx, wishId, parentId) : undefined;
  const mentionIds = await mentioned(tx, body, input.mentions);
  const entry = await tx.wishReply.create({
    data: { wishId, parentId, body, authorId, images, mentionIds, createdAt: ctx.now },
    select: { id: true, wishId: true }
  });
  if (images.length)
    await setImages(
      tx,
      {
        kind: 'wish-reply',
        subject: 'wish-reply',
        targetId: entry.id,
        ownerId: authorId,
        audience: 'PUBLIC'
      },
      images
    );
  const receivers = new Map(mentionIds.map((recipient) => [recipient, 'wish-mention']));
  receivers.set(wish.authorId, 'wish-comment');
  if (parent) receivers.set(parent.authorId, 'wish-comment');
  await notifyAll(
    tx,
    [...receivers].map(([recipientId, source]) => ({
      recipientId,
      actorId: authorId,
      type: '心愿',
      source,
      eventKey: 'wish-reply:' + entry.id,
      createdAt: ctx.now,
      subjectId: wishId,
      replyId: entry.id
    }))
  );
  return entry;
}
async function remove(tx: Tx, ctx: Context) {
  const actor = signed(ctx);
  const input = ctx.body;
  const wishId = id(input.id);
  const replyId = input.replyId === undefined ? undefined : id(input.replyId, 'replyId');
  const wish = await liveWish(tx, wishId);
  const target = replyId ? await liveReply(tx, wishId, replyId) : wish;
  const { intent, reason } = removal(actor, target.authorId, input, { ownerOnly: true });
  assertVersion(input.version, target.version);
  const targetId = replyId ?? wishId;
  const marker = { deletedAt: ctx.now, version: { increment: 1 } };
  if (!replyId) {
    await lock(tx, 'wish-board');
    await tx.wish.update({ where: { id: wishId }, data: marker });
    if (wish.authorId === actor.id) {
      await tx.wishActivity.updateMany({
        where: { wishId, detachedAt: null },
        data: { detachedAt: ctx.now }
      });
    }
    await detachImages(tx, 'wish', [wishId]);
  }
  const live = await tx.wishReply.findMany({
    where: { wishId, deletedAt: null },
    select: { id: true, parentId: true },
    orderBy: { seq: 'asc' }
  });
  const children = replyBranch(live, replyId);
  for (let i = 0; i < children.length; i += 1000) {
    await tx.wishReply.updateMany({
      where: { wishId, id: { in: children.slice(i, i + 1000) } },
      data: marker
    });
  }
  await detachImages(tx, 'wish-reply', children);
  await tx.audit.create({
    data: {
      actorId: actor.id,
      action: (replyId ? 'wish.reply.' : 'wish.') + intent,
      targetId,
      reason,
      before: { authorId: target.authorId, version: target.version },
      after: { wishId, removedReplies: children.length }
    }
  });
  return { id: targetId };
}
export const wishWrites: Registry = {
  'wishes/publish': { access: 'member', write: true, run: (tx, ctx) => save(tx, ctx, false) },
  'wishes/edit': { access: 'user', write: true, run: (tx, ctx) => save(tx, ctx, true) },
  'wishes/interest': { access: 'user', write: true, run: interest },
  'wishes/reply': { access: 'user', write: true, run: reply },
  'wishes/remove': { access: 'user', write: true, run: remove }
};
