import { beijingDateKey, toBeijingParts, toBeijingPicker } from '@artzoo/domain';
import { day, hour, minute, getAt, writeAt } from './astra-scores.mjs';

export { day, hour, minute, getAt, writeAt };
// 使用创建测试账号之后的北京自然月；会话有效期仍由真实时钟判断。
export const base = Date.parse(String(toBeijingParts(Date.now()).year + 1) + '-01-01T00:00:00+08:00');
export const beijing = (at) => toBeijingPicker(at, 'second') + '+08:00';
export function lotteryDraft(drawAt, patch = {}) {
  return {
    title: '一起庆祝',
    kind: 'ORDINARY',
    mode: 'MANUAL',
    audience: 'MEMBER_FRIEND',
    month: null,
    minDays: null,
    drawAt: beijing(drawAt),
    prizes: [{ name: '纪念品', quantity: 1 }],
    ...patch
  };
}
export function monthlyDraft(month, minDays, drawAt, patch = {}) {
  return lotteryDraft(drawAt, { kind: 'MONTHLY', mode: 'AUTO', month, minDays, ...patch });
}

const viewer = (actor) => actor?.account.id;
function command(actor, path, body, at, { requestId, status = 200 } = {}) {
  return writeAt(
    actor,
    path,
    {
      expectedViewer: viewer(actor),
      ...body,
      ...(requestId ? { requestId } : {})
    },
    at,
    status
  );
}
export const createLottery = (actor, draft, at = base, options) =>
  command(actor, 'lotteries/create', { draft }, at, options);
export function sign(actor, at, options = {}) {
  return command(actor, 'checkins/sign', { today: options.today ?? beijingDateKey(at) }, at, options);
}
export function drawDetail(actor, event, at, status = 200) {
  return getAt(actor, 'lotteries/detail', { id: event.id }, at, status);
}
export async function mine(actor, event, at) {
  const result = await getAt(actor, 'lotteries/mine', { ids: event.id, expectedViewer: viewer(actor) }, at);
  return result.items.find((row) => row.id === event.id);
}
function enroll(actor, event, at, entryVersion, status, action) {
  const { id, revision } = event;
  return command(actor, 'lotteries/' + action, { id, revision, entryVersion }, at, { status });
}
export const join = (actor, event, at, entryVersion = 0, status = 200) =>
  enroll(actor, event, at, entryVersion, status, 'join');
export const leave = (actor, event, at, entryVersion = 1, status = 200) =>
  enroll(actor, event, at, entryVersion, status, 'leave');
export const cancel = (actor, { id, revision }, at, options) =>
  command(actor, 'lotteries/cancel', { id, revision, confirmed: true }, at, options);
export const moderate = (actor, { id, revision }, at, options) =>
  command(
    actor,
    'lotteries/moderate',
    {
      id,
      revision,
      confirmed: true,
      reason: '仅限后台查看的治理原因'
    },
    at,
    options
  );
