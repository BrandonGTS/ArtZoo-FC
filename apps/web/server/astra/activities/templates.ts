import { lock, lockShared, type Tx } from '@artzoo/db/astra';
import { assertVersion, conflict, id, missing, signed, type Context, type Registry } from '../contract';
import { setImages, detachImages } from '../media/references';
import { parseDraft } from './draft';

const subject = 'activity-template';
const select = { id: true, version: true } as const;

async function list(tx: Tx, ctx: Context) {
  const ownerId = signed(ctx).id;
  await lockShared(tx, 'templates:' + ownerId);
  const items = await tx.activityTemplate.findMany({
    where: { ownerId },
    select: { ...select, template: true },
    orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }]
  });
  return { items };
}
async function existing(tx: Tx, ctx: Context, ownerId: string) {
  const key = id(ctx.body.id);
  const item = await tx.activityTemplate.findFirst({ where: { id: key, ownerId }, select });
  if (!item) missing();
  assertVersion(ctx.body.version, item.version);
  return { id: key };
}
async function save(tx: Tx, ctx: Context) {
  const ownerId = signed(ctx).id;
  await lock(tx, 'templates:' + ownerId);
  const where = ctx.body.id === undefined ? undefined : await existing(tx, ctx, ownerId);
  if (!where && (await tx.activityTemplate.count({ where: { ownerId } })) >= 20)
    conflict('最多保存 20 份模板，请选择覆盖或删除旧模板。');
  const {
    saved: template,
    data: { coverUrl }
  } = parseDraft(ctx.body.draft, true);
  const result = where
    ? await tx.activityTemplate.update({ where, data: { template, version: { increment: 1 } }, select })
    : await tx.activityTemplate.create({ data: { ownerId, template }, select });
  if (coverUrl || where)
    await setImages(
      tx,
      { subject, targetId: result.id, ownerId, kind: 'activity', audience: 'OWNER' },
      coverUrl ? [coverUrl] : []
    );
  return result;
}
async function remove(tx: Tx, ctx: Context) {
  const ownerId = signed(ctx).id;
  await lock(tx, 'templates:' + ownerId);
  const where = await existing(tx, ctx, ownerId);
  await tx.activityTemplate.delete({ where });
  await detachImages(tx, subject, [where.id]);
  return where;
}
export const activityTemplates: Registry = {
  'activities/templates': { access: 'member', run: list },
  'activities/template-save': { access: 'member', write: true, run: save },
  'activities/template-remove': { access: 'user', write: true, run: remove }
};
