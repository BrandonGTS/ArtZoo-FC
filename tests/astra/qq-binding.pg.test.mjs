import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { conflict } from '../../apps/web/server/astra/contract.ts';
import { dataOf, login, member, request } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import { activityTime } from '../fixtures/astra-activities.mjs';
import { apply, preview, restore, changeStatus, confirmation } from '../fixtures/astra-lifecycle.mjs';
import {
  base,
  minute,
  mockBridge,
  clearBridge,
  enabledGroup,
  synthetic,
  groups,
  issue,
  cancel,
  unlink,
  toggle,
  command,
  send,
  bind,
  binding,
  privateOnly
} from '../fixtures/astra-qq.mjs';

let isolated, db, owner;
before(async () => {
  mockBridge();
  isolated = await createAstraDatabase();
  db = isolated.db;
  owner = await member(db, { role: 'SUPER_ADMIN' });
});
after(async () => {
  clearBridge();
  await isolated?.close();
});
const group = () => enabledGroup(owner);
const code = (entry) => db.qqCode.findUniqueOrThrow({ where: { id: entry.id } });
const linked = (entry) => db.qqBinding.findUniqueOrThrow({ where: { id: entry.id } });
const active = (g) =>
  db.qqBinding.findMany({ where: { groupId: g.id, revokedAt: null }, select: { id: true, accountId: true } });
const events = (g) => db.qqEvent.findMany({ where: { groupId: g.id } });
const resultIs = (value, expected) => assert.ok(value.code === expected, '核销结果不符合约定');
async function rejected(event, at) {
  const response = await send(event, at);
  resultIs(response, 'BIND_REJECTED');
  assert.ok(typeof response.reply === 'string' && response.reply.length > 0);
}

test('跨群不能消费绑定码；回到正确群只核销一次，原始消息、标识与绑定码不进入业务表、历史和回执', async () => {
  const actor = await member(db),
    other = await member(db);
  const selected = await group(),
    wrong = await group();
  const requestId = randomUUID();
  const issued = await issue(actor, selected, base, { requestId });
  const event = command(selected, issued.command);
  await rejected({ ...event, groupOpenId: wrong.groupOpenId }, base + 1);
  assert.equal((await code(issued)).usedAt, null);
  assert.equal((await groups(actor, base + 1)).pending.id, issued.id);
  const answer = await send(event, base + 2);
  resultIs(answer, 'BOUND');
  assert.ok(typeof answer.reply === 'string' && answer.reply.length > 0);
  const view = await groups(actor, base + 3);
  assert.ok(!view.pending);
  const entry = await binding(actor, selected, base + 3);
  assert.ok(Object.keys(entry).sort().join(' ') === 'boundAt id version');
  assert.equal(entry.boundAt, base + 2);
  assert.equal(entry.version, 1);
  assert.ok(!(await binding(other, selected, base + 3)));
  assert.ok(!(await binding(actor, wrong, base + 3)));
  await issue(actor, selected, base + 3, { status: 409 });
  await cancel(actor, issued, base + 3, { status: 409 });
  const row = await linked(entry);
  assert.ok(/^[a-f0-9]{64}$/.test(row.memberHash));
  assert.equal(row.accountId, actor.account.id);
  assert.equal(row.groupId, selected.id);
  assert.equal((await code(issued)).usedAt.getTime(), base + 2);
  await rejected(command(selected, issued.command), base + 4);
  const replay = await send(event, base + 5);
  resultIs(replay, 'BOUND');
  assert.ok(replay.reply === null);
  assert.equal((await active(selected)).length, 1);
  const saved = await events(selected);
  assert.equal(saved.length, 2);
  privateOnly(
    [
      view,
      row,
      saved,
      await events(wrong),
      await code(issued),
      await db.audit.findMany(),
      await db.requestReceipt.findMany({ where: { requestId } })
    ],
    selected.groupOpenId,
    wrong.groupOpenId,
    event.memberOpenId,
    event.eventId,
    event.text,
    event.text.slice(3),
    actor.cookie
  );
  for (const statement of ['UPDATE "QqEvent" SET code=code WHERE id=$1', 'DELETE FROM "QqEvent" WHERE id=$1'])
    await assert.rejects(isolated.pool.query(statement, [saved[0].id]), (error) => error.code === '23514');
});

