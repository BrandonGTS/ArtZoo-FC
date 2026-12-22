import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { conflict } from '../../apps/web/server/astra/contract.ts';
import { dataOf, login, member, request } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import { activityTime } from '../fixtures/astra-activities.mjs';
import { preview, apply, restore, changeStatus, confirmation } from '../fixtures/astra-lifecycle.mjs';
import {
  base,
  minute,
  mockBridge,
  clearBridge,
  groups,
  enabledGroup,
  issue,
  cancel,
  privateOnly
} from '../fixtures/astra-qq.mjs';

let isolated, db, owner, group, other;
before(async () => {
  mockBridge();
  isolated = await createAstraDatabase();
  db = isolated.db;
  owner = await member(db, { role: 'SUPER_ADMIN' });
  group = await enabledGroup(owner);
  other = await enabledGroup(owner);
});
after(async () => {
  clearBridge();
  await isolated?.close();
});

const code = (entry) => db.qqCode.findUniqueOrThrow({ where: { id: entry.id } });
const count = (actor) => db.qqCode.count({ where: { accountId: actor.account.id } });
const pending = async (actor, at = base) => (await groups(actor, at)).pending;
const current = (actor) =>
  db.qqCode.findMany({
    where: { accountId: actor.account.id, usedAt: null, canceledAt: null },
    select: { id: true }
  });
const commandPattern = /^绑定 [A-Za-z0-9_-]{43}$/u;
const receipts = (requestId) => db.requestReceipt.count({ where: { requestId } });

test('一次性命令只在签发时返回，不进通用回执、状态、审计和数据库原文。同号重试不再给码', async () => {
  const actor = await member(db, { membership: 'FRIEND' });
  const requestId = randomUUID();
  await issue(null, group, base, { status: 401 });
  await issue(actor, { ...group, id: randomUUID() }, base, { status: 404 });
  await issue(actor, group, base, { status: 409, expectedViewer: owner.account.id });
  await issue(actor, group, base, { status: 400, accountId: owner.account.id });
  assert.equal(await count(actor), 0);
  const result = await issue(actor, group, base, { requestId });
  assert.ok(commandPattern.test(result.command));
  assert.ok(Object.keys(result).sort().join(' ') === 'command expiresAt groupId id now');
  assert.equal(result.now, base);
  assert.equal(result.expiresAt, base + 5 * minute);
  assert.equal(result.groupId, group.id);
  const saved = await code(result);
  assert.ok(/^[a-f0-9]{64}$/.test(saved.digest) && /^[a-f0-9]{64}$/.test(saved.sessionHash));
  assert.equal(saved.accountId, actor.account.id);
  assert.equal(saved.createdAt.getTime(), base);
  assert.equal(saved.expiresAt.getTime(), result.expiresAt);
  assert.equal(saved.requestId, requestId);
  assert.equal(saved.usedAt, null);
  assert.equal(saved.canceledAt, null);
  const status = await groups(actor, base + 1);
  const retry = await issue(actor, group, base + 1, { requestId, status: 409 });
  const audit = await db.audit.findMany({ where: { actorId: actor.account.id } });
  privateOnly(
    [saved, status, retry, audit],
    result.command,
    result.command.slice(3),
    group.groupOpenId,
    actor.cookie
  );
  assert.deepEqual(status.pending, { id: result.id, groupId: group.id, expiresAt: result.expiresAt });
  assert.equal(await receipts(requestId), 0);
  assert.equal(await count(actor), 1);
});

test('待绑定只在原会话可见和可取消。换设备、换群重发都让原命令失效', async () => {
  const actor = await member(db),
    stranger = await member(db);
  const device = { ...actor, cookie: await login(actor) };
  const first = await issue(actor, group);
  assert.equal((await pending(actor)).id, first.id);
  for (const otherActor of [device, stranger]) {
    assert.ok(!(await pending(otherActor)));
    await cancel(otherActor, first, base, { status: 404 });
  }
  await cancel(actor, first, base, { status: 409, expectedViewer: stranger.account.id });
  const replacement = await issue(device, other, base + 1);
  assert.ok(first.command !== replacement.command);
  assert.equal((await code(first)).canceledAt.getTime(), base + 1);
  assert.ok(!(await pending(actor, base + 1)));
  assert.equal((await pending(device, base + 1)).id, replacement.id);
  await cancel(actor, first, base + 2, { status: 409 });
  await cancel(actor, replacement, base + 2, { status: 404 });
  const requestId = randomUUID();
  assert.deepEqual(await cancel(device, replacement, base + 2, { requestId }), { id: replacement.id });
  await cancel(device, replacement, base + 3, { requestId, status: 409 });
  await cancel(device, replacement, base + 3, { status: 409 });
  assert.equal((await code(replacement)).canceledAt.getTime(), base + 2);
  assert.ok(!(await pending(device, base + 3)));
  assert.deepEqual(await current(actor), []);
});

