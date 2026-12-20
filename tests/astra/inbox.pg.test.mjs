import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { transaction } from '@artzoo/db/astra';
import { notify, notifyAll } from '../../apps/web/server/astra/messages/deliver.ts';
import { dataOf, login, makeAccount, member, request } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';

const all = { category: '全部', type: '' };
const comments = { category: '互动', type: '评论' };
const types = ['打招呼', '评论', '点赞收藏', '心愿', '我的招募', '我的报名', '抽奖', '系统'];
let isolated, db, sender, admin;
before(async () => {
  isolated = await createAstraDatabase();
  db = isolated.db;
  sender = (await makeAccount(db, { name: '消息来源测试' })).account;
  admin = await member(db, { role: 'SUPER_ADMIN', membership: 'FRIEND' });
});
after(async () => isolated?.close());

const get = async (user, path, query, expected = 200) =>
  dataOf(await request(path, { cookie: user?.cookie, query }), expected);
const inbox = (user, query = {}, expected) =>
  get(user, 'inbox', { ...all, only: 0, page: 1, ...query }, expected);
const detail = (user, id, expected) => get(user, 'inbox/notice', { id }, expected);
const post = async (user, path, body, expected = 200) =>
  dataOf(await request('inbox/' + path, { cookie: user?.cookie, body }), expected);
const mark = (user, id, status, expected) => post(user, 'mark', { id, status }, expected);
const read = (user, view, filter = all, options = {}) =>
  post(user, 'read-all', { ...filter, watermark: view.watermark, ...options });
const undo = (user, id, expected) => post(user, 'undo', { id }, expected);
const ids = (rows) => rows.map((row) => row.id);
const messages = (user) =>
  db.notification.findMany({ where: { recipientId: user.account.id }, orderBy: { seq: 'asc' } });
const send = (event) => transaction((tx) => notify(tx, event));

async function seed(user, kinds, extra = {}) {
  const recipientId = user.account.id;
  const events = kinds.map((type) => ({
    type,
    recipientId,
    source: type === '系统' ? 'system' : 'unavailable',
    eventKey: randomUUID(),
    ...extra
  }));
  await transaction((tx) => notifyAll(tx, events));
  const rows = await db.notification.findMany({
    where: { recipientId, eventKey: { in: events.map((event) => event.eventKey) } },
    orderBy: { seq: 'asc' }
  });
  assert.equal(rows.length, kinds.length);
  return rows;
}

test('访客及停用会话不能读取、变更或撤销消息', async () => {
  const former = await member(db);
  const [{ id }] = await seed(former, ['系统']);
  const view = await inbox(former);
  const batch = await read(former, view);
  await db.account.update({ where: { id: former.account.id }, data: { disabledAt: new Date() } });
  for (const user of [null, former]) {
    await inbox(user, {}, 401);
    await detail(user, id, 401);
    await mark(user, id, 'deleted', 401);
    await post(user, 'read-all', { ...all, watermark: view.watermark }, 401);
    await undo(user, batch.id, 401);
  }
  const [row] = await messages(former);
  assert.equal(row.deletedAt, null);
  assert.equal(row.batchId, batch.id);
});

test('收件人和事件键共同去重，忽略本人及停用者，业务事务失败不生成通知', async () => {
  const user = await member(db),
    other = await member(db);
  const disabled = (await makeAccount(db, { disabledAt: new Date() })).account;
  const event = {
    recipientId: user.account.id,
    actorId: sender.id,
    type: '点赞收藏',
    source: 'unavailable',
    eventKey: randomUUID(),
    subjectId: randomUUID()
  };
  await Promise.all([send(event), send(event), send(event)]);
  await send({ ...event, recipientId: other.account.id });
  await send({ ...event, recipientId: disabled.id });
  await send({ ...event, recipientId: sender.id });
  assert.equal((await messages(user)).length, 1);
  assert.equal((await messages(other)).length, 1);
  assert.equal(await db.notification.count({ where: { eventKey: event.eventKey } }), 2);
  const rollback = { ...event, eventKey: randomUUID() };
  await assert.rejects(
    transaction(async (tx) => {
      await notify(tx, rollback);
      throw new Error('TEST_ROLLBACK');
    }),
    /TEST_ROLLBACK/
  );
  assert.equal((await messages(user)).length, 1);
  const [row] = await messages(user);
  await mark(user, row.id, 'deleted');
  await send(event);
  assert.equal((await inbox(user)).total, 0);
  assert.equal((await inbox(other)).unread, 1);
});

