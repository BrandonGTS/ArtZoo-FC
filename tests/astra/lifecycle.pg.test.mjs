import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { dataOf, login, makeAccount, member, request } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import { base, day, writeAt } from '../fixtures/astra-scores.mjs';
import {
  preview,
  confirmation,
  apply,
  changeStatus,
  restore,
  updatePath,
  history,
  withoutFingerprint
} from '../fixtures/astra-lifecycle.mjs';

let isolated, db, owner, otherOwner, admin;
before(async () => {
  isolated = await createAstraDatabase();
  db = isolated.db;
  owner = await member(db, { role: 'SUPER_ADMIN' });
  otherOwner = await member(db, { role: 'SUPER_ADMIN' });
  admin = await member(db, { role: 'ADMIN' });
});
after(async () => isolated?.close());

const statusOf = ({ account }) =>
  db.account.findUniqueOrThrow({
    where: { id: account.id },
    select: { id: true, disabledAt: true, role: true, membership: true, authVersion: true, version: true }
  });
const transitions = ({ account }) =>
  db.accountTransition.findMany({
    where: { accountId: account.id },
    orderBy: [{ at: 'asc' }, { seq: 'asc' }]
  });
const receipts = (body) => db.requestReceipt.count({ where: { requestId: body.requestId } });
const session = async (cookie) => dataOf(await request('session', { cookie }));
const profile = async (viewer, target, status) =>
  dataOf(
    await request('members/profile', { cookie: viewer?.cookie, query: { id: target.account.id } }),
    status
  );
const settings = (target, version, membership, role = 'NONE') => ({
  id: target.account.id,
  version,
  role,
  membership,
  disabled: false,
  reason: '更新参与身份与职责'
});

test('仅超管可预览或变更他人状态，超管互相保护，身份冒用与目标不存在时不产生操作记录', async () => {
  const who = await member(db, { membership: 'FRIEND' });
  const original = await statusOf(who);
  const plan = await preview(owner, who);
  for (const viewer of [null, who, admin]) {
    const expected = viewer ? 403 : 401;
    const spoof = { actorId: owner.account.id, role: 'SUPER_ADMIN' };
    await preview(viewer, who, base, expected, spoof);
    const body = confirmation(plan, spoof);
    await changeStatus(viewer, body, base, expected);
    assert.equal(await receipts(body), 0);
  }
  for (const target of [owner, otherOwner]) {
    await preview(owner, target, base, 403);
    await changeStatus(
      owner,
      confirmation(plan, { id: target.account.id, version: target.account.version }),
      base,
      403
    );
  }
  for (const [id, status] of [
    [randomUUID(), 404],
    ['invalid', 400]
  ]) {
    await preview(owner, who, base, status, { id });
    await changeStatus(owner, confirmation(plan, { id }), base, status);
  }
  const expectedViewer = otherOwner.account.id;
  await preview(owner, who, base, 409, { expectedViewer });
  await changeStatus(owner, confirmation(plan, { expectedViewer }), base, 409);
  assert.deepEqual(await statusOf(who), original);
  assert.equal((await history(owner, who)).length, 0);
  assert.equal((await transitions(who)).length, 0);
});

test('状态命令要求明确确认、合法原因、匹配的版本与指纹，不能借复用命令反复停用', async () => {
  const who = await makeAccount(db);
  const plan = await preview(owner, who);
  assert.equal(plan.disabled, false);
  assert.equal(plan.sessions, 0);
  assert.ok(typeof plan.fingerprint === 'string' && plan.fingerprint.length > 0);
  const original = await statusOf(who);
  for (const patch of [
    { confirmed: undefined },
    { confirmed: false },
    { confirmed: 'true' },
    { fingerprint: undefined },
    { fingerprint: '' },
    { reason: '' },
    { reason: '  ' },
    { reason: '\u200b' },
    { reason: '/invite/omitted' },
    { reason: '因'.repeat(1001) }
  ]) {
    const rejected = confirmation(plan, patch);
    await changeStatus(owner, rejected, base, 400);
    assert.equal(await receipts(rejected), 0);
  }
  for (const patch of [{ disabled: false }, { version: plan.version + 1 }, { fingerprint: 'invalid' }]) {
    const rejected = confirmation(plan, patch);
    await changeStatus(owner, rejected, base, 409);
    assert.equal(await receipts(rejected), 0);
  }
  assert.deepEqual(await statusOf(who), original);
  assert.deepEqual(await history(owner, who), []);
  const body = confirmation(plan, { reason: '因'.repeat(1000) });
  const result = await changeStatus(owner, body);
  assert.equal(result.disabled, true);
  await changeStatus(owner, confirmation(plan), base, 409);
  const now = await preview(owner, who);
  await changeStatus(owner, confirmation(now, { disabled: true }), base, 409);
  await changeStatus(owner, confirmation(now, { fingerprint: plan.fingerprint }), base, 409);
  await changeStatus(owner, confirmation(now, { reason: '复' }), base + 1);
  const reasons = (await history(owner, who)).map((event) => event.reason.length).sort((a, b) => a - b);
  assert.deepEqual(reasons, [1, 1000]);
});

