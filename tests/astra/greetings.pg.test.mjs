import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { transaction } from '@artzoo/db/astra';
import { notify } from '../../apps/web/server/astra/messages/deliver.ts';
import { conflict } from '../../apps/web/server/astra/contract.ts';
import { endpoints } from '../../apps/web/server/astra/routes.ts';
import { dataOf, login, member, request } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';

const show = 'greetings',
  send = 'greetings/send',
  respond = 'greetings/respond';
const stickers = ['挥手', '比心', '拥抱', '欢呼', '摸头', '送花'];
let isolated, db, admin;
before(async () => {
  isolated = await createAstraDatabase();
  db = isolated.db;
  admin = await member(db, { role: 'SUPER_ADMIN' });
});
after(async () => isolated?.close());

const pair = async () => [await member(db), await member(db, { membership: 'FRIEND' })];
const otherDevice = async (user) => ({ cookie: await login(user) });
const greeting = (id) => db.greeting.findUniqueOrThrow({ where: { id } });
const notifications = (subjectId) =>
  db.notification.findMany({ where: { subjectId }, orderBy: { seq: 'asc' } });
const setDisabled = (user, disabled) =>
  db.account.update({ where: { id: user.account.id }, data: { disabledAt: disabled ? new Date() : null } });

// 仅为本次调用指定业务时间，仍经过真实的身份、请求去重和事务边界。
function atTime(path, at) {
  if (!at) return;
  const api = endpoints[path];
  return {
    [path]: {
      ...api,
      run(tx, ctx) {
        ctx.now = new Date(at);
        return api.run(tx, ctx);
      }
    }
  };
}
const post = (user, path, body, at) =>
  request(path, { cookie: user?.cookie, body, registry: atTime(path, at) });
const write = async (user, path, body, status = 200, at) => dataOf(await post(user, path, body, at), status);
const today = async (user, to, status = 200, at) =>
  dataOf(await request(show, { cookie: user?.cookie, query: { to }, registry: atTime(show, at) }), status);
const inbox = async (user) =>
  dataOf(await request('inbox', { cookie: user.cookie, query: { category: '互动', type: '打招呼' } }));
const detail = async (user, id, status = 200) =>
  dataOf(await request('inbox/notice', { cookie: user.cookie, query: { id } }), status);
async function item(user, id) {
  const view = await inbox(user);
  const current = await detail(user, id);
  assert.deepEqual(
    view.rows.find((row) => row.id === id),
    current
  );
  assert.deepEqual(
    view.bell.find((row) => row.id === id),
    current
  );
  return current;
}

test('访客、本人、未知对象和非法表情被拒绝，越权或用通知编号回应不生效', async () => {
  const [a, b] = await pair();
  const to = b.account.id;
  const body = { to, sticker: '挥手' };
  await today(null, to, 401);
  await write(null, send, body, 401);
  await today(a, a.account.id, 400);
  await write(a, send, { ...body, to: a.account.id }, 400);
  for (const [target, status] of [
    ['invalid', 400],
    [randomUUID(), 404]
  ]) {
    await today(a, target, status);
    await write(a, send, { ...body, to: target }, status);
  }
  for (const sticker of ['', '点赞', null, 1]) await write(a, send, { to, sticker }, 400);
  assert.equal((await inbox(b)).unread, 0);
  const { id } = await write(a, send, body);
  const [notice] = await notifications(id);
  const answer = { id, sticker: '送花' };
  await write(null, respond, answer, 401);
  for (const outsider of [a, admin]) {
    await write(outsider, respond, answer, 404);
    await detail(outsider, notice.id, 404);
  }
  for (const key of [randomUUID(), notice.id]) await write(b, respond, { ...answer, id: key }, 404);
  await write(b, respond, { ...answer, id: 'invalid' }, 400);
  await write(b, respond, { id, sticker: '点赞' }, 400);
  assert.equal((await greeting(id)).reply, null);
  assert.equal((await notifications(id)).length, 1);
  assert.equal((await inbox(a)).unread, 0);
});

