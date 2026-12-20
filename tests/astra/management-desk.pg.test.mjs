import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { member } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import {
  base,
  hour,
  day,
  getAt,
  writeAt,
  fullGame,
  mark,
  lateWithdraw,
  records
} from '../fixtures/astra-scores.mjs';
import { mockBridge, clearBridge, synthetic, toggle, groupAction } from '../fixtures/astra-qq.mjs';
import { announcing, publish, claim, begin, ack } from '../fixtures/astra-qq-delivery.mjs';

let isolated, db, admin, owner, ordinary, judge;
before(async () => {
  mockBridge();
  isolated = await createAstraDatabase();
  db = isolated.db;
  admin = await member(db, { role: 'ADMIN', membership: 'FRIEND' });
  owner = await member(db, { role: 'SUPER_ADMIN' });
  ordinary = await member(db);
  judge = await member(db, { role: 'ADMIN' });
});
after(async () => {
  clearBridge();
  await isolated?.close();
});
const now = base + 2 * day;
const tasks = 'management/tasks',
  news = 'management/announcements',
  letters = 'management/contacts',
  reviews = 'scores/reviews';
const identity = (actor) => actor.account.id;
const get = (actor, path, query = {}, status = 200, at = now) =>
  getAt(
    actor,
    path,
    {
      ...(actor && { expectedViewer: identity(actor) }),
      ...(path === reviews && { scope: 'admin' }),
      ...query
    },
    at,
    status
  );
const ids = (items) => items.map((row) => row.id);
const keys = (value, fields) => assert.deepEqual(Object.keys(value).sort(), fields.split(' ').sort());
const manual = (actor, path, body, at = now) =>
  writeAt(actor, path, { ...body, expectedViewer: identity(actor) }, at);
const tasksOf = (actor, at = now) => get(actor, tasks, {}, 200, at);
const page = (actor, path, status, n) => get(actor, path, { page: n, status });

test('管理概览及分页均以当前登录者为准。访客、普通成员、切号前请求和已降权管理员均无权读原管理数据', async () => {
  const demoted = await member(db, { role: 'ADMIN' });
  assert.deepEqual(await tasksOf(demoted), { appeals: 0, letters: 0 });
  await db.account.update({
    where: { id: identity(demoted) },
    data: { role: 'NONE', version: { increment: 1 } }
  });
  for (const path of [tasks, news, letters, reviews]) {
    const query = path === tasks ? {} : path === news ? { page: 1 } : { page: 1, status: 'pending' };
    await get(null, path, query, 401);
    await get(ordinary, path, query, 403);
    await get(demoted, path, query, 403);
    await get(admin, path, { ...query, expectedViewer: identity(owner) }, 409);
    await get(owner, path, { ...query, expectedViewer: identity(admin) }, 409);
  }
});

test('空列表页码归一。管理分页拒绝零、负数、非整数和未知状态', async () => {
  assert.deepEqual(await tasksOf(admin), { appeals: 0, letters: 0 });
  assert.deepEqual(await tasksOf(owner), { appeals: 0, letters: 0, qq: 0 });
  assert.deepEqual(await get(admin, news, { page: 31 }), {
    current: null,
    version: 0,
    items: [],
    total: 0,
    page: 1
  });
  for (const path of [news, letters, reviews]) {
    for (const n of [0, -1, 1.5, '', 'abc']) {
      await get(admin, path, { page: n, ...(path !== news && { status: 'pending' }) }, 400);
    }
    if (path === news) continue;
    for (const status of ['pending', 'processed']) {
      assert.deepEqual(await page(admin, path, status, 31), { items: [], waiting: 0, handled: 0, page: 1 });
    }
    for (const status of ['', 'PENDING', 'all', 'reviewed']) await get(admin, path, { page: 1, status }, 400);
  }
});

