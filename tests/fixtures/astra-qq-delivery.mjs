import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { toBeijingPicker } from '@artzoo/domain';
import { activityDraft, scheduleOf } from './astra-activities.mjs';
import {
  base,
  hour,
  writeAt,
  enabledGroup,
  notify,
  synthetic,
  scopeOf,
  bridge,
  command,
  signedRequest,
  dispatch,
  privateOnly
} from './astra-qq.mjs';

export const lease = 30000;
export const duty = (start, patch = {}) =>
  activityDraft({
    kind: 'duty',
    composition: 'LIGHT',
    startsAt: toBeijingPicker(start),
    ...patch
  });
export const publish = (host, at = base, patch = {}, start = at + 6 * hour, extra = {}) =>
  writeAt(host, 'activities/create', { draft: duty(start, patch), ...extra }, at);
export const edit = (host, event, at, patch = {}, start = Date.parse(event.startsAt)) =>
  writeAt(host, 'activities/edit', { ...scheduleOf(event), draft: duty(start, patch) }, at);

export async function announcing(owner, at = base) {
  const group = await enabledGroup(owner, at);
  return { ...group, ...(await notify(owner, group, true, at)) };
}
export const queue = (db, group, event, filters = {}) =>
  db.qqDelivery.findMany({
    where: { groupId: group.id, ...(event && { activityId: event.id }), ...filters },
    orderBy: [{ dueAt: 'asc' }, { id: 'asc' }]
  });
export const row = (db, item) => db.qqDelivery.findUniqueOrThrow({ where: { id: item.id } });
export async function listing(db, group, event) {
  const rows = await db.qqListing.findMany({
    where: { groupId: group.id, activityId: event.id, scheduleVersion: event.scheduleVersion }
  });
  assert.equal(rows.length, 1);
  assert.ok(/^[0-9]{8}$/.test(rows[0].code));
  return rows[0];
}

export const deliverRequest = (group, path, params, at, status = 200) =>
  bridge('deliveries/' + path, { ...scopeOf(group), ...params }, at, { status });
export async function claim(group, at = base, clientId = randomUUID()) {
  const { item } = await deliverRequest(group, 'claim', { clientId }, at);
  if (item === null) return null;
  assert.equal(Object.keys(item).sort().join(' '), 'fence id leaseUntil');
  assert.equal(item.leaseUntil, at + lease);
  return { ...item, clientId };
}
export const handle = ({ clientId, id, fence }) => ({ clientId, id, fence });
export const begin = (group, item, at, status = 200) =>
  deliverRequest(group, 'begin', handle(item), at, status);
export function ack(group, item, at, outcome = 'SENT', messageId = undefined, status = 200) {
  return deliverRequest(group, 'ack', { ...handle(item), outcome, messageId }, at, status);
}
export async function deliver(db, group, event, at = base, kind = 'PUBLISHED', messageId = synthetic()) {
  const item = await claim(group, at);
  assert.ok(item, '应当存在可领取的投递');
  const task = await row(db, item);
  assert.equal(task.activityId, event.id);
  assert.equal(task.scheduleVersion, event.scheduleVersion);
  assert.equal(task.kind, kind);
  const sent = await begin(group, item, at);
  assert.equal(sent.id, item.id);
  assert.equal(sent.fence, item.fence);
  assert.equal(sent.leaseUntil, at + lease);
  assert.ok(typeof sent.text === 'string' && sent.text.length > 0);
  assert.deepEqual(await ack(group, item, at, 'SENT', messageId), { id: item.id, outcome: 'SENT' });
  assert.equal((await row(db, item)).state, 'SENT');
  const { code } = await listing(db, group, event);
  assert.ok(sent.text.includes(code), '通知缺少当前版本报名编号');
  return { item, code, messageId, text: sent.text };
}
export const book = (group, link, fields = '', replyTo = undefined) =>
  command(group, '报名' + (fields ? ' ' + fields : ''), { memberOpenId: link.memberOpenId, replyTo });

export async function respond(input, at, expected = 'BOOKED', repeated = false) {
  // “报名”也可能出现在通用回复中。只按整条带参命令核查原文泄漏。
  const result = await dispatch(signedRequest('commands', input, at), 'commands', at);
  privateOnly(
    result,
    input.groupOpenId,
    input.memberOpenId,
    input.eventId,
    input.replyTo,
    input.text === '报名' ? undefined : input.text
  );
  assert.ok(result.code === expected, '群报名结果与预期不符');
  if (repeated) assert.ok(result.reply === null);
  else assert.ok(typeof result.reply === 'string' && result.reply.length > 0);
  return result;
}
export const denied = (input, at) => respond(input, at, 'BOOK_REJECTED');