test('北京时间零点重置每日限制，过零点仍能单独回应昨天的招呼', async () => {
  const [a, b] = await pair();
  const to = b.account.id;
  const before = '2025-12-31T15:59:59.999Z',
    midnight = '2025-12-31T16:00:00.000Z';
  const after = '2025-12-31T16:00:01.000Z';
  assert.deepEqual(await today(a, to, 200, before), { day: '2025-12-31', sent: null });
  const first = await write(a, send, { to, sticker: '挥手' }, 200, before);
  assert.deepEqual(first, { id: first.id, day: '2025-12-31', sent: '挥手' });
  await write(a, send, { to, sticker: '比心' }, 409, before);
  assert.deepEqual(await today(a, to, 200, before), { day: first.day, sent: '挥手' });
  assert.deepEqual(await today(a, to, 200, midnight), { day: '2026-01-01', sent: null });
  const next = await write(a, send, { to, sticker: '拥抱' }, 200, midnight);
  assert.notEqual(first.id, next.id);
  assert.deepEqual(await today(a, to, 200, after), { day: '2026-01-01', sent: '拥抱' });
  await write(b, respond, { id: first.id, sticker: '比心' }, 200, after);
  const record = await greeting(first.id);
  assert.equal(record.day, '2025-12-31');
  assert.equal(record.sentAt.toISOString(), before);
  assert.equal(record.repliedAt.toISOString(), after);
  assert.equal(record.reply, '比心');
  assert.equal((await greeting(next.id)).reply, null);
  const messages = await inbox(b);
  assert.equal(messages.rows.find((n) => n.subjectId === first.id).canRespond, false);
  assert.equal(messages.rows.find((n) => n.subjectId === next.id).canRespond, true);
});

test('同日双向发起独立，同一人也可向不同对象各发一次', async () => {
  const [a, b] = await pair();
  const [one, two] = await Promise.all([
    write(a, send, { to: b.account.id, sticker: '欢呼' }),
    write(b, send, { to: a.account.id, sticker: '摸头' })
  ]);
  assert.notEqual(one.id, two.id);
  assert.equal((await today(a, b.account.id)).sent, '欢呼');
  assert.equal((await today(b, a.account.id)).sent, '摸头');
  const third = await write(a, send, { to: admin.account.id, sticker: '送花' });
  assert.notEqual(third.id, one.id);
  assert.equal((await inbox(a)).rows[0].subjectId, two.id);
  assert.equal((await inbox(b)).rows[0].subjectId, one.id);
  assert.equal((await inbox(admin)).rows[0].subjectId, third.id);
});

test('双设备同时发送和回应各成功一次，重复的新请求冲突，重放原编号不重复通知', async () => {
  const [a, b] = await pair();
  const secondA = await otherDevice(a),
    secondB = await otherDevice(b);
  const to = b.account.id;
  async function race(users, path, data, label) {
    const inputs = label.map((sticker) => ({ ...data, sticker, requestId: randomUUID() }));
    const results = await Promise.all(users.map((user, i) => post(user, path, inputs[i])));
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
    const i = results.findIndex((r) => r.status === 200);
    const saved = await dataOf(results[i]);
    await dataOf(results[1 - i], 409);
    assert.deepEqual(await write(users[1 - i], path, inputs[i]), saved);
    await write(users[0], path, { ...inputs[i], sticker: label[1 - i] }, 409);
    await write(users[1], path, { ...data, sticker: label[i] }, 409);
    return { saved, label: label[i] };
  }
  const first = await race([a, secondA], send, { to }, ['挥手', '比心']);
  const { id } = first.saved;
  assert.equal(first.saved.sent, first.label);
  assert.deepEqual(await today(secondA, to), { day: first.saved.day, sent: first.label });
  assert.equal(await db.greeting.count({ where: { senderId: a.account.id, recipientId: to } }), 1);
  const [received] = await notifications(id);
  const card = await item(secondB, received.id);
  assert.equal(card.subjectId, id);
  assert.equal(card.stickerLabel, first.label);
  assert.ok(card.canRespond && card.fresh && !card.answer && !card.target);
  const reply = await race([b, secondB], respond, { id }, ['送花', '摸头']);
  assert.deepEqual(reply.saved, { id, answer: reply.label });
  const both = await notifications(id);
  assert.deepEqual(
    both.map((n) => [n.recipientId, n.source, n.type]),
    [
      [to, 'greeting', '打招呼'],
      [a.account.id, 'greeting-reply', '打招呼']
    ]
  );
  const original = await item(b, received.id);
  assert.equal(original.stickerLabel, first.label);
  assert.equal(original.answer, '已回应 · ' + reply.label);
  assert.equal(original.canRespond, false);
  assert.equal(original.fresh, false);
  const echoed = await item(secondA, both[1].id);
  assert.equal(echoed.stickerLabel, reply.label);
  assert.ok(echoed.fresh && !echoed.canRespond && !echoed.target);
  await write(a, respond, { id, sticker: '欢呼' }, 404);
  await write(a, respond, { id: both[1].id, sticker: '欢呼' }, 404);
  assert.equal((await notifications(id)).length, 2);
});

