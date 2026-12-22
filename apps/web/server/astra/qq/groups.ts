import { retireQq, type Tx } from '@artzoo/db/astra';
import {
  assertVersion,
  choice,
  integer,
  conflict,
  id,
  missing,
  reject,
  signed,
  text,
  type Context,
  type Registry
} from '../contract';
import { kindName, noticeTitle, templates } from './templates';
import { enabled, groupScope, settings, websiteGate } from './scope';

const fields = {
  id: true,
  name: true,
  enabled: true,
  notify: true,
  generation: true,
  version: true
} as const;
const receipt = { id: true, version: true } as const;
async function board(tx: Tx, ctx: Context) {
  const now = await websiteGate(tx, ctx);
  const config = settings();
  const groups = config
    ? await tx.qqGroup.findMany({
        where: { appHash: config.appHash },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: fields
      })
    : [];
  const pending = groups.length
    ? await tx.qqDelivery.findMany({
        where: { groupId: { in: groups.map((item) => item.id) }, state: 'UNKNOWN' },
        orderBy: [{ startedAt: 'asc' }, { id: 'asc' }],
        take: 100,
        select: {
          id: true,
          groupId: true,
          kind: true,
          startedAt: true,
          fence: true,
          scheduleVersion: true,
          listing: {
            select: {
              code: true,
              activity: { select: { title: true, periodNumber: true, cancelCause: true } }
            }
          }
        }
      })
    : [];
  const unknown = pending.map(({ id, groupId, kind, startedAt, fence, scheduleVersion, listing }) => ({
    id,
    groupId,
    fence,
    kind: kindName(kind),
    startedAt: startedAt!.getTime(),
    summary: noticeTitle(kind, listing.activity) + ' · 第 ' + scheduleVersion + ' 版 · ' + listing.code
  }));
  return { now: now.getTime(), mode: config?.mode ?? 'off', groups, templates: templates(), unknown };
}
async function create(tx: Tx, ctx: Context) {
  const createdAt = await websiteGate(tx, ctx, true);
  const config = enabled(),
    appHash = config.appHash;
  const name = text(ctx.body.name, 'name', 40);
  if (/[@＠\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/u.test(name))
    reject('VALIDATION_ERROR', '请使用不含提及和控制符的群名。');
  const scope = groupScope(config, ctx.body.groupOpenId);
  if (await tx.qqGroup.findFirst({ where: { OR: [{ scope }, { appHash, name }] }, select: { id: true } }))
    conflict('群或名称已登记。');
  const saved = await tx.qqGroup.create({ data: { scope, appHash, name, createdAt }, select: receipt });
  await tx.audit.create({
    data: {
      actorId: signed(ctx).id,
      targetId: saved.id,
      createdAt,
      action: 'QQ_GROUP_CREATED',
      reason: '登记群，默认停用',
      after: { version: saved.version, enabled: false, notify: false }
    }
  });
  return saved;
}
async function configure(tx: Tx, ctx: Context, total: boolean) {
  const now = await websiteGate(tx, ctx, true);
  const config = enabled(),
    targetId = id(ctx.body.id);
  const value = ctx.body.enabled;
  if (typeof value !== 'boolean' || ctx.body.confirmed === false)
    reject('VALIDATION_ERROR', '请确认开关状态。');
  const current = await tx.qqGroup.findFirst({
    where: { id: targetId, appHash: config.appHash },
    select: fields
  });
  if (!current) missing();
  assertVersion(ctx.body.version, current.version);
  if (!total && !current.enabled) conflict('请先启用这个群。');
  if (value === (total ? current.enabled : current.notify)) conflict('群设置已经更新。');
  const changed = await tx.qqGroup.update({
    where: { id: targetId, version: current.version },
    data: {
      version: { increment: 1 },
      ...(total ? { enabled: value, notify: false, generation: { increment: 1 } } : { notify: value })
    },
    select: fields
  });
  if (!value) await retireQq(tx, { groupId: targetId }, now);
  if (total)
    await tx.qqCode.updateMany({
      where: { groupId: targetId, usedAt: null, canceledAt: null },
      data: { canceledAt: now }
    });
  const state = ({ version, generation, notify, enabled }: typeof changed) => ({
    version,
    generation,
    enabled,
    notify
  });
  await tx.audit.create({
    data: {
      actorId: signed(ctx).id,
      targetId,
      createdAt: now,
      action: total ? 'QQ_GROUP_STATUS' : 'QQ_GROUP_NOTICES',
      reason: (value ? '开启' : '关闭') + (total ? '群功能' : '群通知'),
      before: state(current),
      after: state(changed)
    }
  });
  return { id: targetId, version: changed.version };
}
async function resolve(tx: Tx, ctx: Context) {
  const now = await websiteGate(tx, ctx, true);
  const config = enabled();
  const targetId = id(ctx.body.id);
  const fence = integer(ctx.body.fence, 'fence', 1, 2147483647);
  const outcome = choice(ctx.body.outcome, ['SENT', 'CLOSED'] as const, 'outcome');
  const reason = text(ctx.body.reason, 'reason', 1000);
  if (ctx.body.confirmed !== true) reject('VALIDATION_ERROR', '请先核对并确认处理结果。');
  const row = await tx.qqDelivery.findFirst({
    where: {
      id: targetId,
      listing: { group: { appHash: config.appHash } }
    }
  });
  if (!row) missing();
  if (row.state !== 'UNKNOWN' || row.fence !== fence) conflict('投递状态已变化，请重新核对。');
  await tx.qqDelivery.update({
    where: { id: targetId, state: 'UNKNOWN', fence },
    data: { state: outcome, resolvedAt: now, finishedAt: now }
  });
  await tx.audit.create({
    data: {
      actorId: signed(ctx).id,
      targetId,
      action: 'QQ_DELIVERY_RESOLVED',
      createdAt: now,
      reason,
      before: { state: row.state, fence, groupId: row.groupId },
      after: { state: outcome, fence, groupId: row.groupId }
    }
  });
  return { id: targetId, outcome };
}
export const robotSettings: Registry = {
  'management/groups/resolve': { access: 'owner', write: true, run: resolve },
  'management/groups': { access: 'owner', run: board },
  'management/groups/create': { access: 'owner', write: true, run: create },
  'management/groups/toggle': { access: 'owner', write: true, run: (tx, ctx) => configure(tx, ctx, true) },
  'management/groups/notify': { access: 'owner', write: true, run: (tx, ctx) => configure(tx, ctx, false) }
};
