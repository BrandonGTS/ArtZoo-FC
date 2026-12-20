import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { conflict } from '../../apps/web/server/astra/contract.ts';
import { endpoints } from '../../apps/web/server/astra/routes.ts';
import { dataOf, member, request } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';

const manage = 'management/announcements';
const publish = manage + '/publish',
  display = manage + '/display';
let isolated, db, admin, owner, ordinary;
before(async () => {
  isolated = await createAstraDatabase();
  db = isolated.db;
  admin = await member(db, { role: 'ADMIN', membership: 'FRIEND' });
  owner = await member(db, { role: 'SUPER_ADMIN' });
  ordinary = await member(db);
});
after(async () => isolated?.close());

const visible = async (user) => dataOf(await request('announcement', { cookie: user?.cookie }));
const board = async (user, status = 200) => dataOf(await request(manage, { cookie: user?.cookie }), status);
const send = (user, path, body, registry) => request(path, { cookie: user?.cookie, body, registry });
const change = async (user, path, body, status = 200) => dataOf(await send(user, path, body), status);
const publicItem = ({ id, text, createdAt }) => ({ id, text, createdAt });

test('公告初始为空，访客和普通成员只读，普通管理与超管均可查看历史', async () => {
  const empty = { current: null, version: 0 };
  for (const user of [null, ordinary, admin, owner]) assert.deepEqual(await visible(user), empty);
  for (const user of [admin, owner]) assert.deepEqual(await board(user), { ...empty, items: [] });
  for (const [user, status] of [
    [null, 401],
    [ordinary, 403]
  ]) {
    await board(user, status);
    await change(user, publish, { text: '无权发布', version: 0 }, status);
    await change(user, display, { id: null, version: 0 }, status);
  }
  assert.deepEqual(await visible(), empty);
  assert.equal(await db.announcement.count(), 0);
});

test('无效文本、隐藏控制符、错误编号与未知历史不能改变当前公告和版本', async () => {
  const prior = await board(admin);
  const { version } = prior;
  for (const text of [null, [], 123, '', '   ', '\r\n', '文\u0000字', '公告\u202e', '🌱'.repeat(2001)])
    await change(admin, publish, { text, version }, 400);
  await change(admin, display, { id: 'invalid', version }, 400);
  await change(owner, display, { id: randomUUID(), version }, 404);
  assert.deepEqual(await board(owner), prior);
});

test('发布自动替换，停止展示和重展仅改指针，访客不接收作者和历史', async () => {
  const prior = await board(admin);
  const v = prior.version;
  const body = { text: '  周末集合。\n欢迎参加！  ', version: v, requestId: randomUUID() };
  const result = await change(admin, publish, body);
  assert.deepEqual(result, { version: v + 1 });
  assert.deepEqual(await change(admin, publish, body), result);
  await change(admin, publish, { ...body, text: '改过内容' }, 409);
  const first = await board(owner);
  const item = first.items[0];
  assert.equal(item.text, body.text.trim());
  assert.equal(item.author, admin.account.name);
  assert.ok(Number.isSafeInteger(item.createdAt));
  assert.deepEqual(first, { current: publicItem(item), version: v + 1, items: [item, ...prior.items] });
  for (const user of [null, ordinary, admin, owner])
    assert.deepEqual(await visible(user), { current: publicItem(item), version: v + 1 });
  await change(owner, display, { id: item.id, version: v + 1 }, 409);
  const long = '🌱'.repeat(2000);
  assert.deepEqual(await change(owner, publish, { text: long, version: v + 1 }), { version: v + 2 });
  const second = await board(admin);
  const newer = second.items[0];
  assert.notEqual(newer.id, item.id);
  assert.equal(newer.text, long);
  assert.equal(newer.author, owner.account.name);
  assert.deepEqual(second.items.slice(1), first.items);
  assert.deepEqual(await visible(), { current: publicItem(newer), version: v + 2 });
  await change(admin, display, { id: item.id, version: v + 1 }, 409);
  assert.deepEqual(await board(owner), second);
  const stop = { id: null, version: v + 2, requestId: randomUUID() };
  assert.deepEqual(await change(owner, display, stop), { version: v + 3 });
  assert.deepEqual(await visible(), { current: null, version: v + 3 });
  await change(admin, display, { id: null, version: v + 3 }, 409);
  assert.deepEqual(await change(admin, display, { id: item.id, version: v + 3 }), { version: v + 4 });
  assert.deepEqual(await change(owner, display, stop), { version: v + 3 });
  assert.deepEqual(await visible(), { current: publicItem(item), version: v + 4 });
  assert.deepEqual(await board(admin), { current: publicItem(item), version: v + 4, items: second.items });
  assert.equal(await db.announcementBoard.count(), 1);
});