test('同号并发停用只生效一次。其他超管和改动载荷不得复用回执，恢复后旧回执不会再停用', async () => {
  const who = await member(db);
  const plan = await preview(owner, who);
  const body = confirmation(plan);
  const [accepted, dupe] = await Promise.all([changeStatus(owner, body), changeStatus(owner, body)]);
  assert.deepEqual(dupe, accepted);
  assert.deepEqual(accepted, { id: plan.id, version: plan.version + 1, disabled: true });
  await changeStatus(otherOwner, body, base, 409);
  await changeStatus(owner, { ...body, reason: '另一个原因' }, base, 409);
  assert.equal(await receipts(body), 1);
  assert.equal((await history(owner, who)).length, 1);
  assert.equal((await transitions(who)).length, 1);
  const fresh = await restore(otherOwner, who);
  assert.deepEqual(await changeStatus(owner, body, base + 2), accepted);
  assert.equal((await statusOf(who)).disabledAt, null);
  assert.equal((await session(fresh.cookie)).user.id, who.account.id);
  assert.equal((await transitions(who)).length, 2);
});

test('有效会话数量相同但设备已更换也必须重读影响，账号职责变化同样使旧确认失效', async () => {
  const who = await member(db);
  const first = await preview(owner, who);
  assert.equal(first.sessions, 1);
  const second = await login(who);
  const both = await preview(owner, who, base + 1);
  assert.equal(both.sessions, 2);
  await changeStatus(owner, confirmation(first), base + 1, 409);
  await dataOf(await request('auth/logout', { cookie: who.cookie, body: {} }));
  const latest = await preview(owner, who, base + 2);
  assert.equal(latest.sessions, 1);
  assert.ok(first.fingerprint !== latest.fingerprint);
  await changeStatus(owner, confirmation(first), base + 2, 409);
  assert.equal((await session(second)).user.id, who.account.id);
  const updated = await writeAt(
    owner,
    updatePath,
    settings(who, latest.version, '正式成员', 'ADMIN'),
    base + 3
  );
  const newRole = await preview(owner, who, base + 4);
  assert.ok(newRole.fingerprint !== latest.fingerprint);
  assert.equal(newRole.version, updated.version);
  await changeStatus(owner, confirmation(latest, { version: updated.version }), base + 4, 409);
  assert.deepEqual(await transitions(who), []);
  await apply(owner, newRole, base + 4);
  assert.equal((await statusOf(who)).role, 'ADMIN');
});

test('停用立即撤销所有有效设备，登录和原会话写入均失败。恢复后必须重新登录，原权限与目录可见性恢复', async () => {
  const who = await member(db, { role: 'ADMIN' });
  const accountId = who.account.id;
  const second = await login(who);
  const prior = await statusOf(who);
  const now = Date.now();
  const sessionRow = (patch) => ({
    tokenHash: randomBytes(32).toString('hex'),
    accountId,
    authVersion: prior.authVersion,
    createdAt: new Date(now - day),
    expiresAt: new Date(now + day),
    ...patch
  });
  await db.session.createMany({
    data: [
      sessionRow({ revokedAt: new Date(now - 1) }),
      sessionRow({ expiresAt: new Date(now - 1) }),
      sessionRow({ authVersion: prior.authVersion + 1 })
    ]
  });
  const at = base + 40 * day;
  await profile(owner, who, 200);
  const plan = await preview(owner, who, at, 200, { expectedViewer: owner.account.id });
  assert.deepEqual(withoutFingerprint(plan), {
    id: accountId,
    version: prior.version,
    disabled: false,
    sessions: 2,
    affected: 0,
    hosted: [],
    joined: []
  });
  const result = await apply(owner, plan, at);
  const disabled = await statusOf(who);
  assert.equal(disabled.disabledAt.getTime(), at);
  assert.equal(disabled.authVersion, prior.authVersion + 1);
  assert.equal(disabled.version, prior.version + 1);
  assert.equal(await db.session.count({ where: { accountId, revokedAt: null } }), 0);
  await profile(owner, who, 404);
  for (const cookie of [who.cookie, second]) {
    const info = await session(cookie);
    assert.ok(!info.user && info.interruption === 'disabled');
    await dataOf(await request('management/announcements', { cookie }), 401);
    await dataOf(
      await request('greetings/send', { cookie, body: { to: owner.account.id, sticker: '挥手' } }),
      401
    );
  }
  await dataOf(await request('auth/login', { body: { phone: who.phone, password: who.password } }), 403);
  await writeAt(owner, updatePath, settings(who, result.version, '正式成员'), at + 1, 409);
  const active = await restore(owner, who, at + 1);
  const current = await statusOf(active);
  assert.equal(current.disabledAt, null);
  assert.equal(current.version, prior.version + 2);
  assert.equal(current.role, prior.role);
  assert.equal(current.membership, prior.membership);
  for (const cookie of [who.cookie, second]) {
    const info = await session(cookie);
    assert.ok(!info.user && info.interruption === 'expired');
    await dataOf(await request('management/announcements', { cookie }), 401);
  }
  assert.equal((await session(active.cookie)).user.id, accountId);
  await profile(owner, who, 200);
  await dataOf(await request('management/announcements', { cookie: active.cookie }));
  assert.equal(await db.session.count({ where: { accountId, revokedAt: null } }), 1);
});

