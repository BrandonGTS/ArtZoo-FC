import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, beforeEach, test } from 'node:test';
import { maintenance, runMaintenance } from '../../apps/worker/src/maintenance.ts';
import { conflict } from '../../apps/web/server/astra/contract.ts';
import { endpoints } from '../../apps/web/server/astra/routes.ts';
import { dataOf, makeAccount, member, request } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';

const incoming = 'contacts';
const manage = 'management/contacts',
  detailPath = manage + '/detail',
  processPath = manage + '/process';
const day = 86400000;
let isolated, db, admin, owner, ordinary, disabled;
let sequence = 0;
before(async () => {
  isolated = await createAstraDatabase();
  db = isolated.db;
  admin = await member(db, { role: 'ADMIN', membership: 'FRIEND' });
  owner = await member(db, { role: 'SUPER_ADMIN' });
  ordinary = await member(db);
  disabled = await makeAccount(db, { role: 'ADMIN', disabledAt: new Date() });
});
after(async () => isolated?.close());

// 在本文件独立库内回拨限流样本，不需要等待真实的一小时。
function ageRates(seconds) {
  const createdAt = new Date(Date.now() - seconds * 1000);
  return db.rateSample.updateMany({ where: { createdAt: { gt: createdAt } }, data: { createdAt } });
}
beforeEach(() => ageRates(3601));
const draft = (fields = {}) => ({
  qq: String(800000000000 + ++sequence),
  message: '合成访客留言' + randomUUID(),
  requestId: randomUUID(),
  ...fields
});
const submit = async (body, expected = 200, user) =>
  dataOf(await request(incoming, { cookie: user?.cookie, body }), expected);
const list = async (user, query = {}, expected = 200) =>
  dataOf(await request(manage, { cookie: user?.cookie, query }), expected);
const detail = async (user, id, expected = 200) =>
  dataOf(await request(detailPath, { cookie: user?.cookie, query: { id } }), expected);
const processContact = (user, body) => request(processPath, { cookie: user?.cookie, body });
const finish = async (user, body, expected = 200) => dataOf(await processContact(user, body), expected);
const contact = (id) => db.contact.findUniqueOrThrow({ where: { id } });
const notices = (subjectId) => db.notification.findMany({ where: { source: 'contact', subjectId } });
const notice = async (user, id) =>
  dataOf(await request('inbox/notice', { cookie: user.cookie, query: { id } }));

function privateFieldsAbsent(value, ...fields) {
  const serialized = JSON.stringify(value, (_, entry) => (typeof entry === 'bigint' ? String(entry) : entry));
  for (const field of fields) assert.ok(!serialized.includes(field), '不应返回或复制来信中的敏感字段');
}
async function checkStorage(id, body) {
  const row = await contact(id);
  assert.ok(row.message === body.message);
  assert.ok(row.qqCipher);
  privateFieldsAbsent(row, body.qq);
  const receipts = await db.requestReceipt.findMany({ where: { requestId: body.requestId } });
  assert.equal(receipts.length, 1);
  privateFieldsAbsent(receipts, body.qq, body.message);
  assert.deepEqual(receipts[0].result, { id });
  privateFieldsAbsent(await notices(id), body.qq, body.message, row.qqCipher);
  privateFieldsAbsent(
    await db.audit.findMany({ where: { targetId: id } }),
    body.qq,
    body.message,
    row.qqCipher
  );
}

test('仅游客能留言，访客和普通成员不能读取或处理来信', async () => {
  const body = draft();
  for (const actor of [ordinary, admin, owner]) await submit(body, 403, actor);
  const { id } = await submit(body);
  for (const [user, status] of [
    [null, 401],
    [ordinary, 403]
  ]) {
    await list(user, {}, status);
    await detail(user, id, status);
    await finish(user, { id, version: 1 }, status);
  }
  for (const [key, status] of [
    ['bad-id', 400],
    [randomUUID(), 404]
  ]) {
    await detail(admin, key, status);
    await finish(owner, { id: key, version: 1 }, status);
  }
  assert.equal((await contact(id)).version, 1);
  assert.equal((await contact(id)).processorId, null);
});

