import { deskPage } from './desk';
import { lock, lockShared, type Tx } from '@artzoo/db/astra';
import {
  assertVersion,
  conflict,
  id,
  missing,
  reject,
  signed,
  text,
  type Context,
  type Registry
} from '../contract';

const key = 'site';
const fields = { id: true, text: true, createdAt: true } as const;

async function read(tx: Tx, ctx?: Context) {
  await lockShared(tx, 'announcement:' + key);
  const { version, current } = await tx.announcementBoard.findUniqueOrThrow({
    where: { key },
    select: { version: true, current: { select: fields } }
  });
  const board = { version, current: current && { ...current, createdAt: current.createdAt.getTime() } };
  if (!ctx) return board;
  const total = await tx.announcement.count();
  const { page, range } = deskPage(ctx, total);
  const rows = await tx.announcement.findMany({
    ...range,
    select: { ...fields, author: { select: { name: true } } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }]
  });
  return {
    ...board,
    ...(ctx.query.has('page') && { page, total }),
    items: rows.map((row) => ({ ...row, createdAt: row.createdAt.getTime(), author: row.author.name }))
  };
}

async function change(tx: Tx, ctx: Context, publish: boolean) {
  const actorId = signed(ctx).id;
  await lock(tx, 'announcement:' + key);
  const prior = await tx.announcementBoard.findUniqueOrThrow({ where: { key } });
  assertVersion(ctx.body.version, prior.version);
  let currentId: string | null;
  if (publish) {
    const content = text(ctx.body.text, 'text', 2000);
    if (/[\u0080-\u009f\u202a-\u202e\u2066-\u2069]/u.test(content))
      reject('VALIDATION_ERROR', '请移除特殊控制字符。', 400, 'text');
    const created = await tx.announcement.create({
      data: { text: content, authorId: actorId, createdAt: ctx.now }
    });
    currentId = created.id;
  } else {
    currentId = ctx.body.id === null ? null : id(ctx.body.id);
    if (currentId === prior.currentId) conflict('公告展示状态没有变化，请刷新。');
    if (currentId && !(await tx.announcement.findUnique({ where: { id: currentId }, select: { id: true } })))
      missing();
  }
  const { version } = await tx.announcementBoard.update({
    where: { key },
    data: { currentId, version: { increment: 1 } }
  });
  const action = publish ? 'publish' : currentId ? 'display' : 'stop';
  await tx.audit.create({
    data: {
      actorId,
      targetId: currentId ?? prior.currentId!,
      action: 'announcement.' + action,
      reason: publish ? '发布公告' : currentId ? '重新展示公告' : '停止展示公告',
      before: { currentId: prior.currentId, version: prior.version },
      after: { currentId, version }
    }
  });
  return { version };
}

export const announcements: Registry = {
  announcement: { access: 'public', run: (tx) => read(tx) },
  'management/announcements': { access: 'admin', run: (tx, ctx) => read(tx, ctx) },
  'management/announcements/publish': {
    access: 'admin',
    write: true,
    run: (tx, ctx) => change(tx, ctx, true)
  },
  'management/announcements/display': {
    access: 'admin',
    write: true,
    run: (tx, ctx) => change(tx, ctx, false)
  }
};
