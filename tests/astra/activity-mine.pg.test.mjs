import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { fromBeijingPicker, toBeijingPicker } from '@artzoo/domain';
import { dataOf, makeAccount, member, request } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import {
  activityConfirmation as confirm,
  activityDetail as detail,
  activityEffect as effect,
  activityRead as read,
  activityWrite as write,
  publishActivity as create,
  registerActivity as register
} from '../fixtures/astra-activities.mjs';

let isolated, db;
before(async () => {
  isolated = await createAstraDatabase();
  db = isolated.db;
});
after(async () => isolated?.close());
const minute = 60000,
  day = 86400000;
const ids = (items) => items.map((item) => item.id);
const mine = (actor, query = {}, at, status = 200) => read(actor, 'mine', query, { at, status });
const roster = (actor, id, page = 1, status = 200) => read(actor, 'roster', { id, page }, { status });
const activity = (creatorId, title, start, patch = {}) => ({
  id: randomUUID(),
  creatorId,
  title,
  kind: 'offline',
  address: '测试地址',
  meeting: '集合提示',
  startsAt: new Date(start),
  endsAt: new Date(start + 90 * minute),
  registrationClosesAt: new Date(start),
  capacity: null,
  agenda: [{ minutesAfterStart: 0, description: '集合' }],
  requirements: '按时参加',
  ...patch
});

// 使用同一开始时间的多条记录和多次退出、重报，确保筛选与翻页按场次去重。
async function scenario(person, another, now) {
  const rows = [],
    records = [],
    cases = [];
  for (const period of ['current', 'history']) {
    for (let i = 0; i < 66; i++) {
      const history = period === 'history';
      const canceled = history && i % 4 === 1;
      const start = now + (history && !canceled ? -2 : 2) * day + Math.floor(i / 4) * minute;
      const mode = ['own', 'joined', 'both', 'withdrawn', 'host-left', 'unrelated'][i % 6];
      const own = ['own', 'both', 'host-left'].includes(mode);
      const entered = ['both', 'joined', 'withdrawn', 'host-left'].includes(mode);
      const withdrawn = ['withdrawn', 'host-left'].includes(mode);
      const creator = own ? person : another;
      const item = activity(creator.account.id, period + '场次' + i, start, {
        createdAt: new Date(now - 30 * day),
        canceledAt: canceled ? new Date(now - minute) : null
      });
      rows.push(item);
      if (entered) {
        const fields = { activityId: item.id, accountId: person.account.id };
        if (mode === 'both') {
          records.push({
            ...fields,
            id: randomUUID(),
            registeredAt: new Date(now - 15 * day),
            endedAt: new Date(now - 14 * day),
            exit: 'WITHDRAWN'
          });
        }
        records.push({
          ...fields,
          id: randomUUID(),
          registeredAt: new Date(now - 10 * day),
          endedAt: withdrawn ? new Date(now - 6 * day) : item.canceledAt,
          exit: withdrawn ? 'WITHDRAWN' : canceled ? 'CANCELED' : null
        });
      }
      cases.push({
        period,
        id: item.id,
        start,
        canceled,
        own,
        entered,
        withdrawn,
        joined: entered && (history || !withdrawn)
      });
    }
  }
  await db.activity.createMany({ data: rows });
  await db.registration.createMany({ data: records });
  return cases;
}

async function walk(actor, period, category, now, cases) {
  const items = cases
    .filter(
      (entry) =>
        entry.period === period &&
        (category === '我发起的'
          ? entry.own
          : category === '我报名的'
            ? entry.joined
            : entry.own || entry.joined)
    )
    .sort((a, b) => (period === 'current' ? 1 : -1) * (a.start - b.start || a.id.localeCompare(b.id)));
  const totalPages = Math.ceil(items.length / 10);
  assert.ok(totalPages >= 3);
  const seen = [];
  for (let page = 1; page <= totalPages; page++) {
    const batch = await mine(actor, { period, category, page }, now);
    assert.equal(batch.now, now);
    assert.equal(batch.totalPages, totalPages);
    assert.equal(batch.total, items.length);
    assert.equal(batch.page, page);
    const expected = items.slice((page - 1) * 10, page * 10);
    assert.deepEqual(ids(batch.items), ids(expected));
    for (const [i, item] of batch.items.entries()) {
      const source = expected[i];
      assert.equal(item.owned, source.own);
      assert.equal(item.creatorId === actor.account.id, source.own);
      assert.equal(item.canceled, source.canceled);
      assert.equal(item.wasRegistered, source.entered);
      assert.equal(item.withdrawn, source.withdrawn);
      const active = source.entered && !source.withdrawn && !source.canceled;
      assert.equal(Boolean(item.registration), active);
      assert.equal(item.registeredCount, active ? 1 : 0);
      for (const key of ['registrationSeats', 'registrations', 'accountId', 'roster'])
        assert.ok(!Object.hasOwn(item, key));
      seen.push(item.id);
    }
  }
  assert.equal(new Set(seen).size, items.length);
  const overflow = await mine(actor, { period, category, page: 999 }, now);
  assert.equal(overflow.page, totalPages);
  assert.deepEqual(ids(overflow.items), ids(items.slice((totalPages - 1) * 10)));
}