test('六个表情都能收发，同一请求并发重试只建立一个招呼与一条回信', async () => {
  const [a, b] = await pair();
  for (const [index, sticker] of stickers.entries()) {
    const at = Date.UTC(2025, 0, index + 1, 4);
    const body = { to: b.account.id, sticker, requestId: randomUUID() };
    const [first, retry] = await Promise.all([write(a, send, body, 200, at), write(a, send, body, 200, at)]);
    assert.deepEqual(retry, first);
    assert.equal(first.sent, sticker);
    const answer = { id: first.id, sticker, requestId: randomUUID() };
    const replied = await write(b, respond, answer, 200, at + 1);
    assert.deepEqual(replied, { id: first.id, answer: sticker });
    assert.deepEqual(await write(b, respond, answer, 200, at + 2), replied);
  }
  assert.equal((await inbox(a)).total, stickers.length);
  assert.deepEqual(
    (await inbox(a)).rows.map((n) => n.stickerLabel),
    stickers.toReversed()
  );
  assert.deepEqual(
    (await inbox(b)).rows.map((n) => n.stickerLabel),
    stickers.toReversed()
  );
});

async function rename(user, name) {
  const a = user.account;
  await write(user, 'profile', {
    version: a.version,
    name,
    location: [a.region, a.world],
    bio: a.bio,
    avatar: a.avatar,
    jobs: a.jobs
  });
}

test('原招呼和回信读取实时昵称及头像，回应解除旧的批量已读归属，双方可分别删除消息', async () => {
  const [a, b] = await pair();
  const { id } = await write(a, send, { to: b.account.id, sticker: '挥手' });
  const [notice] = await notifications(id);
  const original = await item(b, notice.id);
  assert.equal(original.name, a.account.name);
  assert.equal(original.avatar, a.account.avatar);
  await rename(a, '改名后的发起者');
  assert.equal((await item(b, notice.id)).name, '改名后的发起者');
  const { watermark } = await inbox(b);
  const batch = await write(b, 'inbox/read-all', { category: '互动', type: '打招呼', watermark });
  assert.equal(batch.changed, 1);
  await write(b, respond, { id, sticker: '送花' });
  assert.deepEqual(await write(b, 'inbox/undo', { id: batch.id }), { changed: 0 });
  assert.equal((await detail(b, notice.id)).fresh, false);
  const [, reply] = await notifications(id);
  await rename(b, '改名后的接收者');
  const current = await item(a, reply.id);
  assert.equal(current.name, '改名后的接收者');
  assert.equal(current.avatar, b.account.avatar);
  const record = await greeting(id);
  await write(b, 'inbox/mark', { id: notice.id, status: 'deleted' });
  await detail(b, notice.id, 404);
  assert.equal((await inbox(b)).total, 0);
  assert.deepEqual(await item(a, reply.id), current);
  await write(a, 'inbox/mark', { id: reply.id, status: 'deleted' });
  assert.equal((await inbox(a)).total, 0);
  assert.deepEqual(await greeting(id), record);
  assert.equal((await today(a, b.account.id)).sent, record.sent);
  await write(a, send, { to: b.account.id, sticker: '欢呼' }, 409);
  await write(b, respond, { id, sticker: '欢呼' }, 409);
});

test('对方停用后历史仅给出通用提示，禁止新互动，恢复后仍可看原记录', async () => {
  const [a, b] = await pair();
  const to = b.account.id;
  const { id } = await write(a, send, { to, sticker: '拥抱' });
  const [notice] = await notifications(id);
  async function disabledView(viewer, other, key) {
    const hidden = await item(viewer, key);
    assert.match(hidden.text, /停用/);
    assert.ok(
      !hidden.target && !hidden.canRespond && !hidden.stickerLabel && !hidden.answer && !hidden.avatar
    );
    const serialized = JSON.stringify(hidden);
    for (const value of [other.account.id, other.account.name, other.account.avatar, id, '拥抱', '欢呼'])
      assert.ok(!serialized.includes(value));
    await today(viewer, other.account.id, 404);
    await write(viewer, send, { to: other.account.id, sticker: '挥手' }, 404);
  }
  await setDisabled(a, true);
  await disabledView(b, a, notice.id);
  await write(b, respond, { id, sticker: '欢呼' }, 404);
  await write(a, send, { to, sticker: '送花' }, 401);
  assert.equal((await greeting(id)).reply, null);
  await setDisabled(a, false);
  assert.equal((await item(b, notice.id)).stickerLabel, '拥抱');
  await write(b, respond, { id, sticker: '欢呼' });
  const [, echo] = await notifications(id);
  await setDisabled(b, true);
  await disabledView(a, b, echo.id);
  await setDisabled(b, false);
  const current = await item(a, echo.id);
  assert.equal(current.stickerLabel, '欢呼');
  assert.equal(current.name, b.account.name);
  assert.equal(current.avatar, b.account.avatar);
  assert.equal((await notifications(id)).length, 2);
});

