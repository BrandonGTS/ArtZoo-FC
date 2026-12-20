import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { login } from '../_shared/astra-api.mjs';
import { base, getAt, writeAt } from './astra-scores.mjs';

export const impactPath = 'management/members/impact';
export const statusPath = 'management/members/status';
export const updatePath = 'management/members/update';
export const privateReason = '仅限超管查看的测试原因';
export const preview = (owner, target, at = base, status = 200, extra = {}) =>
  getAt(owner, impactPath, { id: target.account.id, ...extra }, at, status);

export function confirmation(plan, extra = {}) {
  return {
    id: plan.id,
    version: plan.version,
    disabled: !plan.disabled,
    fingerprint: plan.fingerprint,
    reason: privateReason,
    confirmed: true,
    requestId: randomUUID(),
    ...extra
  };
}
export const changeStatus = (owner, body, at = base, status = 200) =>
  writeAt(owner, statusPath, body, at, status);
export async function apply(owner, plan, at = base) {
  const result = await changeStatus(owner, confirmation(plan, { expectedViewer: owner.account.id }), at);
  assert.deepEqual(result, { id: plan.id, version: plan.version + 1, disabled: !plan.disabled });
  return result;
}
export async function restore(owner, target, at = base + 1) {
  const plan = await preview(owner, target, at);
  assert.equal(plan.disabled, true);
  assert.deepEqual([plan.sessions, plan.affected, plan.hosted, plan.joined], [0, 0, [], []]);
  const changed = await apply(owner, plan, at);
  return { ...target, account: { ...target.account, version: changed.version }, cookie: await login(target) };
}
export function withoutFingerprint(plan) {
  const visible = { ...plan };
  delete visible.fingerprint;
  return visible;
}
export const history = (owner, target, at = base, status = 200) =>
  getAt(owner, 'management/members/history', { id: target.account.id, limit: 100 }, at, status);
export const activityRow = (db, id) => db.activity.findUniqueOrThrow({ where: { id } });
export const bookingRow = (db, id) => db.registration.findUniqueOrThrow({ where: { id } });
export const affectedNotices = (db, ids) =>
  db.notification.findMany({
    where: { subjectId: { in: ids }, source: { in: ['activity-canceled', 'activity-disabled'] } },
    orderBy: { seq: 'asc' },
    select: { id: true, subjectId: true, source: true, recipientId: true, type: true, createdAt: true }
  });
