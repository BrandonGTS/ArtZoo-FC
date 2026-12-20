import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { member } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import {
  base,
  minute,
  day,
  mockBridge,
  clearBridge,
  synthetic,
  scopeOf,
  signedRequest,
  privateOnly
} from '../fixtures/astra-qq.mjs';
import {
  announcing,
  publish,
  row,
  listing,
  claim,
  handle,
  begin,
  ack,
  deliver,
  deliverRequest
} from '../fixtures/astra-qq-delivery.mjs';

let isolated, db, owner, host;
before(async () => {
  mockBridge();
  isolated = await createAstraDatabase();
  db = isolated.db;
  owner = await member(db, { role: 'SUPER_ADMIN' });
  host = await member(db);
});
after(async () => {
  clearBridge();
  await isolated?.close();
});

test('前两条开始后同时抢最后一个发送名额只成功一次。失败和未知也占额度，单群第三条不影响另一群', async () => {
  const { dispatchQq } = await import('../../apps/web/server/astra/qq/bridge.ts');
  const g = await announcing(owner),
    other = await announcing(owner);
  const tickets = [];
  for (let i = 0; i < 4; i++) {
    await publish(host, base + i);
    tickets.push(await claim(g, base + i));
  }
  const [first, second] = tickets;
  await begin(g, first, base + 4);
  await begin(g, second, base + 5);
  await ack(g, first, base + 5, 'FAILED');
  await ack(g, second, base + 5, 'UNKNOWN');
  const path = 'deliveries/begin',
    at = base + 6;
  const send = (item) =>
    dispatchQq(signedRequest(path, { ...scopeOf(g), ...handle(item) }, at), path, () => new Date(at));
  const both = await Promise.all([send(tickets[2]), send(tickets[3])]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 429]);
  const index = both.findIndex((r) => r.status === 200);
  const permitted = tickets[2 + index],
    blocked = tickets[3 - index];
  await ack(g, permitted, base + 7, 'SENT', synthetic());
  assert.equal((await row(db, blocked)).startedAt, null);
  assert.equal(await db.qqDelivery.count({ where: { groupId: g.id, startedAt: { not: null } } }), 3);
  const peer = await claim(other, base + 7);
  await begin(other, peer, base + 8);
  await ack(other, peer, base + 9, 'SENT', synthetic());
  const prior = base + minute + 3;
  const retry = await claim(g, prior);
  assert.equal(retry.id, blocked.id);
  assert.equal(retry.fence, blocked.fence + 1);
  await begin(g, retry, prior, 429);
  await begin(g, retry, prior + 1);
  await ack(g, retry, prior + 2, 'SENT', synthetic());
  assert.equal((await row(db, retry)).startedAt.getTime(), prior + 1);
});

// 用历史夹具补到 99 次，边界 100、101 次仍从真实签名的 begin 入口竞争额度。
async function history(g, event, oldest) {
  const template = await db.activity.findUniqueOrThrow({ where: { id: event.id } });
  const reference = await listing(db, g, event);
  const entries = Array.from({ length: 99 }, (_, index) => {
    const startedAt = new Date(oldest + index * 5 * minute);
    const activity = { ...template, id: randomUUID(), createdAt: startedAt, updatedAt: startedAt };
    const scope = {
      groupId: g.id,
      activityId: activity.id,
      generation: reference.generation,
      scheduleVersion: activity.scheduleVersion
    };
    const notice = {
      ...scope,
      kind: 'PUBLISHED',
      state: 'SENT',
      dueAt: startedAt,
      expiresAt: new Date(startedAt.getTime() + 10 * minute),
      fence: 1,
      clientId: randomUUID(),
      startedAt,
      finishedAt: startedAt,
      ack: 'SENT',
      messageHash: randomBytes(32).toString('hex')
    };
    return { activity, notice, ref: { ...scope, code: String(index + 1).padStart(8, '0') } };
  });
  await db.activity.createMany({ data: entries.map((r) => r.activity) });
  await db.qqListing.createMany({ data: entries.map((r) => r.ref) });
  await db.qqDelivery.createMany({ data: entries.map((r) => r.notice) });
}

test('主动发送按群滚动二十四小时计数，跨日没有重置。第一百条可发，第 101 条必须等最早一次开始满一天', async () => {
  const g = await announcing(owner);
  const at = base + day + 2 * minute;
  const first = await publish(host, at);
  const oldest = at - day + 3000;
  await history(g, first, oldest);
  await deliver(db, g, first, at);
  await publish(host, at + 1);
  const next = await claim(g, at + 2);
  const expires = oldest + day;
  const count = (time) =>
    db.qqDelivery.count({ where: { groupId: g.id, startedAt: { gt: new Date(time - day) } } });
  assert.equal(await count(expires - 1), 100);
  await begin(g, next, expires - 1, 429);
  assert.equal((await row(db, next)).startedAt, null);
  assert.equal(await count(expires), 99);
  await begin(g, next, expires);
  await ack(g, next, expires + 1, 'SENT', synthetic());
  assert.equal(await count(expires), 100);
});

test('同群同消息不能确认两条投递，不同群的相同消息编号各自独立。错误回执不污染合法确认', async () => {
  const g = await announcing(owner),
    other = await announcing(owner);
  const event = await publish(host);
  const message = synthetic();
  const first = await deliver(db, g, event, base, 'PUBLISHED', message);
  const peer = await deliver(db, other, event, base, 'PUBLISHED', message);
  const saved = await row(db, first.item),
    second = await row(db, peer.item);
  assert.ok(saved.messageHash !== second.messageHash);
  privateOnly([saved, second], message, g.groupOpenId, other.groupOpenId);
  await publish(host, base + 1);
  const item = await claim(g, base + 1);
  await begin(g, item, base + 2);
  await ack(g, item, base + 3, 'SENT', message, 409);
  assert.equal((await row(db, item)).state, 'DISPATCHING');
  await ack(g, item, base + 4, 'SENT', synthetic());
  assert.equal((await row(db, item)).state, 'SENT');
});

test('领取、开始和回执只收约定字段，客户端不能指定代次或替代持有人。错误输入不占用可发送状态', async () => {
  const g = await announcing(owner);
  await publish(host);
  const clientId = randomUUID();
  for (const params of [
    {},
    { clientId: 'x' },
    { clientId, generation: 5 },
    { clientId, accountId: host.account.id }
  ]) {
    await deliverRequest(g, 'claim', params, base, 400);
  }
  const item = await claim(g, base, clientId);
  assert.equal(item.fence, 1);
  const ticket = handle(item);
  for (const patch of [
    { fence: 0 },
    { fence: 1.5 },
    { fence: '1' },
    { id: 'no' },
    { outcome: 'SENT' },
    { now: base }
  ]) {
    await deliverRequest(g, 'begin', { ...ticket, ...patch }, base + 1, 400);
  }
  assert.equal((await row(db, item)).state, 'CLAIMED');
  await begin(g, item, base + 2);
  for (const patch of [
    { outcome: 'CLOSED' },
    { outcome: 'FAILED', reason: '人为备注' },
    { outcome: 'SENT', messageId: '' }
  ]) {
    await deliverRequest(g, 'ack', { ...ticket, ...patch }, base + 3, 400);
  }
  assert.equal((await row(db, item)).state, 'DISPATCHING');
  await ack(g, item, base + 4, 'SENT', synthetic());
});
