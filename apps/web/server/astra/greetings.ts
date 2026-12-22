import { lock, lockAll, lockShared, type Tx } from '@artzoo/db/astra';
import { beijingDateKey } from '@artzoo/domain';
import { choice, conflict, id, missing, reject, signed, type Context, type Registry } from './contract';
import { notify } from './messages/deliver';

const stickers = ['挥手', '比心', '拥抱', '欢呼', '摸头', '送花'] as const;
const wording: Record<(typeof stickers)[number], string> = {
  挥手: '向你挥了挥手',
  比心: '向你比了个心',
  拥抱: '给了你一个拥抱',
  欢呼: '为你欢呼',
  摸头: '摸了摸你的头',
  送花: '送了你一束花'
};

async function active(tx: Tx, accountId: string) {
  await lockShared(tx, 'account:' + accountId);
  if (!(await tx.account.findFirst({ where: { id: accountId, disabledAt: null }, select: { id: true } })))
    missing();
}

async function pair(tx: Tx, ctx: Context, write: boolean) {
  const senderId = signed(ctx).id;
  const recipientId = id(write ? ctx.body.to : ctx.query.get('to'), 'to');
  if (senderId === recipientId) reject('VALIDATION_ERROR', '不能向自己打招呼。');
  await active(tx, recipientId);
  const day = beijingDateKey(ctx.now);
  const key = ['greet', senderId, recipientId, day].join(':');
  await (write ? lock : lockShared)(tx, key);
  const pair = { senderId, recipientId, day };
  const existing = await tx.greeting.findUnique({
    where: { senderId_recipientId_day: pair },
    select: { sent: true }
  });
  return { pair, existing };
}

async function today(tx: Tx, ctx: Context) {
  const { pair: people, existing } = await pair(tx, ctx, false);
  return { day: people.day, sent: existing?.sent ?? null };
}

async function send(tx: Tx, ctx: Context) {
  const sent = choice(ctx.body.sticker, stickers, 'sticker');
  const { pair: people, existing } = await pair(tx, ctx, true);
  if (existing) conflict('今天已经打过招呼了，明天再来吧。');
  const item = await tx.greeting.create({ data: { ...people, sent, sentAt: ctx.now } });
  await notify(tx, {
    recipientId: item.recipientId,
    type: '打招呼',
    source: 'greeting',
    eventKey: 'greet:' + item.id,
    subjectId: item.id,
    actorId: item.senderId,
    createdAt: ctx.now
  });
  return { id: item.id, day: item.day, sent };
}

async function respond(tx: Tx, ctx: Context) {
  const recipientId = signed(ctx).id;
  const key = id(ctx.body.id);
  const answer = choice(ctx.body.sticker, stickers, 'sticker');
  await lock(tx, 'greeting:' + key);
  const item = await tx.greeting.findFirst({ where: { id: key, recipientId } });
  if (!item) missing();
  await active(tx, item.senderId);
  if (item.reply) conflict('已经回应过这条招呼了。');
  await lockAll(
    tx,
    [recipientId, item.senderId].map((k) => 'inbox:' + k)
  );
  await tx.greeting.update({ where: { id: key }, data: { repliedAt: ctx.now, reply: answer } });
  await tx.notification.updateMany({
    where: { recipientId, source: 'greeting', subjectId: key, deletedAt: null },
    data: { readAt: ctx.now, batchId: null }
  });
  await notify(tx, {
    recipientId: item.senderId,
    type: '打招呼',
    source: 'greeting-reply',
    eventKey: 'greet-reply:' + key,
    subjectId: key,
    actorId: recipientId,
    createdAt: ctx.now
  });
  return { id: key, answer };
}

export async function greetingPreview(
  tx: Tx,
  actor: { id: string },
  row: { source: string; actorId: string | null; subjectId: string | null; type: string }
) {
  if (!row.subjectId || !row.actorId || row.type !== '打招呼') return null;
  const reply = row.source === 'greeting-reply';
  const senderId = reply ? actor.id : row.actorId;
  const recipientId = reply ? row.actorId : actor.id;
  const item = await tx.greeting.findFirst({ where: { id: row.subjectId, senderId, recipientId } });
  if (!item) return null;
  const other = await tx.account.findUnique({
    where: { id: row.actorId },
    select: { name: true, avatar: true, disabledAt: true }
  });
  if (!other || other.disabledAt)
    return { name: '已停用成员', text: '对方账号已停用。', icon: 'bell' as const };
  const stickerLabel = stickers.find((label) => label === (reply ? item.reply : item.sent));
  if (!stickerLabel) return null;
  return {
    subjectId: item.id,
    stickerLabel,
    canRespond: !reply && !item.reply,
    name: other.name,
    avatar: other.avatar,
    text: reply ? '回应了你 · ' + stickerLabel : wording[stickerLabel],
    answer: !reply && item.reply ? '已回应 · ' + item.reply : undefined
  };
}

export const greetings: Registry = {
  greetings: { access: 'user', run: today },
  'greetings/send': { access: 'user', write: true, run: send },
  'greetings/respond': { access: 'user', write: true, run: respond }
};