test('有效期最后一毫秒仍可核销，恰好五分钟拒绝。主动取消、重发与停群再启用都不复活旧命令', async () => {
  const selected = await group();
  const one = await member(db),
    two = await member(db);
  const first = await issue(one, selected),
    expired = await issue(two, selected);
  const end = base + 5 * minute;
  resultIs(await send(command(selected, first.command), end - 1), 'BOUND');
  await rejected(command(selected, expired.command), end);
  assert.equal((await code(expired)).usedAt, null);
  const next = await issue(two, selected, end + 1);
  await cancel(two, next, end + 2);
  await rejected(command(selected, next.command), end + 3);
  const prior = await issue(two, selected, end + 4);
  const pending = await issue(two, selected, end + 5);
  await rejected(command(selected, prior.command), end + 6);
  const closed = await toggle(owner, selected, false, end + 7);
  await send(command(selected, pending.command), end + 7, { status: 403 });
  const renewed = await toggle(owner, closed, true, end + 8);
  await rejected(command(selected, pending.command), end + 9);
  assert.ok(!(await binding(two, selected, end + 9)));
  assert.equal((await active(selected)).length, 1);
  const latest = await issue(two, renewed, end + 10);
  resultIs(await send(command(selected, latest.command), end + 11), 'BOUND');
  assert.equal((await active(selected)).length, 2);
});

test('核销绑定原始会话，退出原设备后即使另一个设备仍在线也不通过，过期会话和授权版本变化同样无效', async () => {
  const selected = await group();
  const actor = await member(db),
    device = { ...actor, cookie: await login(actor) };
  const issued = await issue(actor, selected);
  await dataOf(await request('auth/logout', { cookie: actor.cookie, body: {} }));
  await rejected(command(selected, issued.command), base + 1);
  assert.ok(!(await binding(device, selected, base + 1)));
  const fresh = await issue(device, selected, base + 2);
  resultIs(await send(command(selected, fresh.command), base + 3), 'BOUND');
  const expired = await member(db),
    changed = await member(db);
  const old = await issue(expired, selected),
    stale = await issue(changed, selected);
  await db.session.updateMany({
    where: { accountId: expired.account.id },
    data: { createdAt: new Date(Date.now() - 2 * minute), expiresAt: new Date(Date.now() - minute) }
  });
  await db.account.updateMany({ where: { id: changed.account.id }, data: { authVersion: { increment: 1 } } });
  await rejected(command(selected, old.command), base + 4);
  await rejected(command(selected, stale.command), base + 4);
  assert.deepEqual(
    (await active(selected)).map((row) => row.accountId),
    [actor.account.id]
  );
});

test('两名群成员并发核销同一码只产生一次绑定。重复事件换随机数同时到达，只返回一次回复', async () => {
  const selected = await group();
  const actor = await member(db),
    other = await member(db);
  const pending = await issue(actor, selected);
  const pair = [command(selected, pending.command), command(selected, pending.command)];
  const replies = await Promise.all(pair.map((input) => send(input, base + 1)));
  assert.deepEqual(replies.map((r) => r.code).sort(), ['BIND_REJECTED', 'BOUND']);
  assert.equal((await code(pending)).usedAt.getTime(), base + 1);
  assert.equal((await active(selected)).length, 1);
  const linkedId = (await binding(actor, selected, base + 1)).id;
  assert.equal(await db.audit.count({ where: { targetId: linkedId, action: 'QQ_BOUND' } }), 1);
  for (let i = 0; i < 2; i++) {
    const replay = await send(pair[i], base + 2);
    resultIs(replay, replies[i].code);
    assert.ok(replay.reply === null);
  }
  const next = await issue(other, selected, base + 3);
  const event = command(selected, next.command);
  const same = await Promise.all([send(event, base + 4), send(event, base + 4)]);
  assert.ok(same.every((r) => r.code === 'BOUND'));
  assert.equal(same.filter((r) => typeof r.reply === 'string').length, 1);
  assert.equal(same.filter((r) => r.reply === null).length, 1);
  assert.equal((await events(selected)).length, 3);
  assert.equal((await active(selected)).length, 2);
});

