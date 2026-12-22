import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { after, before, test } from 'node:test';
import { member } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import {
  base,
  minute,
  mockBridge,
  clearBridge,
  enabledGroup,
  createGroup,
  synthetic,
  issue,
  command,
  send,
  nonce,
  prefix,
  signedRequest,
  dispatch,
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

const path = 'commands';
const nextGroup = () => enabledGroup(owner);
const fake = () => '绑定 ' + randomBytes(32).toString('base64url');
const anyCommand = (group, patch) => command(group, fake(), patch);
const events = (group) => db.qqEvent.findMany({ where: { groupId: group.id } });
const seconds = Math.floor(base / 1000);
const checkNonce = (stamp) => db.qqNonce.count({ where: { nonce: stamp } });

test('原始 UTF-8 字节参与签名，中文、换行和空格按原样验证；错误密钥、路径、标头、载荷均不消费有效绑定码', async () => {
  const group = await nextGroup(),
    person = await member(db);
  const issued = await issue(person, group);
  const payload = command(group, issued.command);
  const raw = JSON.stringify(payload, null, 2) + '\n';
  const generated = nonce();
  const invalid = [
    { wrongKey: true },
    { signedRoute: prefix + 'deliveries/claim' },
    { raw, sent: JSON.stringify(payload) },
    { raw, sent: raw + ' ' },
    { nonce: generated, headers: { 'x-astra-nonce': nonce() } },
    { headers: { 'x-astra-time': String(seconds + 1) } },
    { headers: { 'x-astra-signature': randomBytes(32).toString('hex') } },
    { headers: { 'x-astra-signature': '' } },
    { headers: { 'x-astra-nonce': '' } },
    { headers: { 'x-astra-time': '' } },
    { time: '0' + seconds },
    { nonce: generated.slice(1) },
    { nonce: 'A' + generated.slice(1) }
  ];
  for (const patch of invalid) await send(payload, base, { ...patch, status: 401 });
  assert.equal((await events(group)).length, 0);
  const row = await db.qqCode.findUniqueOrThrow({ where: { id: issued.id } });
  assert.equal(row.usedAt, null);
  const valid = await send(payload, base, { raw });
  assert.ok(valid.code === 'BOUND' && typeof valid.reply === 'string');
  assert.equal((await events(group)).length, 1);
});

test('双向六十秒含边界，超一秒拒绝。验签只用服务端时钟，过期与过早请求均不核销新事件', async () => {
  const group = await nextGroup();
  for (const offset of [-61, 61])
    await send(anyCommand(group), base, { time: seconds + offset, status: 401 });
  assert.equal((await events(group)).length, 0);
  for (const offset of [-60, 0, 60]) {
    const result = await send(anyCommand(group), base, { time: seconds + offset });
    assert.ok(result.code === 'BIND_REJECTED');
  }
  const stored = await events(group);
  assert.equal(stored.length, 3);
  assert.ok(stored.every((row) => row.at.getTime() === base));
});

test('同一 nonce 不得重放。两个完全相同的签名并发只有一个成功，换 nonce 的同事件不重复被动回复', async () => {
  const { dispatchQq } = await import('../../apps/web/server/astra/qq/bridge.ts');
  const group = await nextGroup();
  const payload = anyCommand(group);
  const value = nonce();
  const make = () => signedRequest(path, payload, base, { nonce: value });
  const pair = await Promise.all([
    dispatchQq(make(), path, () => new Date(base)),
    dispatchQq(make(), path, () => new Date(base))
  ]);
  assert.deepEqual(pair.map((x) => x.status).sort(), [200, 409]);
  const original = await pair.find((row) => row.status === 200).json();
  privateOnly(
    original,
    payload.groupOpenId,
    payload.eventId,
    payload.memberOpenId,
    payload.text,
    payload.text.slice(3)
  );
  assert.ok(original.data.code === 'BIND_REJECTED' && typeof original.data.reply === 'string');
  assert.equal(await checkNonce(value), 1);
  await send(anyCommand(group), base + 1, { nonce: value, status: 409 });
  const duplicate = await send(payload, base + 1);
  assert.ok(duplicate.code === original.data.code && duplicate.reply === null);
  await send({ ...payload, text: fake() }, base + 2, { status: 409 });
  await send({ ...payload, memberOpenId: synthetic() }, base + 2, { status: 409 });
  await send({ ...payload, replyTo: synthetic() }, base + 2, { status: 409 });
  assert.equal((await events(group)).length, 1);
});

test('桥入口拒绝额外查询参数、错误方法和内容类型。签名正确但正文或平台字段无效也不会写业务事件', async () => {
  const group = await nextGroup();
  const payload = anyCommand(group);
  await send(payload, base, { method: 'GET', status: 405 });
  await send(payload, base, { query: '?debug=1', status: 400 });
  await send(payload, base, { headers: { 'content-type': 'text/plain' }, status: 415 });
  for (const raw of ['{', '[]', 'null', '\ufeff' + JSON.stringify(payload)]) {
    const response = await dispatch(signedRequest(path, payload, base, { raw }), path, base, 400);
    privateOnly(response, payload.groupOpenId, payload.memberOpenId, payload.eventId, payload.text);
  }
  for (const patch of [
    { eventId: undefined },
    { eventId: synthetic() + ' ' },
    { eventId: synthetic().repeat(6) },
    { memberOpenId: synthetic().slice(0, 4) },
    { memberOpenId: synthetic() + '@' },
    { replyTo: synthetic() + '?' },
    { groupOpenId: synthetic().slice(0, 4) },
    { text: 42 }
  ])
    await send({ ...payload, ...patch }, base, { status: 400 });
  assert.equal((await events(group)).length, 0);
});

test('模拟配置隔离应用、机器人和群。未启用、未登记、配置缺失与错误作用域不得进入命令处理', async () => {
  const group = await nextGroup(),
    stopped = await createGroup(owner);
  const payload = anyCommand(group);
  await send({ ...payload, appId: synthetic() }, base, { status: 403 });
  await send({ ...payload, botId: synthetic() }, base, { status: 403 });
  await send(anyCommand(stopped), base, { status: 403 });
  await send({ ...payload, groupOpenId: synthetic() }, base, { status: 404 });
  try {
    mockBridge('off');
    await send(payload, base, { status: 503 });
    mockBridge();
    delete process.env.ASTRA_QQ_BRIDGE_KEY;
    await send(payload, base, { status: 503 });
  } finally {
    mockBridge();
  }
  assert.equal((await events(group)).length, 0);
  assert.equal((await events(stopped)).length, 0);
});

test('被动回复每人每分钟三次，每群十次。事件重试不另占额度，达到上限时不核销，窗口过后可再处理', async () => {
  const group = await nextGroup(),
    other = await nextGroup();
  const memberOpenId = synthetic();
  const first = anyCommand(group, { memberOpenId });
  await send(first, base);
  assert.ok((await send(first, base + 1)).reply === null);
  for (let i = 1; i < 3; i++) await send(anyCommand(group, { memberOpenId }), base + i);
  const actor = await member(db);
  const token = await issue(actor, group, base + 3);
  const waiting = command(group, token.command, { memberOpenId });
  await send(waiting, base + 4, { status: 429 });
  assert.equal((await events(group)).length, 3);
  await send(anyCommand(other, { memberOpenId }), base + 5);
  for (let i = 0; i < 7; i++) await send(anyCommand(group), base + 10 + i);
  await send(anyCommand(group), base + minute - 1, { status: 429 });
  assert.equal((await events(group)).length, 10);
  const code = await db.qqCode.findUniqueOrThrow({ where: { id: token.id } });
  assert.equal(code.usedAt, null);
  assert.equal(await db.qqBinding.count({ where: { groupId: group.id } }), 0);
  const result = await send(waiting, base + minute + 50);
  assert.ok(result.code === 'BOUND');
  assert.equal((await events(group)).length, 11);
});

test('初验通过后事务内再次校时，签名跨过六十秒拒绝，命令跨过五分钟不核销。已预留的随机数不可复用', async () => {
  const { dispatchQq } = await import('../../apps/web/server/astra/qq/bridge.ts');
  const group = await nextGroup(),
    actor = await member(db);
  const issued = await issue(actor, group);
  const payload = command(group, issued.command);
  const stamped = nonce();
  async function advance(start, end, stamp) {
    let now = start;
    const response = await dispatchQq(signedRequest(path, payload, start, { nonce: stamp }), path, () => {
      const instant = new Date(now);
      now = end;
      return instant;
    });
    const result = await response.json();
    privateOnly(
      result,
      payload.groupOpenId,
      payload.eventId,
      payload.memberOpenId,
      payload.text,
      payload.text.slice(3)
    );
    return { status: response.status, code: result.data?.code };
  }
  assert.equal((await advance(base, base + 61000, stamped)).status, 401);
  assert.equal(await checkNonce(stamped), 1);
  await send(payload, base + 61000, { nonce: stamped, status: 409 });
  assert.equal((await events(group)).length, 0);
  const expired = await advance(issued.expiresAt - 1, issued.expiresAt, nonce());
  assert.equal(expired.status, 200);
  assert.ok(expired.code === 'BIND_REJECTED');
  assert.equal((await events(group)).length, 1);
  assert.equal((await db.qqCode.findUniqueOrThrow({ where: { id: issued.id } })).usedAt, null);
  assert.equal(await db.qqBinding.count({ where: { groupId: group.id } }), 0);
});

test('只接受格式完整的群内命令。附加身份、原文带提及、控制符、超长正文、无效 UTF-8 均不产生业务事件', async () => {
  const group = await nextGroup(),
    person = await member(db);
  const issued = await issue(person, group);
  const payload = command(group, issued.command);
  for (const patch of [
    { text: '@机器人 ' + payload.text },
    { text: '＠机器人 ' + payload.text },
    { text: payload.text + '\n' },
    { text: payload.text + '\u200b' },
    { text: payload.text + ' ' },
    { text: payload.text.slice(0, -1) },
    { text: '<at>' + payload.text },
    { text: '群内闲聊' },
    { text: '文'.repeat(513) },
    { replyTo: synthetic() },
    { accountId: person.account.id },
    { now: base },
    { private: true }
  ])
    await send({ ...payload, ...patch }, base, { status: 400 });
  await send(payload, base, { raw: JSON.stringify({ ...payload, text: '文'.repeat(3000) }), status: 413 });
  await send(payload, base, { raw: Uint8Array.of(123, 34, 120, 34, 58, 34, 255, 34, 125), status: 400 });
  await send(payload, base, { headers: { 'content-encoding': 'gzip' }, status: 415 });
  assert.equal((await events(group)).length, 0);
  assert.equal((await db.qqCode.findUniqueOrThrow({ where: { id: issued.id } })).usedAt, null);
  assert.ok((await send(payload, base + 1)).code === 'BOUND');
});
