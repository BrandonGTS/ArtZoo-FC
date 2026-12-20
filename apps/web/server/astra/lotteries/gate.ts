import { eligibilityKey, lock, lockShared, lotteryCatalog, type Tx } from '@artzoo/db/astra';
import { assertVersion, conflict, id, missing, reject, type Context } from '../contract';
import { readIdentity } from '../session';

export async function gate(tx: Tx, ctx: Context, mode: 'read' | 'write' | 'sign' | 'display' = 'read') {
  await (mode === 'sign' ? lock : lockShared)(tx, eligibilityKey);
  await (mode === 'write' ? lock : lockShared)(tx, lotteryCatalog);
  const account = ctx.actor?.id;
  if (account) {
    await readIdentity(tx, ctx);
    if (ctx.actor?.id !== account) reject('SESSION_CHANGED', '登录状态有变化，请重新登录。', 401);
  }
  if (
    (ctx.query.has('expectedViewer') && ctx.query.get('expectedViewer') !== account) ||
    ('expectedViewer' in ctx.body && ctx.body.expectedViewer !== account)
  )
    reject('SESSION_CHANGED', '账号已切换，请重新打开页面。', 409);
  for (const name of ['accountId', 'creatorId', 'actorId', 'memberId', 'viewerId', 'userId']) {
    if (name in ctx.body || (ctx.query.has(name) && !(mode === 'display' && name === 'memberId')))
      reject('VALIDATION_ERROR', '请使用本人账号。');
  }
  ctx.now = ctx.clock?.() ?? new Date();
  return ctx.now;
}
export function identifiers(value: string | null, limit = 50) {
  if (!value) return [];
  const values = value.split(',');
  if (values.length > limit) reject('VALIDATION_ERROR', '查询的场次过多，请分批查看。');
  return [...new Set(values.map((v) => id(v)))];
}
export async function writable(tx: Tx, ctx: Context, requireOpen = true) {
  const now = await gate(tx, ctx, 'write');
  const row = await tx.lottery.findFirst({ where: { id: id(ctx.body.id), removedAt: null } });
  if (!row) missing();
  assertVersion(ctx.body.revision, row.revision);
  if (requireOpen && (row.state !== 'OPEN' || row.drawAt <= now)) conflict('本场已截止或取消。');
  return row;
}
export const monthDays = (month: string) => ({ gte: month + '-01', lte: month + '-31' });
