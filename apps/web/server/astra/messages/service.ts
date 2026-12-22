import { lock, type Tx } from '@artzoo/db/astra';
import { choice, conflict, id, missing, reject, signed, type Context, type Registry } from '../contract';
import { listInbox, getNotice } from './query';
import { filterTypes } from './scope';

async function writing(tx: Tx, ctx: Context) {
  const recipientId = signed(ctx).id;
  await lock(tx, 'inbox:' + recipientId);
  return recipientId;
}

async function mark(tx: Tx, ctx: Context) {
  const recipientId = await writing(tx, ctx);
  const key = id(ctx.body.id);
  const status = choice(ctx.body.status, ['read', 'unread', 'deleted'] as const, 'status');
  // Even a second explicit "read" removes the entry from a prior undo batch.
  const result = await tx.notification.updateMany({
    where: { id: key, recipientId, deletedAt: null },
    data: {
      batchId: null,
      ...(status === 'deleted' ? { deletedAt: ctx.now } : { readAt: status === 'read' ? ctx.now : null })
    }
  });
  if (!result.count) missing();
  return { id: key, status };
}

function cutoff(input: unknown) {
  if (
    typeof input !== 'string' ||
    !/^(0|[1-9][0-9]{0,18})$/.test(input) ||
    BigInt(input) > 9223372036854775807n
  )
    reject('VALIDATION_ERROR', '请刷新后重新选择消息。', 400, 'watermark');
  return BigInt(input);
}

async function readAll(tx: Tx, ctx: Context) {
  const recipientId = await writing(tx, ctx);
  const { category, type, watermark } = ctx.body;
  const kinds = filterTypes(category, type);
  const seq = cutoff(watermark);
  const batch = await tx.readBatch.create({ data: { recipientId, createdAt: ctx.now } });
  const { count } = await tx.notification.updateMany({
    where: { recipientId, deletedAt: null, readAt: null, type: { in: kinds }, seq: { lte: seq } },
    data: { batchId: batch.id, readAt: ctx.now }
  });
  await tx.readBatch.update({ where: { id: batch.id }, data: { changed: count } });
  return { id: batch.id, changed: count };
}

async function undo(tx: Tx, ctx: Context) {
  const recipientId = await writing(tx, ctx);
  const batchId = id(ctx.body.id);
  const batch = await tx.readBatch.findFirst({ where: { id: batchId, recipientId } });
  if (!batch) missing();
  if (batch.undoneAt) return { changed: 0 };
  if (ctx.now.getTime() - batch.createdAt.getTime() > 30000) conflict('撤销时间已过，请手动切换已读状态。');
  const { count } = await tx.notification.updateMany({
    where: { recipientId, batchId, deletedAt: null, readAt: { not: null } },
    data: { readAt: null, batchId: null }
  });
  await tx.readBatch.update({ where: { id: batchId }, data: { undoneAt: ctx.now } });
  return { changed: count };
}

export const notificationCommands: Registry = {
  inbox: { access: 'user', run: listInbox },
  'inbox/notice': { access: 'user', run: getNotice },
  'inbox/mark': { access: 'user', write: true, run: mark },
  'inbox/read-all': { access: 'user', write: true, run: readAll },
  'inbox/undo': { access: 'user', write: true, run: undo }
};