test('十条公告每页四条，创建时刻相同按编号倒序。首页兼容旧字段，正在展示的旧公告不随翻页变化', async () => {
  for (let i = 0; i < 10; i++) {
    const result = await manual(
      i % 2 ? admin : owner,
      news + '/publish',
      { text: '第' + (i + 1) + '次发布', version: i },
      base + Math.floor(i / 3)
    );
    assert.equal(result.version, i + 1);
  }
  const rows = await db.announcement.findMany({ orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
  const last = rows.at(-1);
  await manual(owner, news + '/display', { version: 10, id: last.id }, base + 10);
  const current = { id: last.id, text: last.text, createdAt: last.createdAt.getTime() };
  const old = await get(admin, news);
  keys(old, 'current version items');
  assert.deepEqual(old.current, current);
  assert.equal(old.version, 11);
  assert.deepEqual(ids(old.items), ids(rows.slice(0, 4)));
  const items = [];
  for (const n of [1, 2, 3, 999]) {
    const data = await get(n % 2 ? owner : admin, news, { page: n });
    keys(data, 'current version items total page');
    assert.equal(data.page, Math.min(n, 3));
    assert.equal(data.total, 10);
    assert.deepEqual(data.current, current);
    assert.equal(data.version, 11);
    if (n === 1) assert.deepEqual(data.items, old.items);
    const offset = (data.page - 1) * 4;
    assert.deepEqual(ids(data.items), ids(rows.slice(offset, offset + 4)));
    for (const item of data.items) keys(item, 'id text author createdAt');
    if (n <= 3) items.push(...data.items);
  }
  assert.deepEqual(ids(items), ids(rows));
});

async function pages(actor, path, pending, processed) {
  for (const [status, expected] of [
    ['pending', pending],
    ['processed', processed]
  ]) {
    const maximum = Math.max(1, Math.ceil(expected.length / 4));
    for (const n of [...Array.from({ length: maximum }, (_, i) => i + 1), 99]) {
      const data = await page(actor, path, status, n);
      keys(data, 'items waiting handled page');
      assert.equal(data.waiting, pending.length);
      assert.equal(data.handled, processed.length);
      assert.equal(data.page, Math.min(maximum, n));
      const offset = (data.page - 1) * 4;
      assert.deepEqual(ids(data.items), ids(expected.slice(offset, offset + 4)));
      if (path === letters) {
        for (const row of data.items) {
          assert.ok(!('qq' in row) && !('qqCipher' in row));
          assert.equal(!!row.processed, status === 'processed');
        }
      } else {
        for (const item of data.items) {
          const original = expected.find((r) => r.id === item.id);
          assert.equal(item.appeal.status, original.status);
          assert.equal(
            item.canDecide,
            status === 'pending' &&
              original.originalRecorderId !== identity(actor) &&
              original.applicantId !== identity(actor)
          );
        }
      }
    }
  }
}

test('访客留言按未处理和已处理分页，所有管理员看到同一待办数。处理最后一页的唯一一条后立即回上一页', async () => {
  const incoming = [];
  for (let i = 0; i < 10; i++) {
    if (i === 5) await db.rateSample.updateMany({ data: { createdAt: new Date(Date.now() - hour) } });
    incoming.push(
      await writeAt(
        null,
        'contacts',
        {
          qq: String(800000000000 + i),
          message: '分页留言 ' + randomUUID()
        },
        base + Math.floor(i / 3)
      )
    );
  }
  assert.equal((await tasksOf(admin)).letters, 10);
  for (let i = 0; i < 5; i++)
    await manual(
      i % 2 ? admin : owner,
      letters + '/process',
      { id: incoming[i * 2].id, version: 1 },
      base + 20 + i
    );
  const rows = await db.contact.findMany({
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { id: true, processedAt: true }
  });
  const pending = rows.filter((row) => !row.processedAt),
    processed = rows.filter((row) => row.processedAt);
  assert.deepEqual([pending.length, processed.length], [5, 5]);
  for (const viewer of [admin, owner]) {
    assert.equal((await tasksOf(viewer)).letters, 5);
    await pages(viewer, letters, pending, processed);
  }
  const old = await get(admin, letters, { limit: 3 });
  keys(old, 'items next');
  assert.deepEqual(ids(old.items), ids(rows.slice(0, 3)));
  assert.equal(old.next, rows[2].id);
  const next = await get(admin, letters, { limit: 3, cursor: old.next });
  assert.deepEqual(ids(next.items), ids(rows.slice(3, 6)));
  await manual(owner, letters + '/process', { id: pending[4].id, version: 1 }, base + 30);
  const updated = await page(admin, letters, 'pending', 2);
  assert.deepEqual([updated.page, updated.waiting, updated.handled], [1, 4, 6]);
  assert.deepEqual(ids(updated.items), ids(pending.slice(0, 4)));
  assert.equal((await tasksOf(admin)).letters, 4);
});

async function applications(recorder, people, start) {
  const { event, registrations, end } = await fullGame(recorder, people, start);
  for (const registration of registrations) await mark(recorder, event, registration, 'PRESENT', start);
  const submitted = [];
  for (const [i, person] of people.entries()) {
    submitted.push(
      await manual(
        person,
        'scores/appeal',
        {
          kind: 'ATTENDANCE',
          id: registrations[i].id,
          version: 1,
          requested: 'ABSENT',
          reason: '请依据活动实际情况更正登记'
        },
        end + 1
      )
    );
  }
  return submitted;
}
async function decide(actor, item, approved, at) {
  const state = await get(actor, 'scores/review', { id: item.id }, 200, at);
  assert.equal(state.canDecide, true);
  return manual(
    actor,
    'scores/decide',
    {
      id: item.id,
      version: state.version,
      reason: '已核实登记情况',
      approved,
      expectedPoints: state.points,
      expectedNext: approved ? state.next : state.points
    },
    at
  );
}

test('待处理申诉页保留本人或原登记人的只读项，概览只数本人能审的。无登记人的处罚申诉仍可处理', async () => {
  const one = await member(db),
    two = await member(db),
    staff = await member(db, { role: 'ADMIN' });
  const first = await applications(judge, [owner, admin, ordinary, one, two], base);
  const second = await applications(owner, [judge, admin, ordinary, one, two], base + 2 * hour);
  const at = base + 6 * hour;
  await lateWithdraw(judge, ordinary, at);
  const penalty = (await records(ordinary, at)).items.find((r) => r.kind === 'WITHDRAW');
  const independent = await manual(
    ordinary,
    'scores/appeal',
    {
      kind: 'PENALTY',
      id: penalty.id,
      version: penalty.version,
      reason: '请复核临时退出理由'
    },
    at
  );
  assert.equal((await tasksOf(staff)).appeals, 11);
  const handled = [first[2], first[3], first[4], second[3], second[4]];
  for (const [i, item] of handled.entries()) await decide(staff, item, i % 2 === 0, at + 1 + i);
  const rows = await db.appeal.findMany({
    orderBy: { seq: 'desc' },
    select: { id: true, status: true, originalRecorderId: true, applicantId: true }
  });
  const pending = rows.filter((row) => row.status === 'PENDING'),
    processed = rows.filter((row) => row.status !== 'PENDING');
  assert.deepEqual([pending.length, processed.length], [6, 5]);
  assert.equal(pending.find((r) => r.id === independent.id).originalRecorderId, null);
  assert.deepEqual([...new Set(processed.map((item) => item.status))].sort(), ['APPROVED', 'REJECTED']);
  for (const [actor, count] of [
    [admin, 4],
    [owner, 2],
    [judge, 3],
    [staff, 6]
  ]) {
    assert.equal((await tasksOf(actor)).appeals, count);
    await pages(actor, reviews, pending, processed);
    const legacy = await get(actor, reviews);
    keys(legacy, 'items');
    assert.deepEqual(ids(legacy.items), ids(rows));
    assert.equal(legacy.items.filter((r) => r.canDecide).length, count);
    assert.ok(legacy.items.find((r) => r.id === independent.id).canDecide);
  }
  const personal = await get(admin, reviews, { scope: 'mine' });
  keys(personal, 'items');
  assert.deepEqual(ids(personal.items), [second[1].id, first[1].id]);
  assert.ok(personal.items.every((r) => !r.canDecide));
  await decide(admin, independent, false, at + 20);
  assert.equal((await tasksOf(admin)).appeals, 3);
  assert.equal((await tasksOf(owner)).appeals, 1);
  const updated = await page(judge, reviews, 'pending', 2);
  assert.deepEqual([updated.waiting, updated.handled, updated.items.length], [5, 6, 1]);
});

async function unknown(g, at) {
  const item = await claim(g, at);
  await begin(g, item, at + 1);
  await ack(g, item, at + 2, 'UNKNOWN');
  return item;
}

test('仅超管看到本应用所有待核实投递的数量。不同机器人隔离，已停用的群仍能核实，关闭全局服务返回零', async () => {
  const at = now + hour;
  const first = await announcing(owner, at),
    second = await announcing(owner, at);
  await publish(judge, at);
  const pending = await unknown(first, at);
  const other = await claim(second, at);
  await begin(second, other, at + 1);
  assert.equal((await tasksOf(owner, at + 3)).qq, 1);
  await ack(second, other, at + 4, 'UNKNOWN');
  await toggle(owner, first, false, at + 5);
  assert.equal((await tasksOf(owner, at + 6)).qq, 2);
  const restricted = await tasksOf(admin, at + 6);
  keys(restricted, 'appeals letters');
  try {
    mockBridge('mock', { botId: synthetic() });
    assert.equal((await tasksOf(owner, at + 7)).qq, 0);
    const alternate = await announcing(owner, at + 8);
    await publish(judge, at + 8);
    await unknown(alternate, at + 8);
    assert.equal((await tasksOf(owner, at + 11)).qq, 1);
    mockBridge('off');
    assert.equal((await tasksOf(owner, at + 12)).qq, 0);
    assert.deepEqual(await tasksOf(admin, at + 12), restricted);
  } finally {
    mockBridge();
  }
  assert.equal((await tasksOf(owner, at + 13)).qq, 2);
  await groupAction(
    owner,
    'resolve',
    {
      id: pending.id,
      fence: pending.fence,
      outcome: 'CLOSED',
      reason: '核实为未送达',
      confirmed: true
    },
    at + 14
  );
  assert.equal((await tasksOf(owner, at + 15)).qq, 1);
  assert.deepEqual(await tasksOf(admin, at + 15), restricted);
});