test('分别校验号码、纯文本与留言长度，拒绝站内贴纸、控制字符，失败不生成通知', async () => {
  const total = await db.contact.count();
  const count = await db.notification.count({ where: { source: 'contact' } });
  for (const qq of [null, 12345, '', '1234', '012345', '123a56', '9'.repeat(13)])
    await submit(draft({ qq }), 400);
  for (const message of [
    false,
    '',
    '  \n',
    '字'.repeat(501),
    '🌱'.repeat(251),
    '有\u0000控制符',
    '图片[rs1:07]'
  ])
    await submit(draft({ message }), 400);
  assert.equal(await db.contact.count(), total);
  assert.equal(await db.notification.count({ where: { source: 'contact' } }), count);
  for (const body of [
    draft({ qq: '12345', message: '字'.repeat(500) }),
    draft({ message: '一' }),
    draft({ message: '你好 😊' }),
    draft({ message: '🌱'.repeat(250) })
  ]) {
    const { id } = await submit(body);
    const current = await detail(owner, id);
    assert.ok(current.qq === body.qq && current.message === body.message);
  }
});

test('同编号并发提交去重，所有在用管理各收到一条通用通知，只有管理详情返回号码', async () => {
  const body = draft();
  const before = await db.contact.count();
  const [first, second] = await Promise.all([submit(body), submit(body)]);
  assert.deepEqual(first, second);
  assert.deepEqual(Object.keys(first), ['id']);
  const { id } = first;
  await submit({ ...body, message: '同编号换了内容' }, 409);
  assert.equal(await db.contact.count(), before + 1);
  await checkStorage(id, body);
  const sent = await notices(id);
  assert.deepEqual(sent.map((row) => row.recipientId).sort(), [admin.account.id, owner.account.id].sort());
  assert.ok(!sent.some((row) => [ordinary.account.id, disabled.account.id].includes(row.recipientId)));
  for (const user of [admin, owner]) {
    const notification = sent.find((row) => row.recipientId === user.account.id);
    const page = await list(user);
    privateFieldsAbsent(page, body.qq);
    const entry = page.items.find((row) => row.id === id);
    assert.ok(entry && entry.message === body.message);
    assert.equal(entry.version, 1);
    assert.equal(entry.noticeId, notification.id);
    assert.equal(entry.createdAt, (await contact(id)).createdAt.getTime());
    assert.ok(!entry.processed && !Object.hasOwn(entry, 'qq') && !Object.hasOwn(entry, 'qqCipher'));
    const item = await notice(user, notification.id);
    assert.equal(item.target, 'contact');
    assert.equal(item.subjectId, id);
    assert.equal(item.processed, false);
    privateFieldsAbsent(item, body.qq, body.message);
    const box = await dataOf(await request('inbox', { cookie: user.cookie, query: { category: '系统' } }));
    privateFieldsAbsent(box, body.qq, body.message);
    assert.ok(box.bell.some((n) => n.id === notification.id));
    const full = await detail(user, id);
    assert.ok(full.qq === body.qq && full.message === body.message && !Object.hasOwn(full, 'qqCipher'));
    assert.equal(full.noticeId, notification.id);
  }
});

test('同号每小时三次、同来源十分钟五次，处理和重试均不额外占用或返还额度', async () => {
  const first = draft();
  const { id } = await submit(first);
  await finish(owner, { id, version: 1 });
  for (let n = 0; n < 4; n++) assert.deepEqual(await submit(first), { id });
  await submit(draft({ qq: first.qq }));
  await submit(draft({ qq: first.qq }));
  const refused = draft({ qq: first.qq });
  await submit(refused, 429);
  const second = draft();
  await submit(second);
  await submit(draft({ qq: second.qq }));
  const blocked = draft({ qq: second.qq });
  await submit(blocked, 429);
  assert.deepEqual(await submit(first), { id });
  await ageRates(601);
  await submit(refused, 429);
  await submit(blocked);
  await ageRates(3601);
  await submit(refused);
});