test('超管也不能读取、改写或撤销他人的私信，外部 pin 不带入其他收件箱', async () => {
  const user = await member(db);
  const [{ id }] = await seed(user, ['系统']);
  const view = await inbox(user);
  const batch = await read(user, view);
  await detail(admin, id, 404);
  for (const status of ['read', 'unread', 'deleted']) await mark(admin, id, status, 404);
  await undo(admin, batch.id, 404);
  const theirs = await inbox(admin, { only: 1, pin: id });
  assert.equal(theirs.total, 0);
  assert.deepEqual(theirs.rows, []);
  assert.deepEqual(theirs.bell, []);
  assert.equal((await detail(user, id)).fresh, false);
  assert.deepEqual(await undo(user, batch.id), { changed: 1 });
  assert.equal((await inbox(user)).unread, 1);
});

test('同刻到达的八种通知按序号翻页，细筛选不影响全局计数和最新五条铃铛消息', async () => {
  const user = await member(db, { membership: 'FRIEND' });
  const createdAt = new Date(Date.now() - 86400000);
  const entries = await seed(user, types, { createdAt });
  const latest = ids(entries).reverse();
  const first = await inbox(user);
  assert.equal(first.watermark, String(entries.at(-1).seq));
  assert.equal(first.total, 8);
  assert.equal(first.unread, 8);
  assert.equal(first.scopeUnread, 8);
  assert.equal(first.totalPages, 2);
  assert.equal(first.page, 1);
  assert.equal(typeof first.watermark, 'string');
  assert.deepEqual(ids(first.rows), latest.slice(0, 7));
  assert.deepEqual(first.bell, first.rows.slice(0, 5));
  assert.deepEqual(first.categories, { 全部: 8, 互动: 4, 活动: 2, 抽奖: 1, 系统: 1 });
  const last = await inbox(user, { page: 100 });
  assert.equal(last.page, 2);
  assert.deepEqual(ids(last.rows), latest.slice(7));
  assert.deepEqual(last.bell, first.bell);
  for (const [category, kinds] of [
    ['互动', types.slice(0, 4)],
    ['活动', types.slice(4, 6)],
    ['抽奖', ['抽奖']],
    ['系统', ['系统']]
  ]) {
    const group = await inbox(user, { category });
    assert.deepEqual(
      group.rows.map((row) => row.type),
      kinds.toReversed()
    );
    assert.equal(group.scopeUnread, kinds.length);
    assert.deepEqual(group.bell, first.bell);
    for (const type of kinds) {
      const filtered = await inbox(user, { category, type, only: 1 });
      assert.deepEqual(
        filtered.rows.map((item) => item.type),
        [type]
      );
      assert.equal(filtered.scopeUnread, 1);
      assert.equal(filtered.unread, 8);
      assert.deepEqual(filtered.categories, first.categories);
    }
  }
  const note = await detail(user, latest[0]);
  assert.deepEqual(note, first.bell[0]);
  assert.equal(note.createdAt, createdAt.getTime());
  assert.ok(note.fresh && note.name && note.text && note.time && Number.isInteger(note.day));
  assert.ok(!note.target);
  assert.equal((await inbox(user)).unread, 8);
});

test('单条状态、未读筛选、原位保留、详情和铃铛一致，删除后页码回落', async () => {
  const user = await member(db);
  const newest = (await seed(user, types)).reverse();
  const { id } = newest[2];
  assert.deepEqual(await mark(user, id, 'read'), { id, status: 'read' });
  const only = await inbox(user, { only: 1 });
  assert.equal(only.scopeUnread, 7);
  assert.equal(only.unread, 7);
  assert.equal(only.categories['活动'], 1);
  assert.equal(only.totalPages, 1);
  assert.deepEqual(
    ids(only.rows),
    ids(newest).filter((key) => key !== id)
  );
  const item = await detail(user, id);
  assert.equal(item.fresh, false);
  assert.deepEqual(only.bell[2], item);
  const pinned = await inbox(user, { only: 1, pin: id });
  assert.deepEqual(ids(pinned.rows), ids(newest.slice(0, 7)));
  assert.equal(pinned.unread, 7);
  assert.equal(pinned.scopeUnread, 7);
  assert.equal(pinned.totalPages, 2);
  assert.deepEqual(pinned.rows[2], item);
  const separate = await inbox(user, { ...comments, only: 1, pin: id });
  assert.deepEqual(
    separate.rows.map((message) => message.type),
    ['评论']
  );
  await mark(user, id, 'unread');
  assert.equal((await detail(user, id)).fresh, true);
  assert.equal((await inbox(user)).unread, 8);
  assert.deepEqual(await mark(user, id, 'deleted'), { id, status: 'deleted' });
  await detail(user, id, 404);
  await mark(user, id, 'unread', 404);
  const reduced = await inbox(user, { only: 1, page: 2, pin: id });
  assert.equal(reduced.total, 7);
  assert.equal(reduced.unread, 7);
  assert.equal(reduced.page, 1);
  assert.equal(reduced.totalPages, 1);
  assert.deepEqual(ids(reduced.rows), ids(only.rows));
  assert.deepEqual(reduced.bell, reduced.rows.slice(0, 5));
});