test('同群的同一群身份不能同时认领两个账号，未获绑定的命令不消耗。另一个群中的相同平台标识独立', async () => {
  const selected = await group(),
    other = await group();
  const people = [await member(db), await member(db)];
  const issued = await Promise.all(people.map((actor) => issue(actor, selected)));
  const memberOpenId = synthetic();
  const replies = await Promise.all(
    issued.map((entry) => send(command(selected, entry.command, { memberOpenId }), base + 1))
  );
  const index = replies.findIndex((r) => r.code === 'BOUND');
  assert.ok(index >= 0);
  resultIs(replies[1 - index], 'BIND_REJECTED');
  const winner = people[index],
    loser = people[1 - index];
  assert.equal((await code(issued[1 - index])).usedAt, null);
  assert.equal((await groups(loser, base + 2)).pending.id, issued[1 - index].id);
  const row = await linked(await binding(winner, selected, base + 2));
  assert.equal(row.accountId, winner.account.id);
  assert.ok(!(await binding(loser, selected, base + 2)));
  const elsewhere = await bind(winner, other, base + 3, memberOpenId);
  const otherRow = await linked(elsewhere.binding);
  assert.ok(row.memberHash !== otherRow.memberHash);
  assert.equal(otherRow.accountId, winner.account.id);
  resultIs(await send(command(selected, issued[1 - index].command), base + 5), 'BOUND');
  assert.equal((await active(selected)).length, 2);
  assert.equal((await active(other)).length, 1);
});

test('只有本人可以确认解绑。关群和全局关闭后仍能解绑，重试不重复记账，恢复群后旧事件不重建绑定', async () => {
  const selected = await group();
  const actor = await member(db),
    other = await member(db);
  const issued = await issue(actor, selected);
  const event = command(selected, issued.command);
  resultIs(await send(event, base + 1), 'BOUND');
  const entry = await binding(actor, selected, base + 1);
  await unlink(other, entry, base + 2, { status: 404 });
  await unlink(owner, entry, base + 2, { status: 404 });
  await unlink(actor, entry, base + 2, { confirmed: false, status: 400 });
  await unlink(actor, entry, base + 2, { confirmed: undefined, status: 400 });
  await unlink(actor, entry, base + 2, { version: entry.version + 1, status: 409 });
  await unlink(actor, entry, base + 2, { expectedViewer: other.account.id, status: 409 });
  const closed = await toggle(owner, selected, false, base + 3);
  const paused = (await groups(actor, base + 3)).groups.find((row) => row.id === selected.id);
  assert.equal(paused.enabled, false);
  assert.equal(paused.binding.id, entry.id);
  assert.ok(!(await groups(other, base + 3)).groups.some((row) => row.id === selected.id));
  const requestId = randomUUID();
  try {
    mockBridge('off');
    const board = await groups(actor, base + 4);
    assert.equal(board.mode, 'off');
    assert.equal(board.groups.length, 1);
    assert.equal(board.groups[0].binding.id, entry.id);
    assert.equal(board.groups[0].enabled, false);
    for (let i = 0; i < 2; i++)
      assert.deepEqual(await unlink(actor, entry, base + 5 + i, { requestId }), { id: entry.id });
    await unlink(actor, entry, base + 7, { status: 404 });
    assert.deepEqual((await groups(actor, base + 7)).groups, []);
  } finally {
    mockBridge();
  }
  const old = await linked(entry);
  assert.equal(old.revokedAt.getTime(), base + 5);
  assert.equal(old.version, entry.version + 1);
  assert.equal(await db.audit.count({ where: { targetId: entry.id, action: 'QQ_UNLINK' } }), 1);
  const reopened = { ...selected, ...(await toggle(owner, closed, true, base + 8)) };
  const replay = await send(event, base + 9);
  resultIs(replay, 'BOUND');
  assert.ok(replay.reply === null);
  assert.ok(!(await binding(actor, selected, base + 9)));
  const fresh = await bind(actor, reopened, base + 10, event.memberOpenId);
  assert.notEqual(fresh.binding.id, entry.id);
  assert.equal((await active(selected)).length, 1);
});