test('临界额度并发提交只放行一条，超限提交不留回执和第二份来信', async () => {
  const base = draft();
  await submit(base);
  await submit(draft({ qq: base.qq }));
  const total = await db.contact.count();
  const inputs = [draft({ qq: base.qq }), draft({ qq: base.qq })];
  const results = await Promise.all(inputs.map((body) => request(incoming, { body })));
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 429]);
  const i = results.findIndex((r) => r.status === 429);
  assert.ok(Number(results[i].headers.get('retry-after')) > 0);
  assert.equal(await db.requestReceipt.count({ where: { requestId: inputs[i].requestId } }), 0);
  assert.equal(await db.contact.count(), total + 1);
});

test('两位管理同时处理只记录第一位，全部接收者看到同一状态，版本冲突和重复提交不覆盖', async () => {
  const body = draft();
  const { id } = await submit(body);
  await finish(admin, { id, version: 0 }, 409);
  assert.equal((await contact(id)).version, 1);
  const actors = [admin, owner];
  const inputs = actors.map(() => ({ id, version: 1, requestId: randomUUID() }));
  const responses = await Promise.all(actors.map((actor, i) => processContact(actor, inputs[i])));
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409]);
  const i = responses.findIndex((r) => r.status === 200);
  const success = await dataOf(responses[i]);
  assert.deepEqual(success, { id, version: 2 });
  assert.deepEqual(await finish(actors[i], inputs[i]), success);
  await finish(actors[1 - i], { id, version: 2 }, 409);
  const row = await contact(id);
  assert.ok(row.processedAt);
  assert.equal(row.version, 2);
  assert.equal(row.processorId, actors[i].account.id);
  for (const actor of actors) {
    const current = await detail(actor, id);
    assert.deepEqual(current.processed, { name: actors[i].account.name, at: row.processedAt.getTime() });
    const item = await notice(actor, current.noticeId);
    assert.equal(item.processed, true);
    privateFieldsAbsent(item, body.qq, body.message);
  }
  await checkStorage(id, body);
  privateFieldsAbsent(
    await db.requestReceipt.findMany({ where: { requestId: inputs[i].requestId } }),
    body.qq,
    body.message
  );
});

test('在用管理降为普通成员后旧会话不可查看来信或重放处理回执，历史消息不再带入口', async () => {
  const actor = await member(db, { role: 'ADMIN' });
  const body = draft();
  const { id } = await submit(body);
  const { noticeId } = await detail(actor, id);
  const input = { id, version: 1, requestId: randomUUID() };
  await finish(actor, input);
  assert.equal((await notice(actor, noticeId)).target, 'contact');
  await db.account.update({ where: { id: actor.account.id }, data: { role: 'NONE' } });
  await list(actor, {}, 403);
  await detail(actor, id, 403);
  await finish(actor, input, 403);
  const hidden = await notice(actor, noticeId);
  assert.ok(!hidden.target && !hidden.subjectId && !Object.hasOwn(hidden, 'processed'));
  privateFieldsAbsent(hidden, id, body.qq, body.message);
  const view = await dataOf(await request('inbox', { cookie: actor.cookie }));
  privateFieldsAbsent(view, id, body.qq, body.message);
  assert.ok((await detail(owner, id)).qq === body.qq);
  const later = await submit(draft());
  assert.ok(!(await notices(later.id)).some((n) => n.recipientId === actor.account.id));
});

test('提交事务中断时来信、通知、业务额度与回执一并回滚，原请求可安全重试', async () => {
  const before = await db.contact.count();
  const noticesBefore = await db.notification.count({ where: { source: 'contact' } });
  const body = draft(),
    api = endpoints[incoming];
  let observed = false;
  const registry = {
    [incoming]: {
      ...api,
      async run(tx, ctx) {
        const result = await api.run(tx, ctx);
        observed = (await tx.notification.count({ where: { source: 'contact', subjectId: result.id } })) >= 2;
        conflict();
      }
    }
  };
  await dataOf(await request(incoming, { body, registry }), 409);
  assert.ok(observed);
  assert.equal(await db.contact.count(), before);
  assert.equal(await db.notification.count({ where: { source: 'contact' } }), noticesBefore);
  assert.equal(await db.requestReceipt.count({ where: { requestId: body.requestId } }), 0);
  await submit(body);
  await submit(draft({ qq: body.qq }));
  await submit(draft({ qq: body.qq }));
});