test('五分钟含起不含止，过期不能取消。多设备同账号滚动十五分钟限发五次，旧号重试不占额', async () => {
  const actor = await member(db);
  const device = { ...actor, cookie: await login(actor) };
  const key = randomUUID();
  const first = await issue(actor, group, base, { requestId: key });
  await issue(actor, group, base + 1, { status: 409, requestId: key });
  assert.equal((await pending(actor, base + 5 * minute - 1)).id, first.id);
  assert.ok(!(await pending(actor, base + 5 * minute)));
  await cancel(actor, first, base + 5 * minute, { status: 409 });
  let last;
  for (let i = 1; i <= 4; i++)
    last = await issue(i % 2 ? device : actor, i % 2 ? other : group, base + (4 + i) * minute);
  assert.equal(await count(actor), 5);
  const edge = base + 15 * minute;
  await issue(device, group, edge - 1, { status: 429 });
  assert.equal((await code(last)).canceledAt, null);
  assert.equal(await count(actor), 5);
  await issue(actor, group, edge + 1);
  assert.equal(await count(actor), 6);
});

test('同号并行只能有一个响应携带命令。多设备不同请求并发后仍只剩一个待用码', async () => {
  const actor = await member(db),
    device = { ...actor, cookie: await login(actor) };
  const requestId = randomUUID(),
    path = 'qq/issue';
  const apply = () =>
    request(path, {
      cookie: actor.cookie,
      registry: activityTime(path, base),
      body: {
        groupId: group.id,
        version: group.version,
        expectedViewer: actor.account.id,
        requestId
      }
    });
  const both = await Promise.all([apply(), apply()]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
  for (const response of both) {
    const result = await dataOf(response, response.status);
    assert.equal(commandPattern.test(result.command ?? ''), response.status === 200);
  }
  assert.equal(await count(actor), 1);
  assert.equal(await receipts(requestId), 0);
  const generated = await Promise.all([issue(device, group, base + 1), issue(actor, other, base + 1)]);
  assert.ok(generated[0].command !== generated[1].command);
  const active = await current(actor);
  assert.equal(active.length, 1);
  assert.ok(generated.some((row) => row.id === active[0].id));
  assert.equal(await count(actor), 3);
});

test('重发提交前中断会恢复旧命令和额度，账号停用撤销待用码，恢复登录不复原', async () => {
  const actor = await member(db);
  const first = await issue(actor, group);
  const before = await preview(owner, actor, base + 1);
  assert.equal(before.qqCodes, 1);
  const path = 'qq/issue',
    requestId = randomUUID();
  const api = activityTime(path, base + 2)[path];
  let staged;
  const registry = {
    [path]: {
      ...api,
      async run(tx, ctx) {
        const next = await api.run(tx, ctx);
        staged = await tx.qqCode.count({ where: { id: next.id, usedAt: null, canceledAt: null } });
        conflict('模拟签发提交中断');
      }
    }
  };
  await dataOf(
    await request(path, {
      cookie: actor.cookie,
      registry,
      body: {
        groupId: other.id,
        version: other.version,
        expectedViewer: actor.account.id,
        requestId
      }
    }),
    409
  );
  assert.equal(staged, 1);
  assert.equal(await count(actor), 1);
  assert.equal((await pending(actor, base + 2)).id, first.id);
  const next = await issue(actor, other, base + 3, { requestId });
  assert.equal(await count(actor), 2);
  await changeStatus(owner, confirmation(before), base + 4, 409);
  const impact = await preview(owner, actor, base + 4);
  assert.equal(impact.qqCodes, 1);
  await apply(owner, impact, base + 4);
  assert.equal((await code(next)).canceledAt.getTime(), base + 4);
  await groups(actor, base + 5, 401);
  const fresh = await restore(owner, actor, base + 5);
  assert.ok(!(await pending(fresh, base + 5)));
  assert.deepEqual(await current(actor), []);
});
