import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { member } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import {
  base,
  mockBridge,
  clearBridge,
  groups,
  manage,
  createGroup,
  enabledGroup,
  toggle,
  notify,
  issue,
  synthetic,
  privateOnly
} from '../fixtures/astra-qq.mjs';

let isolated, db, owner, admin, user;
before(async () => {
  mockBridge();
  isolated = await createAstraDatabase();
  db = isolated.db;
  owner = await member(db, { role: 'SUPER_ADMIN', membership: 'FRIEND' });
  admin = await member(db, { role: 'ADMIN' });
  user = await member(db);
});
after(async () => {
  clearBridge();
  await isolated?.close();
});
const current = (group) => db.qqGroup.findUniqueOrThrow({ where: { id: group.id } });
const shown = (view, group) => view.groups.find((row) => row.id === group.id);
function fields(row, names) {
  assert.ok(Object.keys(row).sort().join(' ') === names.split(' ').sort().join(' '), '返回字段超出约定');
}

test('缺少配置默认关闭，账号和超管仍能打开设置页，不能登记或签发', async () => {
  const active = await enabledGroup(owner);
  for (const configure of [clearBridge, () => mockBridge('off')]) {
    configure();
    try {
      const account = await groups(user),
        desk = await manage(owner);
      for (const view of [account, desk]) {
        assert.equal(view.mode, 'off');
        assert.equal(view.groups.length, 0);
      }
      await createGroup(owner, base, { status: 503 });
      await issue(user, active, base, { status: 503 });
    } finally {
      mockBridge();
    }
  }
  assert.equal((await groups(user)).mode, 'mock');
  assert.ok(shown(await groups(user), active));
});

test('仅超管可登记、预览与切换开关，账号页不含内部标识；访客、伪造身份和切换账号的旧请求均被拒绝', async () => {
  const group = await createGroup(owner);
  const state = await current(group);
  await groups(null, base, 401);
  for (const actor of [null, user, admin]) {
    const status = actor ? 403 : 401;
    await manage(actor, base, status);
    await createGroup(actor, base, { status });
    await toggle(actor, group, true, base, { status });
    await notify(actor, group, true, base, { status });
  }
  const expectedViewer = admin.account.id;
  await manage(owner, base, 409, { expectedViewer });
  await groups(user, base, 409, { expectedViewer });
  await toggle(owner, group, true, base, { status: 409, expectedViewer });
  await createGroup(owner, base, { status: 409, expectedViewer });
  const desk = await manage(owner);
  fields(desk, 'mode groups templates unknown now');
  assert.equal(desk.mode, 'mock');
  assert.equal(desk.now, base);
  assert.deepEqual(desk.unknown, []);
  for (const item of desk.templates) fields(item, 'id name hint pattern example');
  const entry = shown(desk, group);
  fields(entry, 'id name version generation enabled notify');
  assert.equal(entry.enabled, false);
  assert.equal(entry.notify, false);
  assert.equal(entry.version, group.version);
  const view = await groups(user);
  assert.ok(!shown(view, group));
  privateOnly([view, desk, state], group.groupOpenId);
  assert.ok(/^[a-f0-9]{64}$/.test(state.scope));
  assert.equal((await current(group)).version, state.version);
});

test('名称和外部群标识按边界校验，重复名称或标识冲突，同号重试只登记一次，回执与审计不含原始标识', async () => {
  const before = await db.qqGroup.count();
  for (const name of ['', '   ', '名称@成员', '群名\u0001', '字'.repeat(41)])
    await createGroup(owner, base, { name, status: 400 });
  for (const groupOpenId of [
    synthetic().slice(0, 4),
    synthetic() + '?',
    synthetic() + '群',
    synthetic().repeat(5)
  ])
    await createGroup(owner, base, { groupOpenId, status: 400 });
  assert.equal(await db.qqGroup.count(), before);
  const name = '合'.repeat(40),
    groupOpenId = synthetic().repeat(5).slice(0, 128);
  const requestId = randomUUID(),
    args = { name, groupOpenId, requestId };
  const [first, again] = await Promise.all([createGroup(owner, base, args), createGroup(owner, base, args)]);
  assert.equal(first.id, again.id);
  assert.equal(first.version, again.version);
  await createGroup(owner, base, { name, status: 409 });
  await createGroup(owner, base, { groupOpenId, status: 409 });
  await createGroup(owner, base, { ...args, name: '换名', status: 409 });
  assert.equal(await db.qqGroup.count(), before + 1);
  assert.equal(await db.requestReceipt.count({ where: { requestId } }), 1);
  privateOnly(
    [
      await current(first),
      await db.audit.findMany({ where: { targetId: first.id } }),
      await db.requestReceipt.findMany({ where: { requestId } })
    ],
    groupOpenId
  );
  await createGroup(owner, base, { name: '群', groupOpenId: synthetic().slice(0, 5) });
});

test('启用及通知开关独立。关群作废未使用的码，重启不恢复通知，旧版本不能覆盖新设置', async () => {
  const initial = await createGroup(owner);
  await issue(user, initial, base, { status: 404 });
  await notify(owner, initial, true, base, { status: 409 });
  const enabled = await toggle(owner, initial, true, base + 1);
  const opened = await current(enabled);
  assert.ok(opened.enabled && !opened.notify);
  assert.equal(enabled.version, initial.version + 1);
  const visible = shown(await groups(user, base + 1), initial);
  fields(visible, 'id name version enabled');
  assert.equal(visible.enabled, true);
  await toggle(owner, initial, false, base + 1, { status: 409 });
  const live = await notify(owner, enabled, true, base + 2);
  assert.ok((await current(live)).notify);
  const code = await issue(user, live, base + 3);
  const requestId = randomUUID();
  const closed = await toggle(owner, live, false, base + 4, { requestId });
  const replay = await toggle(owner, live, false, base + 5, { requestId });
  assert.equal(closed.version, replay.version);
  const off = await current(closed);
  assert.ok(!off.enabled && !off.notify);
  assert.ok(off.generation > opened.generation);
  assert.ok(!shown(await groups(user, base + 5), initial));
  const invalid = await db.qqCode.findUniqueOrThrow({ where: { id: code.id } });
  assert.equal(invalid.canceledAt.getTime(), base + 4);
  assert.equal(invalid.usedAt, null);
  const renewed = await toggle(owner, closed, true, base + 6);
  const final = await current(renewed);
  assert.ok(final.enabled && !final.notify);
  assert.ok(!(await groups(user, base + 6)).pending);
  await issue(user, enabled, base + 7, { status: 409 });
  await issue(user, renewed, base + 7);
});

test('相同外部标识在不同应用与机器人中彼此隔离，切换配置不会跨域签发', async () => {
  const original = await enabledGroup(owner);
  for (const scope of [{ appId: synthetic() }, { botId: synthetic() }]) {
    mockBridge('mock', scope);
    try {
      assert.ok(!shown(await manage(owner), original));
      assert.ok(!shown(await groups(user), original));
      await issue(user, original, base, { status: 404 });
      const other = await enabledGroup(owner, base, {
        name: original.name,
        groupOpenId: original.groupOpenId
      });
      assert.notEqual(other.id, original.id);
      assert.ok(shown(await groups(user), other));
    } finally {
      mockBridge();
    }
  }
  assert.ok(shown(await groups(user), original));
});