test('两名管理同时发布只保留胜出者，过时版本不能再次顶替当前展示', async () => {
  const prior = await board(admin);
  const users = [admin, owner];
  const drafts = users.map((_, i) => ({
    text: '并发公告' + i,
    version: prior.version,
    requestId: randomUUID()
  }));
  const responses = await Promise.all(users.map((user, i) => send(user, publish, drafts[i])));
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409]);
  const i = responses.findIndex((r) => r.status === 200);
  await dataOf(responses[1 - i], 409);
  const result = await dataOf(responses[i]);
  assert.deepEqual(result, { version: prior.version + 1 });
  assert.deepEqual(await change(users[i], publish, drafts[i]), result);
  await change(users[1 - i], publish, drafts[1 - i], 409);
  const current = await board(owner);
  assert.equal(current.items.length, prior.items.length + 1);
  assert.deepEqual(current.items.slice(1), prior.items);
  assert.equal(current.current.text, drafts[i].text);
  assert.equal(current.items[0].author, users[i].account.name);
  const audit = await db.audit.findMany({
    where: { targetId: current.current.id, action: 'announcement.publish' }
  });
  assert.equal(audit.length, 1);
  assert.equal(audit[0].actorId, users[i].account.id);
  assert.deepEqual(audit[0].after, { currentId: current.current.id, version: result.version });
  assert.equal(await db.requestReceipt.count({ where: { requestId: drafts[1 - i].requestId } }), 0);
});

test('同一会话被撤销管理职责后，不能再读取历史、停用或重放发布请求', async () => {
  const user = await member(db, { role: 'ADMIN' });
  const { version } = await board(user);
  const body = { text: '撤权前发布', version, requestId: randomUUID() };
  await change(user, publish, body);
  const current = await board(admin);
  await db.account.update({ where: { id: user.account.id }, data: { role: 'NONE' } });
  await board(user, 403);
  await change(user, publish, body, 403);
  await change(user, display, { id: null, version: current.version }, 403);
  assert.deepEqual(await board(owner), current);
  assert.deepEqual(await visible(user), { current: current.current, version: current.version });
});

test('事务中断时历史、展示、审计与请求回执一并回滚，可安全重试', async () => {
  const before = await board(owner);
  const previous = await db.audit.count();
  const body = { text: '事务验证', version: before.version, requestId: randomUUID() };
  const api = endpoints[publish];
  let recorded = false;
  const registry = {
    [publish]: {
      ...api,
      async run(tx, ctx) {
        const { version } = await api.run(tx, ctx);
        const state = await tx.announcementBoard.findUniqueOrThrow({ where: { key: 'site' } });
        recorded = state.version === version && (await tx.audit.count()) === previous + 1;
        conflict();
      }
    }
  };
  await dataOf(await send(owner, publish, body, registry), 409);
  assert.ok(recorded);
  assert.deepEqual(await board(admin), before);
  assert.equal(await db.audit.count(), previous);
  assert.equal(await db.requestReceipt.count({ where: { requestId: body.requestId } }), 0);
  assert.deepEqual(await change(owner, publish, body), { version: before.version + 1 });
});
