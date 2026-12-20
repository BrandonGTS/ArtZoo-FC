import { lock, lockShared, qqKey, type Tx } from '@artzoo/db/astra';
import { reject, signed, type Context } from '../contract';
import { fingerprint } from '../service';
import { readIdentity } from '../session';

export type QqConfig = { mode: 'mock' | 'official'; appId: string; botId: string; appHash: string };
export function settings(): QqConfig | null {
  const mode = process.env.ASTRA_QQ_MODE;
  if (!mode || mode === 'off') return null;
  const local = process.env.ARTZOO_DEPLOYMENT_ENV === 'local';
  const appId = process.env.ASTRA_QQ_APP_ID ?? '',
    botId = process.env.ASTRA_QQ_BOT_ID ?? '';
  if (
    (mode !== 'mock' && mode !== 'official') ||
    (mode === 'mock' && !local) ||
    (mode === 'official' && local) ||
    !validId(appId) ||
    !validId(botId) ||
    !/^[0-9a-f]{64}$/.test(process.env.ASTRA_QQ_BRIDGE_KEY ?? '')
  )
    reject('SERVICE_UNAVAILABLE', '机器人尚未正确配置。', 503);
  return { mode, appId, botId, appHash: fingerprint(['qq-app', mode, appId, botId].join(':')) };
}
export function enabled() {
  return settings() ?? reject('SERVICE_UNAVAILABLE', '机器人尚未启用。', 503);
}
function validId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
}
export function externalId(value: unknown) {
  if (!validId(value) || value.length < 5) reject('VALIDATION_ERROR', '请检查平台编号。');
  return value;
}
export function groupScope(config: QqConfig, value: unknown) {
  return fingerprint('qq-scope:' + config.appHash + ':' + externalId(value));
}
export const codeDigest = (code: string) => fingerprint('qq-code:' + code);
export async function websiteGate(tx: Tx, ctx: Context, write = false) {
  const before = signed(ctx).id;
  await (write ? lock : lockShared)(tx, qqKey);
  await readIdentity(tx, ctx);
  if (ctx.actor?.id !== before) reject('SESSION_CHANGED', '登录状态有变化，请重新登录。', 401);
  if (
    (ctx.query.has('expectedViewer') && ctx.query.get('expectedViewer') !== before) ||
    ('expectedViewer' in ctx.body && ctx.body.expectedViewer !== before)
  )
    reject('SESSION_CHANGED', '账号已切换，请重新打开。', 409);
  for (const k of [
    'accountId',
    'actorId',
    'userId',
    'creatorId',
    'memberId',
    'memberOpenId',
    'sessionHash',
    'viewerId'
  ]) {
    if (k in ctx.body || ctx.query.has(k)) reject('VALIDATION_ERROR', '请使用本人身份操作。');
  }
  ctx.now = ctx.clock?.() ?? new Date();
  return ctx.now;
}
