import { randomBytes } from 'node:crypto';
import type { Tx } from '@artzoo/db/astra';
import { digest } from '../auth/password';
import {
  assertVersion,
  conflict,
  id,
  missing,
  reject,
  signed,
  type Context,
  type Registry
} from '../contract';
import { codeDigest, enabled, settings, websiteGate } from './scope';

const available = { usedAt: null, canceledAt: null } as const;
const identity = (ctx: Context) => ({ accountId: signed(ctx).id, sessionHash: digest(ctx.credential!) });
async function groups(tx: Tx, ctx: Context) {
  const now = await websiteGate(tx, ctx);
  const config = settings();
  const viewer = identity(ctx);
  const bound = { accountId: viewer.accountId, revokedAt: null };
  const records = await tx.qqGroup.findMany({
    where: config
      ? { appHash: config.appHash, OR: [{ enabled: true }, { bindings: { some: bound } }] }
      : { bindings: { some: bound } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      name: true,
      enabled: true,
      version: true,
      generation: true,
      bindings: { where: bound, select: { id: true, version: true, boundAt: true } }
    }
  });
  const active = config
    ? await tx.qqCode.findFirst({
        where: { ...viewer, ...available, createdAt: { lte: now }, expiresAt: { gt: now } },
        select: { id: true, groupId: true, generation: true, expiresAt: true }
      })
    : null;
  const pending =
    active && records.some((g) => g.id === active.groupId && g.generation === active.generation && g.enabled)
      ? { id: active.id, groupId: active.groupId, expiresAt: active.expiresAt.getTime() }
      : undefined;
  return {
    now: now.getTime(),
    mode: config?.mode ?? 'off',
    pending,
    groups: records.map(({ id, name, version, enabled, bindings }) => {
      const b = bindings[0];
      return {
        id,
        name,
        version,
        enabled: !!config && enabled,
        binding: b ? { ...b, boundAt: b.boundAt.getTime() } : undefined
      };
    })
  };
}
async function issue(tx: Tx, ctx: Context) {
  const now = await websiteGate(tx, ctx, true);
  const config = enabled(),
    groupId = id(ctx.body.groupId, 'groupId');
  const viewer = identity(ctx),
    accountId = viewer.accountId;
  const group = await tx.qqGroup.findFirst({
    where: { id: groupId, appHash: config.appHash, enabled: true }
  });
  if (!group) missing();
  assertVersion(ctx.body.version, group.version);
  if (await tx.qqBinding.findFirst({ where: { accountId, groupId, revokedAt: null } }))
    conflict('这个群已经绑定。');
  const requestId = ctx.requestId;
  if (await tx.qqCode.findUnique({ where: { accountId_requestId: { accountId, requestId } } }))
    conflict('此请求已经签发过，请查看当前状态或重新生成。');
  const recent = await tx.qqCode.count({
    where: { accountId, createdAt: { gt: new Date(now.getTime() - 900000) } }
  });
  if (recent >= 5) reject('RATE_LIMITED', '15 分钟内最多生成 5 次，请稍后再试。', 429);
  await tx.qqCode.updateMany({ where: { accountId, ...available }, data: { canceledAt: now } });
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(now.getTime() + 300000);
  const result = await tx.qqCode.create({
    data: {
      ...viewer,
      groupId,
      requestId,
      generation: group.generation,
      digest: codeDigest(token),
      createdAt: now,
      expiresAt
    },
    select: { id: true }
  });
  return {
    id: result.id,
    groupId,
    now: now.getTime(),
    expiresAt: expiresAt.getTime(),
    command: '绑定 ' + token
  };
}
async function cancel(tx: Tx, ctx: Context) {
  const now = await websiteGate(tx, ctx, true);
  const row = await tx.qqCode.findFirst({ where: { id: id(ctx.body.id), ...identity(ctx) } });
  if (!row) missing();
  if (row.usedAt || row.canceledAt || row.expiresAt <= now) conflict('这条命令已经失效，请刷新群状态。');
  return tx.qqCode.update({ where: { id: row.id }, data: { canceledAt: now }, select: { id: true } });
}
async function unlink(tx: Tx, ctx: Context) {
  const now = await websiteGate(tx, ctx, true);
  const accountId = signed(ctx).id;
  if (ctx.body.confirmed !== true) reject('VALIDATION_ERROR', '请确认解除绑定。');
  const current = await tx.qqBinding.findFirst({
    where: { id: id(ctx.body.id), accountId, revokedAt: null }
  });
  if (!current) missing();
  assertVersion(ctx.body.version, current.version);
  const result = await tx.qqBinding.update({
    where: { id: current.id },
    data: { revokedAt: now, version: { increment: 1 } },
    select: { id: true }
  });
  await tx.audit.create({
    data: {
      actorId: accountId,
      targetId: current.id,
      createdAt: now,
      reason: '本人确认解除群身份',
      action: 'QQ_UNLINK',
      before: { groupId: current.groupId },
      after: { revoked: true }
    }
  });
  return result;
}
export const qqAccount: Registry = {
  'qq/groups': { access: 'user', run: groups },
  'qq/issue': { access: 'user', write: true, receipt: false, run: issue },
  'qq/cancel': { access: 'user', write: true, receipt: false, run: cancel },
  'qq/unlink': { access: 'user', write: true, run: unlink }
};