test('发送和回应的事务失败时，消息、已读状态、招呼及请求回执一起回滚', async () => {
  const [a, b] = await pair();
  async function interrupted(user, path, body, expectedCount) {
    const api = endpoints[path];
    let observed = false;
    const registry = {
      [path]: {
        ...api,
        async run(tx, ctx) {
          const result = await api.run(tx, ctx);
          const where = { subjectId: result.id };
          observed = (await tx.notification.count({ where })) === expectedCount;
          conflict();
        }
      }
    };
    await dataOf(await request(path, { body, cookie: user.cookie, registry }), 409);
    assert.ok(observed);
    assert.equal(await db.requestReceipt.count({ where: { requestId: body.requestId } }), 0);
  }
  const body = { to: b.account.id, sticker: '摸头', requestId: randomUUID() };
  await interrupted(a, send, body, 1);
  assert.equal((await inbox(b)).total, 0);
  assert.equal((await today(a, b.account.id)).sent, null);
  const { id } = await write(a, send, body);
  const reply = { id, sticker: '比心', requestId: randomUUID() };
  await interrupted(b, respond, reply, 2);
  assert.equal((await inbox(a)).total, 0);
  assert.equal((await inbox(b)).unread, 1);
  const unchanged = await greeting(id);
  assert.equal(unchanged.reply, null);
  assert.equal(unchanged.repliedAt, null);
  await write(b, respond, reply);
  assert.equal((await notifications(id)).length, 2);
});

test('消息引用与实际双方不符时，即使通知属于当前账号也不能展开原招呼', async () => {
  const [a, b] = await pair();
  const { id } = await write(a, send, { to: b.account.id, sticker: '拥抱' });
  await write(b, respond, { id, sticker: '比心' });
  for (const [source, actor] of [
    ['greeting', a],
    ['greeting-reply', b]
  ]) {
    const eventKey = randomUUID();
    await transaction((tx) =>
      notify(tx, {
        eventKey,
        source,
        recipientId: admin.account.id,
        actorId: actor.account.id,
        subjectId: id,
        type: '打招呼'
      })
    );
    const notice = await db.notification.findFirstOrThrow({ where: { eventKey } });
    const unavailable = await item(admin, notice.id);
    assert.ok(
      !unavailable.target && !unavailable.canRespond && !unavailable.stickerLabel && !unavailable.avatar
    );
    const output = JSON.stringify(unavailable);
    for (const value of [a.account.id, b.account.id, a.account.name, b.account.name, id, '拥抱', '比心'])
      assert.ok(!output.includes(value));
  }
});

test('同名不同服务器的双向招呼、回信和已读互不串用', async () => {
  const author = await member(db);
  const name = '同名旅行者';
  const a = await member(db, { name });
  const b = await member(db, { name, location: ['莫古力', '潮风亭'] });
  const forwards = [],
    backwards = [];
  for (const actor of [a, b]) {
    forwards.push(await write(author, send, { to: actor.account.id, sticker: '比心' }));
    backwards.push(await write(actor, send, { to: author.account.id, sticker: '挥手' }));
  }
  const [one, two] = forwards;
  await write(b, respond, { id: one.id, sticker: '送花' }, 404);
  await write(a, respond, { id: one.id, sticker: '送花' });
  assert.equal((await greeting(two.id)).reply, null);
  assert.equal((await greeting(one.id)).reply, '送花');
  const [, reply] = await notifications(one.id);
  await write(author, 'inbox/mark', { id: reply.id, status: 'read' });
  const current = await inbox(author);
  assert.equal(current.total, 3);
  const responses = current.rows.filter((r) => r.subjectId !== one.id);
  assert.ok(responses.every((r) => r.name === name && r.fresh && r.canRespond));
  assert.deepEqual(responses.map((r) => r.subjectId).sort(), backwards.map((x) => x.id).sort());
  assert.equal((await detail(author, reply.id)).fresh, false);
  await write(author, respond, { id: backwards[1].id, sticker: '欢呼' });
  assert.equal((await greeting(backwards[0].id)).reply, null);
  assert.equal((await greeting(backwards[1].id)).reply, '欢呼');
});
