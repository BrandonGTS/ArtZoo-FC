import { deskViewer, deskPage, queueStatus } from './desk';
import { randomUUID } from 'node:crypto';
import { lock, lockShared, type Contact, type Tx } from '@artzoo/db/astra';
import {
  guestTextContainsSticker,
  GUEST_TEXT_ONLY_ERROR
} from '../../../components/guest-contact/text-policy';
import {
  assertVersion,
  conflict,
  forbidden,
  id,
  missing,
  page,
  paged,
  reject,
  signed,
  text,
  type Actor,
  type Context,
  type Registry
} from '../contract';
import { seal, unseal } from '../auth/password';
import { notifyAll } from '../messages/deliver';
import { chargeIn } from '../service';

const envelope = 'ASTRA_PHONE_KEY';
const eventKey = (key: string) => 'contact:' + key;
const purpose = (key: string) => 'contact.qq.' + key;
const staff = {
  membership: 'MEMBER' as const,
  role: { in: ['ADMIN', 'SUPER_ADMIN'] as ('ADMIN' | 'SUPER_ADMIN')[] },
  disabledAt: null
};

async function submit(tx: Tx, ctx: Context) {
  if (ctx.actor) forbidden();
  const qq = text(ctx.body.qq, 'qq', 12, 5);
  if (!/^[1-9]\d{4,11}$/.test(qq))
    reject('VALIDATION_ERROR', '请填写 5 至 12 位数字，首位不能为 0。', 400, 'qq');
  const message = text(ctx.body.message, 'message', 500);
  if (message.length > 500) reject('VALIDATION_ERROR', '留言不能超过 500 字。', 400, 'message');
  if (guestTextContainsSticker(message)) reject('VALIDATION_ERROR', GUEST_TEXT_ONLY_ERROR, 400, 'message');
  await chargeIn(tx, [
    { key: 'contact:source:' + ctx.source, limit: 5, seconds: 600 },
    { key: 'contact:qq:' + qq, limit: 3, seconds: 3600 }
  ]);
  const key = randomUUID();
  await tx.contact.create({
    data: { id: key, message, qqCipher: seal(qq, envelope, purpose(key)), createdAt: ctx.now }
  });
  const recipients = await tx.account.findMany({ where: staff, select: { id: true } });
  await notifyAll(
    tx,
    recipients.map(({ id: recipientId }) => ({
      recipientId,
      eventKey: eventKey(key),
      type: '系统',
      source: 'contact',
      subjectId: key,
      createdAt: ctx.now
    }))
  );
  return { id: key };
}

const select = {
  id: true,
  message: true,
  createdAt: true,
  processedAt: true,
  processor: { select: { name: true } },
  version: true
} as const;
type Entry = Pick<Contact, 'id' | 'message' | 'createdAt' | 'processedAt' | 'version'> & {
  processor: { name: string } | null;
};

async function summaries(tx: Tx, recipientId: string, rows: Entry[]) {
  const notices = await tx.notification.findMany({
    where: {
      recipientId,
      deletedAt: null,
      source: 'contact',
      eventKey: { in: rows.map((item) => eventKey(item.id)) }
    },
    select: { id: true, subjectId: true }
  });
  const ids = new Map(notices.map((item) => [item.subjectId, item.id]));
  return rows.map((item) => ({
    id: item.id,
    createdAt: item.createdAt.getTime(),
    message: item.message,
    version: item.version,
    noticeId: ids.get(item.id),
    processed:
      item.processedAt && item.processor
        ? { name: item.processor.name, at: item.processedAt.getTime() }
        : undefined
  }));
}

async function list(tx: Tx, ctx: Context) {
  const viewer = deskViewer(ctx);
  if (ctx.query.has('page') || ctx.query.has('status')) {
    const done = queueStatus(ctx);
    const waiting = await tx.contact.count({ where: { processedAt: null } });
    const handled = await tx.contact.count({ where: { processedAt: { not: null } } });
    const result = deskPage(ctx, done ? handled : waiting);
    const records = await tx.contact.findMany({
      where: { processedAt: done ? { not: null } : null },
      ...result.range,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select
    });
    return { page: result.page, waiting, handled, items: await summaries(tx, viewer.id, records) };
  }
  const paging = page(ctx.query);
  const rows = await tx.contact.findMany({
    ...paging,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select
  });
  const { items, next } = paged(rows, paging.take);
  return { items: await summaries(tx, signed(ctx).id, items), next };
}

async function detail(tx: Tx, ctx: Context) {
  const key = id(ctx.query.get('id'));
  await lockShared(tx, eventKey(key));
  const row = await tx.contact.findUnique({ where: { id: key }, select: { ...select, qqCipher: true } });
  if (!row) missing();
  const [summary] = await summaries(tx, signed(ctx).id, [row]);
  return { ...summary, qq: unseal(row.qqCipher, envelope, purpose(key)) };
}

async function handleContact(tx: Tx, ctx: Context) {
  const processorId = signed(ctx).id;
  const key = id(ctx.body.id);
  await lock(tx, eventKey(key));
  const current = await tx.contact.findUnique({
    where: { id: key },
    select: { version: true, processedAt: true }
  });
  if (!current) missing();
  if (current.processedAt) conflict('这条留言已由管理员处理，请查看最新状态。');
  assertVersion(ctx.body.version, current.version);
  const result = await tx.contact.update({
    where: { id: key },
    data: { processedAt: ctx.now, processorId, version: { increment: 1 } },
    select: { id: true, version: true }
  });
  await lock(tx, 'inbox:' + processorId);
  await tx.notification.updateMany({
    where: { recipientId: processorId, source: 'contact', subjectId: key, deletedAt: null },
    data: { readAt: ctx.now, batchId: null }
  });
  await tx.audit.create({
    data: {
      actorId: processorId,
      targetId: key,
      action: 'contact.process',
      reason: '标记访客留言为已处理',
      after: { version: result.version }
    }
  });
  return result;
}

export async function contactPreview(tx: Tx, actor: Actor, row: { subjectId: string | null; type: string }) {
  if (!row.subjectId || row.type !== '系统' || (actor.role !== 'ADMIN' && actor.role !== 'SUPER_ADMIN'))
    return null;
  const item = await tx.contact.findUnique({
    where: { id: row.subjectId },
    select: { id: true, processedAt: true }
  });
  if (!item) return null;
  return {
    name: '访客留言',
    text: '',
    icon: 'mail' as const,
    target: 'contact' as const,
    subjectId: item.id,
    processed: !!item.processedAt
  };
}

export const contacts: Registry = {
  contacts: { access: 'public', write: true, run: submit },
  'management/contacts': { access: 'admin', run: list },
  'management/contacts/detail': { access: 'admin', run: detail },
  'management/contacts/process': { access: 'admin', write: true, run: handleContact }
};
