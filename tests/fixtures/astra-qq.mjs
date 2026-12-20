import assert from 'node:assert/strict';
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { getAt, writeAt, minute, hour, day } from './astra-scores.mjs';

export { getAt, writeAt, minute, hour, day };
export const base = Math.floor(Date.now() / minute) * minute + day;
export const synthetic = () => randomBytes(20).toString('base64url');
const key = randomBytes(32);
const app = { appId: synthetic(), botId: synthetic() };
let identity = app;
export function mockBridge(mode = 'mock', scope = {}) {
  identity = { ...app, ...scope };
  process.env.ASTRA_QQ_MODE = mode;
  process.env.ASTRA_QQ_APP_ID = identity.appId;
  process.env.ASTRA_QQ_BOT_ID = identity.botId;
  process.env.ASTRA_QQ_BRIDGE_KEY = key.toString('hex');
}
export function clearBridge() {
  delete process.env.ASTRA_QQ_MODE;
  delete process.env.ASTRA_QQ_APP_ID;
  delete process.env.ASTRA_QQ_BOT_ID;
  delete process.env.ASTRA_QQ_BRIDGE_KEY;
}
export function privateOnly(value, ...marks) {
  const raw = JSON.stringify(value, (_, v) => (typeof v === 'bigint' ? String(v) : v)) ?? '';
  const markers = [...marks, identity.appId, identity.botId, key.toString('hex')];
  assert.ok(
    markers.every((mark) => !mark || !raw.includes(mark)),
    '响应或持久化记录出现敏感内容'
  );
}
const viewer = (actor) => (actor ? { expectedViewer: actor.account.id } : {});
export function website(
  actor,
  path,
  body,
  at = base,
  { status = 200, requestId = randomUUID(), ...extra } = {}
) {
  return writeAt(actor, path, { ...viewer(actor), ...body, requestId, ...extra }, at, status);
}
export const groups = (actor, at = base, status = 200, extra = {}) =>
  getAt(actor, 'qq/groups', { ...viewer(actor), ...extra }, at, status);
export const manage = (actor, at = base, status = 200, extra = {}) =>
  getAt(actor, 'management/groups', { ...viewer(actor), ...extra }, at, status);
export const groupAction = (actor, action, body, at = base, options) =>
  website(actor, 'management/groups/' + action, body, at, options);
export const toggle = (actor, { id, version }, enabled, at = base, options) =>
  groupAction(actor, 'toggle', { id, version, enabled, confirmed: true }, at, options);
export const notify = (actor, { id, version }, enabled, at = base, options) =>
  groupAction(actor, 'notify', { id, version, enabled }, at, options);
export async function createGroup(
  owner,
  at = base,
  { groupOpenId = synthetic(), name = '测试群' + randomUUID().slice(0, 8), ...options } = {}
) {
  const result = await groupAction(owner, 'create', { name, groupOpenId }, at, options);
  privateOnly(result, groupOpenId);
  return { ...result, groupOpenId, name };
}
export async function enabledGroup(owner, at = base, options) {
  const group = await createGroup(owner, at, options);
  return { ...group, ...(await toggle(owner, group, true, at)) };
}
export const issue = (actor, group, at = base, options) =>
  website(actor, 'qq/issue', { groupId: group.id, version: group.version }, at, options);
export const cancel = (actor, { id }, at = base, options) => website(actor, 'qq/cancel', { id }, at, options);
export const unlink = (actor, { id, version }, at = base, options) =>
  website(actor, 'qq/unlink', { id, version, confirmed: true }, at, options);
export async function binding(actor, group, at = base) {
  return (await groups(actor, at)).groups.find((row) => row.id === group.id)?.binding;
}
export const scopeOf = (group) => ({ ...identity, groupOpenId: group.groupOpenId });
export const command = (group, text, patch = {}) => ({
  ...scopeOf(group),
  memberOpenId: synthetic(),
  eventId: synthetic(),
  text,
  ...patch
});
export const nonce = () => randomBytes(16).toString('hex');
export const prefix = '/api/astra-qq/';
export function signedRequest(path, body, at = base, options = {}) {
  const route = prefix + path;
  const raw = options.raw ?? JSON.stringify(body);
  const time = String(options.time ?? Math.floor(at / 1000));
  const stamp = options.nonce ?? nonce();
  const digest = createHash('sha256').update(raw).digest('hex');
  const canonical = [time, stamp, 'POST', options.signedRoute ?? route, digest].join('\n');
  const signature = createHmac('sha256', options.wrongKey ? randomBytes(32) : key)
    .update(canonical, 'ascii')
    .digest('hex');
  const method = options.method ?? 'POST';
  return new Request('https://astra.invalid' + route + (options.query ?? ''), {
    method,
    headers: {
      'content-type': 'application/json',
      'x-astra-time': time,
      'x-astra-nonce': stamp,
      'x-astra-signature': signature,
      ...options.headers
    },
    ...(method === 'GET' ? {} : { body: options.sent ?? raw })
  });
}
// 仅直接调用本地处理函数，不经过 fetch 或任何真实机器人。
export async function dispatch(request, path, at = base, status = 200) {
  const { dispatchQq } = await import('../../apps/web/server/astra/qq/bridge.ts');
  const response = await dispatchQq(request, path, () => new Date(at));
  assert.equal(response.status, status);
  const result = await response.json();
  assert.equal(result.ok, status === 200);
  return result.ok ? result.data : result.error;
}
export async function bridge(path, body, at = base, { status = 200, ...options } = {}) {
  const response = await dispatch(signedRequest(path, body, at, options), path, at, status);
  privateOnly(
    response,
    body.groupOpenId,
    body.memberOpenId,
    body.eventId,
    body.text,
    typeof body.text === 'string' && body.text.startsWith('绑定 ') ? body.text.slice(3) : undefined
  );
  return response;
}
export const send = (body, at = base, options) => bridge('commands', body, at, options);
export async function bind(actor, group, at = base, memberOpenId = synthetic()) {
  const issued = await issue(actor, group, at);
  const event = command(group, issued.command, { memberOpenId });
  const result = await send(event, at + 1);
  assert.ok(result.code === 'BOUND');
  const linked = await binding(actor, group, at + 1);
  assert.ok(linked);
  return { binding: linked, memberOpenId };
}