test('身份与启停按生效毫秒和序号记录，纯职责调整不干扰资格历史。仅超管能读取影响和原因', async () => {
  const who = await makeAccount(db);
  const start = who.account.version;
  const roleOnly = await writeAt(owner, updatePath, settings(who, start, '正式成员', 'ADMIN'), base - 2);
  assert.deepEqual(await transitions(who), []);
  await writeAt(owner, updatePath, settings(who, roleOnly.version, '其他亲友', 'ADMIN'), base - 1, 400);
  const dismissed = await writeAt(owner, updatePath, settings(who, roleOnly.version, '正式成员'), base - 1);
  assert.deepEqual(await transitions(who), []);
  const friend = await writeAt(owner, updatePath, settings(who, dismissed.version, '其他亲友'), base - 1);
  const stop = await preview(owner, who, base);
  assert.equal(stop.version, friend.version);
  await apply(owner, stop);
  const resume = await preview(otherOwner, who, base);
  const resumed = await apply(otherOwner, resume);
  await writeAt(owner, updatePath, settings(who, resumed.version, '正式成员'), base + 1);
  const facts = await transitions(who);
  assert.deepEqual(
    facts.map((item) => [
      item.at.getTime(),
      item.version,
      item.beforeMembership,
      item.membership,
      item.wasDisabled,
      item.disabled
    ]),
    [
      [base - 1, start + 3, 'MEMBER', 'FRIEND', false, false],
      [base, start + 4, 'FRIEND', 'FRIEND', false, true],
      [base, start + 5, 'FRIEND', 'FRIEND', true, false],
      [base + 1, start + 6, 'FRIEND', 'MEMBER', false, false]
    ]
  );
  assert.ok(facts[1].seq < facts[2].seq);
  await history(admin, who, base, 403);
  await history(null, who, base, 401);
  const rows = await history(otherOwner, who);
  assert.equal(rows.length, 6);
  for (const [action, plan, operator] of [
    ['MEMBER_DISABLED', stop, owner],
    ['MEMBER_RESTORED', resume, otherOwner]
  ]) {
    const audit = rows.find((item) => item.action === action);
    assert.equal(audit.actor.id, operator.account.id);
    assert.equal(audit.reason, confirmation(plan).reason);
    assert.deepEqual(audit.before.impact, withoutFingerprint(plan));
    assert.equal(audit.before.version, plan.version);
    assert.equal(audit.after.version, plan.version + 1);
    assert.equal(audit.before.disabled, plan.disabled);
    assert.equal(audit.after.disabled, !plan.disabled);
    assert.ok(!JSON.stringify(audit).includes(plan.fingerprint));
  }
  const latest = await statusOf(who);
  assert.equal(latest.membership, 'MEMBER');
  assert.equal(latest.version, start + 6);
});

test('审计和资格时间线在数据库层拒绝修改与删除，现有记录保持原样', async () => {
  const target = await makeAccount(db);
  await apply(owner, await preview(owner, target));
  const [fact] = await transitions(target);
  const [audit] = await history(owner, target);
  const check = async (text, id) => {
    await assert.rejects(isolated.pool.query(text, [id]), (error) => error.code === '23514');
  };
  await check('UPDATE "Audit" SET "reason" = "reason" || chr(65) WHERE "id"=$1', audit.id);
  await check('DELETE FROM "Audit" WHERE "id"=$1', audit.id);
  await check('UPDATE "AccountTransition" SET "at"=now() WHERE "id"=$1', fact.id);
  await check('DELETE FROM "AccountTransition" WHERE "id"=$1', fact.id);
  assert.deepEqual(await transitions(target), [fact]);
  assert.deepEqual(await history(owner, target), [audit]);
});