test('处理满 90 天才移除，未处理来信即使更早也保留，两次清理可安全并发', async () => {
  const pending = await submit(draft());
  const done = await submit(draft());
  await finish(admin, { id: done.id, version: 1 });
  const row = await contact(done.id);
  const { noticeId } = await detail(admin, done.id);
  const due = row.processedAt.getTime() + 90 * day;
  const sweep = (at) =>
    runMaintenance(db, new AbortController().signal, new Date(at), { contacts: maintenance.contacts });
  assert.deepEqual(await sweep(due - 1), []);
  assert.equal((await detail(owner, done.id)).version, 2);
  assert.deepEqual(await Promise.all([sweep(due), sweep(due)]), [[], []]);
  assert.equal(await db.contact.count({ where: { id: done.id } }), 0);
  await detail(owner, done.id, 404);
  const expired = await notice(admin, noticeId);
  assert.ok(!expired.target && !expired.subjectId);
  assert.equal((await detail(admin, pending.id)).version, 1);
});

test('分页只返回必要字段，删除本人的通知不删除来信或另一个管理的入口', async () => {
  const body = draft();
  const { id } = await submit(body);
  await submit(draft());
  const expected = await db.contact.findMany({
    select: { id: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }]
  });
  const seen = [];
  let cursor;
  do {
    const result = await list(admin, { limit: 2, ...(cursor && { cursor }) });
    assert.equal(result.items.length, Math.min(2, expected.length - seen.length));
    for (const row of result.items) {
      assert.ok(
        Object.keys(row).every((key) =>
          ['id', 'message', 'createdAt', 'version', 'processed', 'noticeId'].includes(key)
        )
      );
      seen.push(row.id);
    }
    cursor = result.next;
    assert.equal(cursor, seen.length < expected.length ? seen.at(-1) : null);
  } while (cursor);
  assert.deepEqual(
    seen,
    expected.map((row) => row.id)
  );
  for (const query of [{ limit: 0 }, { limit: 101 }, { cursor: 'not-a-cursor' }])
    await list(owner, query, 400);
  const mine = await detail(admin, id),
    theirs = await detail(owner, id);
  assert.notEqual(mine.noticeId, theirs.noticeId);
  await dataOf(
    await request('inbox/mark', { cookie: admin.cookie, body: { id: mine.noticeId, status: 'deleted' } })
  );
  const same = await detail(admin, id);
  assert.ok(!same.noticeId && same.qq === body.qq && same.message === body.message);
  assert.equal((await detail(owner, id)).noticeId, theirs.noticeId);
  assert.equal((await contact(id)).version, 1);
});

test('处理写入回滚后仍为未读未处理，原请求可以再次提交且审计只记录一次', async () => {
  const body = draft();
  const { id } = await submit(body);
  const { noticeId } = await detail(admin, id);
  const input = { id, version: 1, requestId: randomUUID() };
  const api = endpoints[processPath];
  let recorded = false;
  const registry = {
    [processPath]: {
      ...api,
      async run(tx, ctx) {
        await api.run(tx, ctx);
        recorded = (await tx.audit.count({ where: { targetId: id, action: 'contact.process' } })) === 1;
        conflict();
      }
    }
  };
  await dataOf(await request(processPath, { body: input, cookie: admin.cookie, registry }), 409);
  assert.ok(recorded);
  const saved = await contact(id);
  assert.equal(saved.processorId, null);
  assert.equal(saved.processedAt, null);
  assert.equal(saved.version, 1);
  assert.equal((await notice(admin, noticeId)).fresh, true);
  assert.equal(await db.audit.count({ where: { targetId: id } }), 0);
  await finish(admin, input);
  await finish(admin, input);
  assert.equal((await notice(admin, noticeId)).fresh, false);
  const history = await db.audit.findMany({ where: { targetId: id } });
  assert.equal(history.length, 1);
  assert.equal(history[0].actorId, admin.account.id);
  privateFieldsAbsent(history, body.qq, body.message);
});