test('当前与历史各三种分类，发起和参与并集去重，取消进入历史，退出后只在结束或取消时进入报名历史', async () => {
  const person = await member(db),
    another = await member(db);
  const now = Date.now();
  const cases = await scenario(person, another, now);
  for (const period of ['current', 'history']) {
    for (const category of ['全部', '我报名的', '我发起的']) await walk(person, period, category, now, cases);
  }
  const implicit = await mine(person, {}, now);
  assert.deepEqual(implicit, await mine(person, { period: 'current', category: '全部', page: 1 }, now));
  const outsider = await member(db, { role: 'SUPER_ADMIN' });
  const empty = await mine(outsider, { page: 30 }, now);
  assert.equal(empty.page, 1);
  assert.equal(empty.total, 0);
  assert.deepEqual(empty.items, []);
  await mine(null, {}, now, 401);
  for (const query of [
    { period: 'all' },
    { category: '代为管理' },
    { page: 0 },
    { page: 1.1 },
    { page: 'bad' }
  ])
    await mine(person, query, now, 400);
  await db.account.update({ where: { id: person.account.id }, data: { membership: 'FRIEND' } });
  const hosted = await mine(person, { category: '我发起的' }, now);
  assert.equal(hosted.total, 33);
  assert.ok(hosted.items.every((x) => x.creatorId === person.account.id && !x.owned));
});

test('末页唯一报名退出后回到最后一页，发起人仍能看到，整场结束之前退出者不进入历史', async () => {
  const creator = await member(db),
    participant = await member(db, { membership: 'FRIEND' });
  const events = [];
  for (let i = 0; i < 11; i++) {
    const event = await create(creator, {
      kind: 'offline',
      capacity: 2,
      startsAt: toBeijingPicker(Date.now() + 4 * day + i * minute)
    });
    await register(participant, event);
    events.push(event);
  }
  const last = events.at(-1);
  const page = { period: 'current', category: '我报名的', page: 2 };
  const before = await mine(participant, page);
  assert.equal(before.total, 11);
  assert.deepEqual(ids(before.items), [last.id]);
  await write(participant, 'withdraw', confirm(await effect(participant, last.id, 'withdraw'), 'withdraw'));
  const after = await mine(participant, page);
  assert.equal(after.page, 1);
  assert.equal(after.totalPages, 1);
  assert.equal(after.total, 10);
  assert.deepEqual(ids(after.items), ids(events.slice(0, 10)));
  assert.equal((await mine(participant, { period: 'history' })).total, 0);
  assert.equal((await mine(creator, { category: '我发起的' })).total, 11);
  assert.equal((await detail(participant, last.id)).withdrawn, true);
  const end = Date.parse(last.startsAt) + 90 * minute;
  const history = { period: 'history', category: '我报名的' };
  assert.equal((await mine(participant, history, end - 1)).total, 10);
  const ended = await mine(participant, history, end);
  assert.equal(ended.total, 11);
  assert.equal(ended.items[0].id, last.id);
  assert.ok(ended.items[0].withdrawn);
  assert.equal((await mine(participant, page, end)).total, 0);
  assert.equal((await mine(creator, { period: 'current' }, end - 1)).total, 1);
  assert.equal((await mine(creator, { period: 'current' }, end)).total, 0);
});

