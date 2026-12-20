import { scoreSummary, calendarKey, lock, lockShared, type Tx } from '@artzoo/db/astra';
import { reject, type Context } from '../contract';
import { readIdentity } from '../session';

// Order matters: requester account, request receipt, calendar, associated
// content and finally recipients. Inbox projection never takes this lock.
export { calendarKey };
export async function calendar(tx: Tx, ctx: Context, write = false) {
  await (write ? lock : lockShared)(tx, calendarKey);
  const previous = ctx.actor?.id;
  if (previous) {
    await readIdentity(tx, ctx);
    if (ctx.actor?.id !== previous) reject('SESSION_CHANGED', '登录状态有变化，请重新登录后重试。', 401);
  }
  const expected = ctx.query.get('expectedViewer');
  if (expected !== null && expected !== ctx.actor?.id)
    reject('SESSION_CHANGED', '账号已切换，请重新打开。', 409);
  ctx.now = ctx.clock?.() ?? new Date();
  return ctx.now;
}

export async function checkGameAccess(tx: Tx, accountId: string, kind: string, now: Date) {
  if (kind !== 'offline' && (await scoreSummary(tx, accountId, now)).restricted)
    reject('FORBIDDEN', '当前活动点数已达 3 点，暂时不能报名或发起游戏活动。', 403);
}
