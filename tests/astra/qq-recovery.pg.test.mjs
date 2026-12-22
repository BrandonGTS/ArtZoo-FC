import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { maintainQq } from '@artzoo/db/astra';
import { member, request } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import { activityTime } from '../fixtures/astra-activities.mjs';
import {
  base,
  minute,
  hour,
  mockBridge,
  clearBridge,
  synthetic,
  scopeOf,
  nonce,
  bridge,
  bind,
  signedRequest,
  manage,
  groupAction,
  privateOnly
} from '../fixtures/astra-qq.mjs';
import {
  lease,
  announcing,
  publish,
  queue,
  row,
  listing,
  claim,
  handle,
  begin,
  ack,
  book,
  respond,
  denied,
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

const sweep = (at) => maintainQq(new Date(at));
const state = async (item) => (await row(db, item)).state;
const fresh = async (at = base) => {
  const g = await announcing(owner, at);
  const event = await publish(host, at);
  return { g, event };
};
async function inFlight(at = base) {
  const { g, event } = await fresh(at);
  const item = await claim(g, at);
  await begin(g, item, at + 1);
  return { g, event, item };
}
const wrongClient = (item) => ({ ...item, clientId: randomUUID() });
const wrongFence = (item) => ({ ...item, fence: item.fence + 1 });
const unknown = async (item, at) => (await manage(owner, at)).unknown.find((x) => x.id === item.id);
const plan = (item, outcome = 'SENT', patch = {}) => ({
  id: item.id,
  fence: item.fence,
  outcome,
  confirmed: true,
  reason: '测试人工核对，未发起重试',
  ...patch
});
const resolve = (actor, item, at, options = {}, patch = {}) =>
  groupAction(actor, 'resolve', plan(item, 'SENT', patch), at, options);

test('并发领取和开始都只有一份成功。持有人、群、围栏校验贯穿领取至回执，重复同一回执不重复投递', async () => {
  const { dispatchQq } = await import('../../apps/web/server/astra/qq/bridge.ts');
  const { g } = await fresh(),
    other = await announcing(owner);
  const pair = await Promise.all([claim(g), claim(g)]);
  const active = pair.filter(Boolean);
  assert.equal(active.length, 1);
  const item = active[0];
  assert.equal(item.fence, 1);
  assert.equal(await state(item), 'CLAIMED');
  await ack(g, item, base + 1, 'SENT', synthetic(), 409);
  for (const altered of [wrongClient(item), wrongFence(item)]) await begin(g, altered, base + 1, 409);
  await begin(other, item, base + 1, 409);
  const path = 'deliveries/begin',
    body = { ...scopeOf(g), ...handle(item) };
  const run = () => dispatchQq(signedRequest(path, body, base + 2), path, () => new Date(base + 2));
  const results = await Promise.all([run(), run()]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  const success = await results.find((r) => r.status === 200).json();
  privateOnly(success, g.groupOpenId, item.clientId);
  assert.equal(success.data.leaseUntil, base + 2 + lease);
  assert.ok(typeof success.data.text === 'string' && success.data.text.length > 0);
  assert.equal(await state(item), 'DISPATCHING');
  await begin(g, item, base + 3, 409);
  const message = synthetic();
  for (const altered of [wrongClient(item), wrongFence(item)])
    await ack(g, altered, base + 3, 'SENT', message, 409);
  await ack(other, item, base + 3, 'SENT', message, 409);
  for (let i = 0; i < 2; i++) {
    const outcome = await ack(g, item, base + 4 + i, 'SENT', message);
    assert.deepEqual(outcome, { id: item.id, outcome: 'SENT' });
  }
  await ack(g, item, base + 6, 'SENT', synthetic(), 409);
  await ack(g, item, base + 6, 'FAILED', undefined, 409);
  const saved = await row(db, item);
  assert.equal(saved.state, 'SENT');
  assert.equal(saved.startedAt.getTime(), base + 2);
  assert.equal(saved.finishedAt.getTime(), base + 4);
  assert.ok(/^[a-f0-9]{64}$/.test(saved.messageHash));
  privateOnly(saved, message, g.groupOpenId);
  assert.equal(await claim(g, base + 7), null);
  for (const sql of [
    'UPDATE "QqDelivery" SET state=\'PENDING\' WHERE id=$1',
    'UPDATE "QqDelivery" SET "dueAt"="dueAt"+interval \'1 second\' WHERE id=$1',
    'DELETE FROM "QqDelivery" WHERE id=$1'
  ])
    await assert.rejects(isolated.pool.query(sql, [item.id]), (e) => e.code === '23514');
});

test('开始前租约满三十秒可重新领取，旧围栏即使同一持有人也不能开始。三次未开始转为作废', async () => {
  const { g } = await fresh();
  const clientId = randomUUID();
  const first = await claim(g, base, clientId);
  assert.equal(await claim(g, base + lease - 1), null);
  await sweep(base + lease - 1);
  assert.equal(await state(first), 'CLAIMED');
  await begin(g, first, base + lease, 409);
  await Promise.all([sweep(base + lease), sweep(base + lease)]);
  assert.equal(await state(first), 'PENDING');
  const second = await claim(g, base + lease, clientId);
  assert.equal(second.id, first.id);
  assert.equal(second.fence, 2);
  await begin(g, first, base + lease + 1, 409);
  await sweep(base + lease * 2);
  const third = await claim(g, base + lease * 2);
  assert.equal(third.id, first.id);
  assert.equal(third.fence, 3);
  await begin(g, second, base + lease * 2 + 1, 409);
  await sweep(base + 3 * lease);
  assert.equal(await state(first), 'VOID');
  assert.equal(await claim(g, base + 3 * lease), null);
  await begin(g, third, base + 3 * lease, 409);
  const terminal = await row(db, third);
  assert.equal(terminal.startedAt, null);
  assert.equal(terminal.fence, 3);
});

test('已开始的发送超时后只转未知，不准再次领取或开始。原持有人可补回执，且不再出现在人工核实清单', async () => {
  const { g, item } = await inFlight();
  const end = base + 1 + lease;
  await sweep(end - 1);
  assert.equal(await state(item), 'DISPATCHING');
  await resolve(owner, item, end - 1, { status: 409 });
  await Promise.all([sweep(end), sweep(end)]);
  assert.equal(await state(item), 'UNKNOWN');
  assert.ok(await unknown(item, end));
  assert.equal(await claim(g, end), null);
  await begin(g, item, end + 1, 409);
  const messageId = synthetic();
  await ack(g, wrongClient(item), end + 1, 'SENT', messageId, 409);
  await ack(g, wrongFence(item), end + 1, 'SENT', messageId, 409);
  await ack(g, item, end + 2, 'SENT', messageId);
  await ack(g, item, end + 3, 'SENT', messageId);
  assert.equal(await state(item), 'SENT');
  assert.ok(!(await unknown(item, end + 4)));
  await resolve(owner, item, end + 5, { status: 409 });
  await sweep(end + minute);
  assert.equal(await claim(g, end + minute), null);
});

test('明确回报 UNKNOWN 或 FAILED 后不能自行改口。回执必须匹配送达状态，不能未带消息编号报成功或为失败附加编号', async () => {
  for (const outcome of ['UNKNOWN', 'FAILED']) {
    const { g, item } = await inFlight();
    await ack(g, item, base + 2, 'SENT', undefined, 400);
    await ack(g, item, base + 2, 'SENT', synthetic() + '?', 400);
    await ack(g, item, base + 2, outcome, synthetic(), 400);
    assert.equal(await state(item), 'DISPATCHING');
    for (let i = 0; i < 2; i++)
      assert.deepEqual(await ack(g, item, base + 3 + i, outcome), { id: item.id, outcome });
    await ack(g, item, base + 5, 'SENT', synthetic(), 409);
    await ack(g, item, base + 6, outcome === 'FAILED' ? 'UNKNOWN' : 'FAILED', undefined, 409);
    await sweep(base + 2 * minute);
    assert.equal(await state(item), outcome);
    assert.equal(Boolean(await unknown(item, base + 2 * minute)), outcome === 'UNKNOWN');
    assert.equal(await claim(g, base + 2 * minute), null);
    await begin(g, item, base + 2 * minute, 409);
  }
});

test('人工核实仅超管可操作且要求确认、原因和当前围栏。确认送达后只准凭编号，不能凭未收到的消息引用报名', async () => {
  const { g, item, event } = await inFlight();
  const actor = await member(db),
    admin = await member(db, { role: 'ADMIN' });
  const link = await bind(actor, g, base + 1);
  await ack(g, item, base + 3, 'UNKNOWN');
  const view = await unknown(item, base + 4);
  assert.ok(view);
  assert.equal(view.groupId, g.id);
  assert.equal(view.fence, item.fence);
  assert.equal(view.startedAt, base + 1);
  assert.ok(typeof view.kind === 'string' && typeof view.summary === 'string');
  assert.equal(Object.keys(view).sort().join(' '), 'fence groupId id kind startedAt summary');
  privateOnly(view, g.groupOpenId, item.clientId, link.memberOpenId);
  const { code } = await listing(db, g, event);
  await denied(book(g, link, code + ' H 白魔'), base + 4);
  for (const who of [null, actor, admin]) await resolve(who, item, base + 5, { status: who ? 403 : 401 });
  for (const patch of [
    { reason: ' ' },
    { reason: '文'.repeat(1001) },
    { confirmed: false },
    { confirmed: undefined },
    { outcome: 'FAILED' }
  ]) {
    await resolve(owner, item, base + 6, { status: 400 }, patch);
  }
  await resolve(owner, wrongFence(item), base + 7, { status: 409 });
  assert.equal(await state(item), 'UNKNOWN');
  const requestId = randomUUID();
  const reason = synthetic();
  for (let i = 0; i < 2; i++) {
    const result = await resolve(owner, item, base + 8 + i, { requestId }, { reason });
    assert.deepEqual(result, { id: item.id, outcome: 'SENT' });
  }
  const confirmed = await row(db, item);
  assert.equal(confirmed.state, 'SENT');
  assert.equal(confirmed.messageHash, null);
  assert.equal(confirmed.resolvedAt.getTime(), base + 8);
  assert.equal(await db.audit.count({ where: { targetId: item.id, actorId: owner.account.id, reason } }), 1);
  assert.ok(!(await unknown(item, base + 9)));
  await resolve(owner, item, base + 10, { status: 409 }, { outcome: 'CLOSED' });
  await ack(g, item, base + 11, 'SENT', synthetic(), 409);
  await denied(book(g, link, 'H 白魔', synthetic()), base + 12);
  const command = book(g, link, code + ' H 白魔');
  await bridge('commands', command, base + 13, { status: 429 });
  assert.equal(await db.registration.count({ where: { activityId: event.id } }), 0);
  const result = await respond(command, base + minute + 13);
  privateOnly(result, reason);
  assert.equal(
    await db.registration.count({ where: { activityId: event.id, accountId: actor.account.id } }),
    1
  );
  assert.equal(await claim(g, base + minute + 14), null);
});

test('两名超管同时核实只有一次结论。关闭未送达项不开放报名，不能被迟到回执或重启巡检复活', async () => {
  const peer = await member(db, { role: 'SUPER_ADMIN' });
  const { g, item, event } = await inFlight();
  const actor = await member(db);
  const link = await bind(actor, g, base + 1);
  const at = base + minute;
  await sweep(at);
  const path = 'management/groups/resolve';
  const close = (who) =>
    request(path, {
      cookie: who.cookie,
      registry: activityTime(path, at + 1),
      body: { ...plan(item, 'CLOSED'), expectedViewer: who.account.id }
    });
  const outcomes = await Promise.all([close(owner), close(peer)]);
  assert.deepEqual(outcomes.map((r) => r.status).sort(), [200, 409]);
  assert.equal(await state(item), 'CLOSED');
  assert.equal(await db.audit.count({ where: { targetId: item.id } }), 1);
  assert.ok(!(await unknown(item, at + 1)));
  await resolve(owner, item, at + 2, { status: 409 });
  await ack(g, item, at + 3, 'SENT', synthetic(), 409);
  await sweep(at + minute);
  assert.equal(await claim(g, at + minute), null);
  const { code } = await listing(db, g, event);
  await denied(book(g, link, code + ' T 骑士'), at + minute + 1);
  assert.equal(await db.registration.count({ where: { activityId: event.id } }), 0);
});

test('过期上限排外。未发发布在十分钟作废，提醒仅可在到期后的一分钟内开始，超时不补发', async () => {
  const { g, event } = await fresh();
  const [published, early, late] = await queue(db, g, event);
  const expiration = base + 10 * minute;
  await sweep(expiration - 1);
  assert.equal(await state(published), 'PENDING');
  await sweep(expiration);
  assert.equal(await state(published), 'VOID');
  assert.equal(await claim(g, expiration), null);
  const firstDue = base + 4 * hour;
  assert.equal(await claim(g, firstDue - 1), null);
  const held = await claim(g, firstDue + minute - 1);
  assert.equal(held.id, early.id);
  await begin(g, held, firstDue + minute, 409);
  await sweep(firstDue + minute);
  assert.equal(await state(early), 'VOID');
  assert.equal(await claim(g, firstDue + minute), null);
  const latest = await claim(g, firstDue + hour + minute - 1);
  assert.equal(latest.id, late.id);
  await begin(g, latest, firstDue + hour + minute - 1);
  await ack(g, latest, firstDue + hour + minute + 1, 'SENT', synthetic());
  assert.equal(await state(late), 'SENT');
});

test('巡检只删除不再可验的随机数。跨过签名时限后，清理已过期记录也不会使原签名再次有效', async () => {
  const g = await announcing(owner);
  const path = 'deliveries/claim',
    stamp = nonce(),
    clientId = randomUUID();
  const payload = { ...scopeOf(g), clientId };
  const seconds = Math.floor(base / 1000);
  const options = { nonce: stamp, time: seconds };
  assert.equal((await bridge(path, payload, base, options)).item, null);
  const count = () => db.qqNonce.count({ where: { nonce: stamp } });
  await sweep(base + minute + 999);
  assert.equal(await count(), 1);
  await bridge(path, payload, base + minute + 999, { ...options, status: 409 });
  await sweep(base + minute + 1000);
  assert.equal(await count(), 0);
  await bridge(path, payload, base + minute + 1000, { ...options, status: 401 });
  assert.equal((await deliverRequest(g, 'claim', { clientId }, base + minute + 1000)).item, null);
});