test('批量跨页只读取当时匹配的未读项，撤销不复活删除项也不覆盖手动状态或后来通知', async () => {
  const user = await member(db);
  const rows = await seed(user, Array(12).fill('评论'));
  const unrelated = await seed(user, ['心愿', '抽奖', '我的报名']);
  await mark(user, rows[0].id, 'read');
  const view = await inbox(user, { ...comments, only: 1, page: 2 });
  assert.equal(view.scopeUnread, 11);
  assert.equal(view.rows.length, 4);
  // 迟到的业务事件可带有更早的时间，仍须由序号排除。
  const [late] = await seed(user, ['评论'], { createdAt: new Date(Date.now() - 3600000) });
  const requestId = randomUUID();
  const batch = await read(user, view, comments, { requestId });
  assert.equal(batch.changed, 11);
  assert.ok(batch.id);
  assert.deepEqual(await read(user, view, comments, { requestId }), batch);
  const after = await inbox(user, { ...comments, only: 1 });
  assert.deepEqual(ids(after.rows), [late.id]);
  assert.equal(after.unread, 4);
  assert.equal(after.scopeUnread, 1);
  assert.equal((await read(user, view, comments)).changed, 0);
  assert.equal(await db.notification.count({ where: { batchId: batch.id } }), 11);
  await mark(user, rows[1].id, 'deleted');
  await mark(user, rows[2].id, 'read');
  await mark(user, rows[3].id, 'unread');
  await mark(user, rows[4].id, 'unread');
  await mark(user, rows[4].id, 'read');
  const [newer] = await seed(user, ['评论']);
  await mark(user, newer.id, 'read');
  const body = { id: batch.id, requestId: randomUUID() };
  assert.deepEqual(await post(user, 'undo', body), { changed: 7 });
  assert.deepEqual(await post(user, 'undo', body), { changed: 7 });
  assert.deepEqual(await undo(user, batch.id), { changed: 0 });
  await detail(user, rows[1].id, 404);
  for (const item of [rows[0], rows[2], rows[4], newer])
    assert.equal((await detail(user, item.id)).fresh, false);
  for (const item of [rows[3], ...rows.slice(5), ...unrelated, late])
    assert.equal((await detail(user, item.id)).fresh, true);
  assert.equal((await inbox(user)).unread, 12);
});

test('手动改为未读后加入第二批，第一批撤销不能抢回第二批的消息', async () => {
  const user = await member(db);
  const [a, b] = await seed(user, ['系统', '评论']);
  const first = await read(user, await inbox(user));
  await mark(user, a.id, 'unread');
  const second = await read(user, await inbox(user));
  assert.equal(first.changed, 2);
  assert.equal(second.changed, 1);
  assert.deepEqual(await undo(user, first.id), { changed: 1 });
  assert.equal((await detail(user, a.id)).fresh, false);
  assert.equal((await detail(user, b.id)).fresh, true);
  assert.deepEqual(await undo(user, second.id), { changed: 1 });
  assert.equal((await inbox(user)).unread, 2);
});

test('两个设备并发批量已读与撤销，只有一个批次能改变同一组消息', async () => {
  const user = await member(db);
  await seed(user, Array(10).fill('系统'));
  const view = await inbox(user);
  const device = { cookie: await login(user) };
  const [a, b, late] = await Promise.all([read(user, view), read(device, view), seed(user, ['系统'])]);
  assert.deepEqual(
    [a.changed, b.changed].sort((x, y) => x - y),
    [0, 10]
  );
  const [winner, empty] = a.changed ? [a, b] : [b, a];
  assert.notEqual(winner.id, empty.id);
  assert.deepEqual(await undo(user, empty.id), { changed: 0 });
  assert.deepEqual(ids((await inbox(user, { only: 1 })).rows), ids(late));
  const both = await Promise.all([undo(user, winner.id), undo(device, winner.id)]);
  assert.deepEqual(
    both.map((reply) => reply.changed).sort((x, y) => x - y),
    [0, 10]
  );
  assert.equal((await inbox(user)).unread, 11);
});