test('解绑提交时中断，绑定、版本、审计与回执一起回滚，可用同一请求号重试', async () => {
  const selected = await group(),
    actor = await member(db);
  const { binding: entry } = await bind(actor, selected);
  const path = 'qq/unlink',
    requestId = randomUUID();
  const api = activityTime(path, base + 2)[path];
  const where = { targetId: entry.id, action: 'QQ_UNLINK' };
  let staged;
  const registry = {
    [path]: {
      ...api,
      async run(tx, ctx) {
        await api.run(tx, ctx);
        staged = [
          await tx.qqBinding.count({
            where: { id: entry.id, version: entry.version + 1, revokedAt: new Date(base + 2) }
          }),
          await tx.audit.count({ where })
        ];
        conflict('模拟解绑提交中断');
      }
    }
  };
  await dataOf(
    await request(path, {
      cookie: actor.cookie,
      registry,
      body: {
        id: entry.id,
        version: entry.version,
        confirmed: true,
        expectedViewer: actor.account.id,
        requestId
      }
    }),
    409
  );
  assert.deepEqual(staged, [1, 1]);
  assert.deepEqual(await binding(actor, selected, base + 3), entry);
  assert.equal(await db.audit.count({ where }), 0);
  assert.equal(await db.requestReceipt.count({ where: { requestId } }), 0);
  assert.deepEqual(await unlink(actor, entry, base + 4, { requestId }), { id: entry.id });
  assert.equal(await db.audit.count({ where }), 1);
  assert.equal(await db.requestReceipt.count({ where: { requestId } }), 1);
});

test('新增绑定或待用码都会使停用预览失效，停用撤销两者，恢复须重新绑定', async () => {
  const actor = await member(db),
    selected = await group(),
    other = await group();
  const empty = await preview(owner, actor, base);
  const { binding: entry, memberOpenId } = await bind(actor, selected);
  await changeStatus(owner, confirmation(empty), base + 2, 409);
  const afterBinding = await preview(owner, actor, base + 2);
  assert.equal(afterBinding.qqBindings, 1);
  const pending = await issue(actor, other, base + 3);
  await changeStatus(owner, confirmation(afterBinding), base + 4, 409);
  const plan = await preview(owner, actor, base + 4);
  assert.equal(plan.qqBindings, 1);
  assert.equal(plan.qqCodes, 1);
  privateOnly(
    plan,
    memberOpenId,
    pending.command,
    pending.command.slice(3),
    selected.groupOpenId,
    other.groupOpenId
  );
  await apply(owner, plan, base + 5);
  assert.equal((await linked(entry)).revokedAt.getTime(), base + 5);
  assert.equal((await code(pending)).canceledAt.getTime(), base + 5);
  await groups(actor, base + 6, 401);
  await rejected(command(other, pending.command), base + 6);
  const resumed = await restore(owner, actor, base + 7);
  assert.ok(!(await binding(resumed, selected, base + 8)));
  assert.ok(!(await groups(resumed, base + 8)).pending);
  await rejected(command(other, pending.command), base + 8);
  const next = await bind(resumed, selected, base + 9, memberOpenId);
  assert.notEqual(next.binding.id, entry.id);
  assert.equal((await active(selected)).length, 1);
});
