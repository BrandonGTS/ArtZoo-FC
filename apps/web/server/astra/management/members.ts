import { eligibilityKey, recordEligibility, lock, lockShared, type Account, type Tx } from '@artzoo/db/astra';
import {
  assertVersion,
  choice,
  conflict,
  forbidden,
  id,
  missing,
  page,
  paged,
  reject,
  signed,
  text,
  type Context,
  type Registry
} from '../contract';

const identity = { id: true, name: true, region: true, world: true } as const;
const status = { membership: true, role: true, disabledAt: true, version: true } as const;
const memberFields = { ...identity, ...status, avatar: true } as const;
type State = Pick<Account, keyof typeof status>;

function label(person: Pick<Account, keyof typeof identity>) {
  const { id, name, region, world } = person;
  return { id, name, location: [region, world] };
}
export function accountStatus(person: State) {
  return {
    membership: person.membership === 'MEMBER' ? '正式成员' : '其他亲友',
    role: person.role,
    disabled: !!person.disabledAt,
    version: person.version
  };
}
export function expectOwner(ctx: Context) {
  const actor = signed(ctx);
  const expected = ctx.query.get('expectedViewer');
  if (
    (expected !== null && expected !== actor.id) ||
    (ctx.body.expectedViewer !== undefined && ctx.body.expectedViewer !== actor.id)
  )
    reject('SESSION_CHANGED', '账号已切换，请重新打开管理中心。', 409);
  return actor;
}
async function list(tx: Tx, ctx: Context) {
  expectOwner(ctx);
  const window = page(ctx.query);
  const rows = await tx.account.findMany({
    ...window,
    select: memberFields,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }]
  });
  const { items, next } = paged(rows, window.take);
  if (next) ctx.headers.set('X-Astra-Next-Cursor', next);
  return items.map((row) => ({ ...label(row), ...accountStatus(row), avatar: row.avatar }));
}

async function history(tx: Tx, ctx: Context) {
  expectOwner(ctx);
  const targetId = id(ctx.query.get('id'));
  await lockShared(tx, 'account:' + targetId);
  if (!(await tx.account.findUnique({ where: { id: targetId }, select: { id: true } }))) missing();
  const window = page(ctx.query);
  const rows = await tx.audit.findMany({
    ...window,
    where: { targetId, action: { in: ['MEMBER_CHANGED', 'MEMBER_DISABLED', 'MEMBER_RESTORED'] } },
    select: {
      id: true,
      actor: { select: identity },
      action: true,
      before: true,
      after: true,
      reason: true,
      createdAt: true
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }]
  });
  const { items, next } = paged(rows, window.take);
  if (next) ctx.headers.set('X-Astra-Next-Cursor', next);
  return items.map((row) => ({ ...row, actor: label(row.actor), createdAt: row.createdAt.getTime() }));
}

// A normal role update never implicitly enables or disables a member.
export async function managedTarget(tx: Tx, ctx: Context, targetId: string) {
  if (signed(ctx).id === targetId) forbidden();
  const where = { id: targetId };
  // Two owners attempting to change each other must not each try to upgrade the other's actor lock.
  const first = await tx.account.findUnique({ where, select: { role: true } });
  if (!first) missing();
  if (first.role === 'SUPER_ADMIN') forbidden();
  await lock(tx, 'account:' + targetId);
  const current = await tx.account.findUnique({ where, select: { ...memberFields, authVersion: true } });
  if (!current) missing();
  if (current.role === 'SUPER_ADMIN') forbidden();
  assertVersion(ctx.body.version, current.version);
  return current;
}

export function managementReason(value: unknown) {
  const reason = text(value, 'reason', 1000);
  if (/[\u0080-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]|\/invite\//iu.test(reason))
    reject('VALIDATION_ERROR', '请移除特殊控制字符或邀请链接。', 400, 'reason');
  return reason;
}

async function change(tx: Tx, ctx: Context) {
  const actorId = expectOwner(ctx).id;
  const targetId = id(ctx.body.id);
  if (ctx.body.role === 'SUPER_ADMIN') forbidden();
  const current = await managedTarget(tx, ctx, targetId);
  if (current.disabledAt) conflict('请先恢复账号，再修改身份和职责。');
  if (ctx.body.disabled !== false) conflict('请在账号状态操作中单独确认。');
  const role = choice(ctx.body.role, ['NONE', 'ADMIN'] as const, 'role');
  const membership =
    choice(ctx.body.membership, ['正式成员', '其他亲友'] as const, 'membership') === '正式成员'
      ? 'MEMBER'
      : 'FRIEND';
  if (current.role === 'ADMIN' && membership !== current.membership)
    reject('VALIDATION_ERROR', '请先解除管理职责并保存，再调整参与身份。', 400, 'membership');
  if (role === 'ADMIN' && (membership !== 'MEMBER' || current.membership !== 'MEMBER'))
    reject('VALIDATION_ERROR', '只能任命正式成员。请先将参与身份改为正式成员并保存。', 400, 'role');
  const reason = managementReason(ctx.body.reason);
  if (membership === current.membership && role === current.role)
    reject('VALIDATION_ERROR', '请选择需要变更的身份或职责。');
  await lock(tx, eligibilityKey);
  const now = ctx.clock?.() ?? new Date();
  const updated = await tx.account.update({
    where: { id: targetId, version: current.version, disabledAt: null },
    data: { membership, role, version: { increment: 1 } },
    select: status
  });
  await recordEligibility(tx, targetId, current, updated, now);
  await tx.audit.create({
    data: {
      createdAt: now,
      actorId,
      targetId,
      action: 'MEMBER_CHANGED',
      reason,
      before: accountStatus(current),
      after: accountStatus(updated)
    }
  });
  return { id: targetId, version: updated.version };
}

export const managementMembers: Registry = {
  'management/members': { access: 'owner', run: list },
  'management/members/history': { access: 'owner', run: history },
  'management/members/update': { access: 'owner', write: true, run: change }
};