test('自报退出后只留下发起关系，再报名后仍是一场，提前取消立刻进入双方历史', async () => {
  const host = await member(db),
    guest = await member(db);
  const event = await create(host, { kind: 'offline', unlimited: true });
  await register(host, event);
  await register(guest, event);
  for (const category of ['全部', '我发起的', '我报名的']) {
    const result = await mine(host, { category });
    assert.deepEqual(ids(result.items), [event.id]);
    assert.equal(result.items[0].registeredCount, 2);
  }
  await write(host, 'withdraw', confirm(await effect(host, event.id, 'withdraw'), 'withdraw'));
  assert.equal((await mine(host, { category: '我报名的' })).total, 0);
  const remaining = await mine(host);
  assert.equal(remaining.total, 1);
  assert.ok(remaining.items[0].owned && remaining.items[0].withdrawn);
  const again = await register(host, event);
  const renewed = await mine(host);
  assert.equal(renewed.total, 1);
  assert.equal(renewed.items[0].registration.id, again.registration.id);
  assert.equal(renewed.items[0].withdrawn, false);
  await write(host, 'cancel', confirm(await effect(host, event.id, 'cancel'), 'cancel'));
  for (const actor of [host, guest]) {
    assert.equal((await mine(actor)).total, 0);
    const history = await mine(actor, { period: 'history', category: '我报名的' });
    assert.deepEqual(ids(history.items), [event.id]);
    assert.ok(history.items[0].canceled && !history.items[0].registration);
  }
  assert.equal((await mine(host, { period: 'history' })).total, 1);
});

test('线下名单每页 20，只返回姓名。第 21 人和同刻顺序可复核，退出者不显示', async () => {
  const host = await member(db),
    viewer = await member(db, { membership: 'FRIEND' });
  const event = await create(host, { kind: 'offline', unlimited: true, location: '示例地址' });
  const rows = [],
    names = new Map(),
    registeredAt = new Date();
  for (let i = 0; i < 22; i++) {
    const { account } = await makeAccount(db);
    names.set(account.id, account.name);
    rows.push({
      id: randomUUID(),
      accountId: account.id,
      activityId: event.id,
      registeredAt,
      ...(i === 0 ? { endedAt: registeredAt, exit: 'WITHDRAWN' } : {})
    });
  }
  await db.registration.createMany({ data: rows });
  const ordered = rows.slice(1).sort((a, b) => a.id.localeCompare(b.id));
  await roster(null, event.id, 1, 401);
  await roster(viewer, event.id, 0, 400);
  await roster(viewer, randomUUID(), 1, 404);
  const first = await roster(viewer, event.id),
    second = await roster(host, event.id, 2);
  assert.equal(first.items.length, 20);
  assert.equal(first.total, 21);
  assert.equal(first.totalPages, 2);
  assert.equal(second.page, 2);
  assert.equal(second.items.length, 1);
  assert.deepEqual(
    [...first.items, ...second.items],
    ordered.map((row) => ({ name: names.get(row.accountId) }))
  );
  assert.deepEqual(await roster(viewer, event.id, 999), second);
  const publicView = await detail(null, event.id);
  assert.equal(publicView.registeredCount, 21);
  const body = JSON.stringify(publicView);
  assert.ok(!body.includes('示例地址'));
  for (const [id, name] of names) assert.ok(!body.includes(id) && !body.includes(name));
});

test('近期活动能越过首批 64 场已满的活动，仍返回最早三场可报名活动，月历不漏已满场次', async () => {
  const host = await member(db),
    participant = await member(db);
  const date = toBeijingPicker(Date.now() + 180 * day).slice(0, 10);
  const clock = fromBeijingPicker(date + 'T08:00').getTime();
  const entries = Array.from({ length: 70 }, (_, index) =>
    activity(host.account.id, '同日编号' + index, clock + (index + 1) * minute, {
      capacity: index === 68 ? null : 1,
      ...(index === 65 ? { registrationClosesAt: new Date(clock) } : {}),
      ...(index === 66 ? { canceledAt: new Date(clock) } : {})
    })
  );
  await db.activity.createMany({ data: entries });
  await db.registration.createMany({
    data: entries.slice(0, 65).map((entry) => ({
      activityId: entry.id,
      accountId: participant.account.id,
      registeredAt: new Date(clock - 60000)
    }))
  });
  const result = await read(null, 'upcoming', {}, { at: clock });
  assert.equal(result.now, clock);
  assert.deepEqual(ids(result.items), ids(entries.slice(67)));
  assert.ok(
    result.items.every((item) => !Object.hasOwn(item, 'location') && !Object.hasOwn(item, 'creatorId'))
  );
  const calendar = await dataOf(await request('activities', { query: { from: date, to: date } }));
  assert.deepEqual(ids(calendar.items), ids(entries));
  assert.ok(calendar.items.slice(0, 65).every((x) => x.registeredCount === 1 && x.capacity === 1));
  assert.ok(calendar.items[66].canceled);
});
