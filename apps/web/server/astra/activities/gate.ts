import { lock, lockShared, type Tx } from '@artzoo/db/astra';
import { reject, type Context } from '../contract';
import { readIdentity } from '../session';

// Order matters: requester account, request receipt, calendar, associated
// content and finally recipients. Inbox projection never takes this lock.
export const calendarKey = 'activity-calendar';
export async function calendar(tx: Tx, ctx: Context, write = false) {
  await (write ? lock : lockShared)(tx, calendarKey);
  const previous = ctx.actor?.id;
  if (previous) {
    await readIdentity(tx, ctx);
    if (ctx.actor?.id !== previous) reject('SESSION_CHANGED', '登录状态有变化，请重新登录后重试。', 401);
  }
  ctx.now = ctx.clock?.() ?? new Date();
  return ctx.now;
}