test('有效期超过 30 秒的批次不可撤销，读状态保持不变', async () => {
  const user = await member(db);
  const [{ id }] = await seed(user, ['抽奖']);
  const batch = await read(user, await inbox(user));
  await db.readBatch.update({ where: { id: batch.id }, data: { createdAt: new Date(Date.now() - 31000) } });
  await undo(user, batch.id, 409);
  assert.equal((await detail(user, id)).fresh, false);
  assert.equal((await inbox(user)).unread, 0);
  const row = await db.readBatch.findUniqueOrThrow({ where: { id: batch.id } });
  assert.equal(row.undoneAt, null);
});

test('空收件箱和全部删除后仍能分页，空批次不影响之后的消息', async () => {
  const user = await member(db);
  const empty = await inbox(user, { page: 9 });
  assert.deepEqual(empty.rows, []);
  assert.deepEqual(empty.bell, []);
  assert.equal(empty.total, 0);
  assert.equal(empty.unread, 0);
  assert.equal(empty.page, 1);
  assert.equal(empty.totalPages, 0);
  const [{ id }] = await seed(user, ['系统']);
  const batch = await read(user, empty);
  assert.equal(batch.changed, 0);
  assert.equal((await detail(user, id)).fresh, true);
  const body = { id, status: 'deleted', requestId: randomUUID() };
  assert.deepEqual(await post(user, 'mark', body), { id, status: 'deleted' });
  assert.deepEqual(await post(user, 'mark', body), { id, status: 'deleted' });
  const cleared = await inbox(user);
  assert.deepEqual(cleared.rows, []);
  assert.deepEqual(cleared.bell, []);
  assert.equal(cleared.total, 0);
  assert.equal(cleared.page, 1);
  assert.equal(cleared.totalPages, 0);
});

test('坏分类、筛选条件、标识、状态和序号不能改变消息或创建批次', async () => {
  const user = await member(db);
  const [{ id }] = await seed(user, ['评论']);
  const initial = await inbox(user);
  for (const query of [
    { category: '未知' },
    { category: '互动', type: '抽奖' },
    { type: '不存在' },
    { only: 2 },
    { page: 0 },
    { page: 1.5 },
    { pin: 'invalid' }
  ])
    await inbox(user, query, 400);
  await detail(user, 'invalid', 400);
  await detail(user, randomUUID(), 404);
  await mark(user, 'invalid', 'read', 400);
  await mark(user, id, 'archived', 400);
  await undo(user, 'invalid', 400);
  await undo(user, randomUUID(), 404);
  await post(user, 'read-all', { category: '系统', type: '评论', watermark: initial.watermark }, 400);
  for (const watermark of [
    undefined,
    null,
    0,
    1.5,
    '',
    '-1',
    '1a',
    '01',
    '9223372036854775808',
    '9'.repeat(25)
  ])
    await post(user, 'read-all', { ...all, watermark }, 400);
  assert.equal(await db.readBatch.count({ where: { recipientId: user.account.id } }), 0);
  assert.equal((await detail(user, id)).fresh, true);
});

test('无权或未知来源在列表、铃铛与详情均不暴露原内容，删除消息也保留原记录', async () => {
  const user = await member(db);
  const privateSource = 'internal-audit';
  const audit = await db.audit.create({
    data: {
      actorId: admin.account.id,
      targetId: sender.id,
      action: 'MEMBER_CHANGED',
      reason: '仅测试管理员可见的说明',
      before: { image: '/private/' + randomUUID() },
      after: { memo: '仅供内部核对' }
    }
  });
  const event = {
    source: privateSource,
    actorId: admin.account.id,
    subjectId: audit.id,
    replyId: randomUUID()
  };
  const [hidden] = await seed(user, ['评论'], event);
  const [missing] = await seed(user, ['心愿'], { ...event, subjectId: randomUUID() });
  const restricted = [
    admin.account.id,
    admin.account.name,
    admin.account.avatar,
    privateSource,
    audit.reason,
    audit.id,
    audit.before.image,
    audit.after.memo,
    event.replyId,
    hidden.eventKey,
    missing.eventKey,
    missing.subjectId
  ];
  const view = await inbox(user);
  for (const row of [hidden, missing]) {
    const item = await detail(user, row.id);
    assert.ok(item.name && item.text);
    assert.ok(!item.target);
    for (const notice of [
      item,
      view.rows.find((n) => n.id === row.id),
      view.bell.find((n) => n.id === row.id)
    ]) {
      assert.deepEqual(notice, item);
      const output = JSON.stringify(notice);
      assert.ok(restricted.every((value) => !output.includes(value)));
    }
  }
  await mark(user, hidden.id, 'deleted');
  await detail(user, hidden.id, 404);
  const saved = await db.audit.findUniqueOrThrow({ where: { id: audit.id } });
  assert.deepEqual(saved, audit);
  assert.deepEqual(ids((await inbox(user)).rows), [missing.id]);
});
