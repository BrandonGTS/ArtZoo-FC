import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { fromBeijingPicker, toBeijingParts, toBeijingPicker } from '@artzoo/domain';
import { applyActivityTemplate } from '../../apps/web/app/preview/activities/preview-activity-draft.ts';
import { conflict } from '../../apps/web/server/astra/contract.ts';
import { endpoints } from '../../apps/web/server/astra/routes.ts';
import { fingerprint } from '../../apps/web/server/astra/service.ts';
import { dataOf, member, request } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import {
  activityConfirmation as confirm,
  activityDetail as detail,
  activityEffect as effect,
  activityPost as post,
  activityRead as read,
  activityWrite as write,
  registerActivity as register,
  registrationOf,
  scheduleOf
} from '../fixtures/astra-activities.mjs';
import {
  confirmationOf,
  publishSeries as create,
  seriesDraft,
  seriesEdit,
  seriesWeekday
} from '../fixtures/astra-series.mjs';

const day = 86400000,
  minute = 60000;
const year = toBeijingParts(Date.now()).year + 2;
const firstDay = year + '-12-31T23:30';
const everyDay = [1, 2, 3, 4, 5, 6, 7];
const ids = (items) => items.map((item) => item.id);
const shifted = (start, days) => toBeijingPicker(fromBeijingPicker(start).getTime() + days * day);
let isolated, db, host, one, two, friend, admin, owner;
before(async () => {
  isolated = await createAstraDatabase();
  db = isolated.db;
  host = await member(db);
  one = await member(db);
  two = await member(db);
  friend = await member(db, { membership: 'FRIEND' });
  admin = await member(db, { role: 'ADMIN' });
  owner = await member(db, { role: 'SUPER_ADMIN' });
});
after(async () => isolated?.close());
const periods = (seriesId) => db.activity.findMany({ where: { seriesId }, orderBy: { periodNumber: 'asc' } });
const team = (id) => db.activitySeries.findUniqueOrThrow({ where: { id } });
const slots = (activityId) => db.seat.findMany({ where: { activityId }, orderBy: { number: 'asc' } });
const active = (activityId) =>
  db.registration.findMany({ where: { activityId, endedAt: null }, orderBy: { seatNumber: 'asc' } });
const notes = (subjectId, source) => db.notification.findMany({ where: { subjectId, source } });
const month = async (value) => dataOf(await request('activities', { query: { month: value } }));
const formation = (actor, item, status = 200) => write(actor, 'confirm', confirmationOf(item), { status });
const withdrawal = (item, registration) => ({
  ...scheduleOf(item),
  ...registrationOf(registration),
  expectedPoints: 0
});
const template = async (actor, saved) =>
  (await read(actor, 'templates', {})).items.find((x) => x.id === saved.id).template;

test('北京时间跨月、跨年一次创建完整系列。请求重放只计一次，月历和详情保留原编号，仅首期有截止', async () => {
  const source = seriesDraft({ startsAt: firstDay, weekdays: everyDay, periodCount: 3, duration: 90 });
  const options = { requestId: randomUUID() };
  const [result, replay] = await Promise.all([create(host, source, options), create(host, source, options)]);
  assert.deepEqual(replay, result);
  assert.equal(result.ids.length, 3);
  assert.equal(result.id, result.ids[0]);
  assert.equal(result.startsAt, year + '-12-31T15:30:00.000Z');
  assert.equal(new Set(result.ids).size, 3);
  const saved = await periods(result.seriesId);
  assert.deepEqual(ids(saved), result.ids);
  const record = await team(result.seriesId);
  assert.equal(record.total, 3);
  assert.equal(record.confirmedAt, null);
  assert.equal(record.canceledAt, null);
  assert.equal(
    await db.rateSample.count({ where: { bucket: fingerprint('quota:activity-create:' + host.account.id) } }),
    1
  );
  for (const [i, row] of saved.entries()) {
    assert.equal(row.periodNumber, i + 1);
    assert.equal(toBeijingPicker(row.startsAt), shifted(firstDay, i));
    assert.equal(row.endsAt.getTime() - row.startsAt.getTime(), 90 * minute);
    const item = await detail(null, row.id);
    assert.equal(item.mode, 'SERIES');
    assert.deepEqual(item.period, { seriesId: record.id, number: i + 1, total: 3 });
    assert.equal(item.confirmed, false);
    assert.equal(item.seriesCanceled, false);
    assert.equal(item.registeredCount, 0);
    assert.equal(item.registrationSeats.length, 2);
    if (i === 0) assert.equal(item.registrationClosesAt, year + '-12-31T15:00:00.000Z');
    else assert.ok(!Object.hasOwn(item, 'registrationClosesAt'));
    assert.ok(!Object.hasOwn(item, 'creatorId'));
  }
  assert.deepEqual(ids((await month(year + '-12')).items), [result.id]);
  const january = (await month(year + 1 + '-01')).items;
  assert.deepEqual(ids(january), result.ids);
  assert.deepEqual(
    january.map((x) => x.period.number),
    [1, 2, 3]
  );
  assert.ok(january.slice(1).every((item) => !Object.hasOwn(item, 'registrationClosesAt')));
  assert.deepEqual(ids((await read(null, 'upcoming', {})).items), [result.id]);
  await create(host, { ...source, periodCount: 4 }, { ...options, status: 409 });
  assert.equal(await db.activitySeries.count(), 1);
});

test('按期数和含末日排期可生成 2 或 10 期，周一至周日按北京时间生成，相邻期可恰好首尾相接', async () => {
  const firstSunday = shifted(firstDay, 7 - seriesWeekday(firstDay));
  const options = { startsAt: firstSunday, weekdays: [1, 7], duration: 1440 };
  const pair = await create(one, { ...options, periodCount: 2 });
  const saved = await periods(pair.seriesId);
  assert.equal(saved.length, 2);
  assert.equal(saved[0].endsAt.getTime(), saved[1].startsAt.getTime());
  assert.equal(toBeijingPicker(saved[1].startsAt), shifted(firstSunday, 1));
  const ten = await create(one, { ...options, periodCount: 10 });
  assert.equal(ten.ids.length, 10);
  const ending = shifted(firstSunday, 29).slice(0, 10);
  const byDate = await create(one, {
    ...options,
    seriesEnd: 'DATE',
    seriesEndDate: ending,
    periodCount: null
  });
  assert.equal(byDate.ids.length, 10);
  const expected = [0, 1, 7, 8, 14, 15, 21, 22, 28, 29].map((delta) => shifted(firstSunday, delta));
  for (const item of [ten, byDate]) {
    const actual = await periods(item.seriesId);
    assert.deepEqual(
      actual.map((entry) => toBeijingPicker(entry.startsAt)),
      expected
    );
    assert.deepEqual(
      actual.map((entry) => entry.periodNumber),
      Array.from({ length: 10 }, (_, i) => i + 1)
    );
  }
});

test('拒绝线下系列、错误星期、漏首日、1 或 11 期、越界日期与重叠，非法请求不留部分场次', async () => {
  const creator = await member(db);
  const start = seriesWeekday(firstDay);
  const data = { startsAt: firstDay, weekdays: everyDay };
  const until = (n) => ({ seriesEnd: 'DATE', seriesEndDate: shifted(firstDay, n).slice(0, 10) });
  for (const patch of [
    { kind: 'offline', location: '地址' },
    { weekdays: [] },
    { weekdays: [start, start] },
    { weekdays: [0] },
    { weekdays: [8] },
    { weekdays: [start === 1 ? 2 : 1] },
    { weekdays: [start, 2.5] },
    { weekdays: null },
    { periodCount: 1 },
    { periodCount: 11 },
    { periodCount: 1.5 },
    { periodCount: null },
    { seriesEnd: 'OTHER' },
    until(-1),
    until(0),
    until(10),
    { seriesEnd: 'DATE', seriesEndDate: year + '-02-30' },
    { duration: 1441 },
    { startsAt: null }
  ])
    await create(creator, { ...data, ...patch }, { status: 400 });
  assert.equal(await db.activity.count({ where: { creatorId: creator.account.id } }), 0);
  assert.equal(await db.activitySeries.count({ where: { activities: { none: {} } } }), 0);
  await create(friend, data, { status: 403 });
  await create(null, data, { status: 401 });
});

test('系列模板保存相对结束日和本地时间，换日期自动纳入首日，只在本人列表可见', async () => {
  const actor = await member(db);
  const source = seriesDraft({
    startsAt: firstDay,
    weekdays: [seriesWeekday(firstDay)],
    seriesEnd: 'DATE',
    seriesEndDate: shifted(firstDay, 14).slice(0, 10)
  });
  const count = await db.activitySeries.count();
  await write(actor, 'template-save', { draft: { ...source, startsAt: null } }, { status: 400 });
  const input = { draft: source, requestId: randomUUID() };
  const saved = await write(actor, 'template-save', input);
  assert.deepEqual(await write(actor, 'template-save', input), saved);
  assert.equal(await db.activitySeries.count(), count);
  const data = await template(actor, saved);
  assert.equal(data.mode, 'SERIES');
  assert.equal(data.time, '23:30');
  assert.equal(data.seriesEndOffset, 14);
  assert.equal(data.seriesEnd, 'DATE');
  assert.deepEqual(data.weekdays, source.weekdays);
  for (const field of ['startsAt', 'seriesEndDate', 'id', 'seriesId', 'period', 'registration'])
    assert.ok(!Object.hasOwn(data, field));
  assert.ok(!(await read(owner, 'templates', {})).items.some((item) => item.id === saved.id));
  await write(owner, 'template-remove', saved, { status: 404 });
  const next = shifted(firstDay, 1);
  const applied = applyActivityTemplate(data, next.slice(0, 10));
  assert.equal(applied.startsAt, next);
  assert.equal(applied.seriesEndDate, shifted(next, 14).slice(0, 10));
  assert.deepEqual(
    applied.weekdays,
    [seriesWeekday(firstDay), seriesWeekday(next)].sort((a, b) => a - b)
  );
  const created = await create(actor, applied);
  assert.equal(created.ids.length, 5);
  assert.deepEqual(await template(actor, saved), data);
  const byCount = await write(actor, 'template-save', { draft: seriesDraft({ periodCount: 10 }), ...saved });
  const updated = await template(actor, byCount);
  assert.equal(updated.seriesEnd, 'COUNT');
  assert.equal(updated.periodCount, 10);
  assert.equal(updated.seriesEndOffset, null);
});

test('只有首期截止前可报名、换位和退出，后续期不得直接占位。未成团不能编辑、继续或主动取消', async () => {
  const event = await create(host, { capacity: 3 });
  const first = await detail(host, event.id);
  const second = await detail(host, event.ids[1]);
  const close = Date.parse(first.registrationClosesAt);
  await register(friend, second, 1, undefined, { status: 409 });
  await formation(host, second, 409);
  await effect(host, event.id, 'cancel', { status: 409 });
  await write(host, 'cancel', { ...confirmationOf(first), expectedPoints: 0, agreed: true }, { status: 409 });
  await write(host, 'edit', seriesEdit(first, { requirements: '稍后集合' }), { status: 409 });
  await write(host, 'continue', confirmationOf(first), { status: 409, at: close });
  const joined = await register(friend, first, 1);
  const receipt = await notes(first.id, 'activity-enrolled');
  assert.equal(receipt.length, 1);
  assert.equal(receipt[0].recipientId, friend.account.id);
  assert.equal(receipt[0].type, '我的报名');
  const move = {
    ...scheduleOf(first),
    ...registrationOf(joined.registration),
    seatId: first.registrationSeats[1].id
  };
  await write(friend, 'move', move, { status: 409, at: close });
  const moved = await write(friend, 'move', move, { at: close - 3 });
  assert.equal(moved.registration.seatNumber, 2);
  assert.equal((await notes(first.id, 'activity-enrolled')).length, 1);
  const preview = await effect(friend, first.id, 'withdraw', { at: close - 2 });
  assert.equal(preview.points, 0);
  await write(friend, 'withdraw', confirm(preview, 'withdraw'), { status: 409, at: close });
  await write(friend, 'withdraw', confirm(preview, 'withdraw'), { at: close - 1 });
  await register(two, first, 1, undefined, { status: 409, at: close });
  await formation(host, await detail(host, event.id), 409);
  for (const id of event.ids) assert.equal((await active(id)).length, 0);
  assert.equal((await notes(first.id, 'activity-withdrawn')).length, 1);
  assert.equal((await team(event.seriesId)).confirmedAt, null);
});

test('副本满员后只能由正式发起人确认。每期独立复制报名、职业及席位，重复确认不重发，成团锁定全部期次', async () => {
  const event = await create(host, { kind: 'duty', composition: 'LIGHT' });
  const people = [host, one, two, friend];
  const jobs = ['骑士', '白魔法师', '龙骑士', '武士'];
  const before = await periods(event.seriesId);
  const first = await detail(host, event.id);
  await register(friend, first, 1, '龙骑士', { status: 400 });
  for (const [i, user] of people.entries()) await register(user, first, i + 1, jobs[i]);
  const ready = await detail(host, event.id);
  assert.equal(ready.registeredCount, 4);
  assert.equal(ready.confirmed, false);
  for (const key of event.ids.slice(1)) {
    assert.equal((await active(key)).length, 0);
    assert.equal((await detail(friend, key)).registeredCount, 0);
  }
  await formation(null, ready, 401);
  for (const actor of [admin, owner, friend, one]) await formation(actor, ready, 403);
  await formation(host, first, 409);
  await formation(host, { ...ready, scheduleVersion: ready.scheduleVersion + 1 }, 409);
  const input = { ...confirmationOf(ready), expectedViewer: host.account.id, requestId: randomUUID() };
  await write(host, 'confirm', { ...input, expectedViewer: one.account.id }, { status: 409 });
  const [changed, replayed] = await Promise.all([
    write(host, 'confirm', input),
    write(host, 'confirm', input)
  ]);
  assert.deepEqual(changed, replayed);
  assert.equal(changed.id, event.id);
  assert.equal(changed.scheduleVersion, ready.scheduleVersion + 1);
  assert.equal(changed.rosterVersion, ready.rosterVersion + 1);
  assert.ok((await team(event.seriesId)).confirmedAt);
  const seatIds = new Set(),
    registrationIds = new Set();
  for (const [index, id] of event.ids.entries()) {
    const data = await detail(friend, id);
    assert.equal(data.confirmed, true);
    assert.equal(data.seriesCanceled, false);
    assert.equal(data.period.number, index + 1);
    assert.equal(data.scheduleVersion, before[index].scheduleVersion + 1);
    assert.equal(data.rosterVersion, (index === 0 ? ready.rosterVersion : before[index].rosterVersion) + 1);
    assert.equal(data.registeredCount, 4);
    assert.equal(data.registration.seatNumber, 4);
    assert.equal(data.registration.job, '武士');
    const positions = await slots(id);
    const registrations = await active(id);
    assert.equal(registrations.length, 4);
    for (const [i, record] of registrations.entries()) {
      assert.equal(record.accountId, people[i].account.id);
      assert.equal(record.seatId, positions[i].id);
      assert.equal(record.seatNumber, i + 1);
      assert.equal(record.job, jobs[i]);
      assert.deepEqual(data.registrationSeats[i].member, { name: people[i].account.name, job: jobs[i] });
      assert.ok(!seatIds.has(record.seatId) && !registrationIds.has(record.id));
      seatIds.add(record.seatId);
      registrationIds.add(record.id);
    }
    assert.equal(data.registration.id, registrations[3].id);
    const guest = await detail(null, id);
    assert.ok(!Object.hasOwn(guest, 'registration'));
    assert.ok(
      guest.registrationSeats.every(
        (x) => x.occupied && !Object.hasOwn(x, 'member') && !Object.hasOwn(x, 'id')
      )
    );
    await register(owner, data, 2, '白魔法师', { status: 409 });
    await write(
      friend,
      'move',
      { ...scheduleOf(data), ...registrationOf(data.registration), seatId: positions[0].id, job: '骑士' },
      { status: 409 }
    );
    await effect(friend, id, 'withdraw', { status: 409 });
    await write(friend, 'withdraw', withdrawal(data, data.registration), { status: 409 });
    await write(host, 'continue', confirmationOf(data), {
      status: 409,
      at: Date.parse(data.startsAt) - minute
    });
  }
  const formed = await notes(event.id, 'activity-formed');
  assert.deepEqual(
    formed.map((x) => x.recipientId).sort(),
    [one, two, friend].map((x) => x.account.id).sort()
  );
  assert.ok(formed.every((x) => x.type === '我的报名'));
  for (const id of event.ids.slice(1)) assert.equal((await notes(id, 'activity-formed')).length, 0);
  const mine = await read(friend, 'mine', { period: 'current', category: '我报名的' });
  assert.deepEqual(
    ids(mine.items).filter((id) => event.ids.includes(id)),
    event.ids
  );
  assert.equal(
    new Set(mine.items.filter((x) => event.ids.includes(x.id)).map((x) => x.registration.id)).size,
    3
  );
  await formation(host, await detail(host, event.id), 409);
});

test('名单内人员已停用或发起人失去正式成员资格时，不能成团也不复制后续名单', async () => {
  const creator = await member(db),
    person = await member(db);
  const event = await create(creator, { capacity: 1 });
  await register(person, event, 1);
  const before = await detail(creator, event.id);
  await db.account.update({ where: { id: person.account.id }, data: { disabledAt: new Date() } });
  await formation(creator, before, 409);
  assert.equal((await team(event.seriesId)).confirmedAt, null);
  for (const id of event.ids.slice(1)) assert.equal((await active(id)).length, 0);
  await db.account.update({ where: { id: person.account.id }, data: { disabledAt: null } });
  await db.account.update({ where: { id: creator.account.id }, data: { membership: 'FRIEND' } });
  await formation(creator, before, 403);
  assert.equal((await notes(event.id, 'activity-formed')).length, 0);
});

test('整系创建故障回滚期次、席位与发布额度。同号重试只发布一次', async () => {
  const actor = await member(db);
  const path = 'activities/create',
    api = endpoints[path];
  const source = seriesDraft({ kind: 'duty', composition: 'LIGHT', periodCount: 10 });
  const requestId = randomUUID();
  let staged = false;
  const registry = {
    [path]: {
      ...api,
      async run(tx, ctx) {
        const saved = await api.run(tx, ctx);
        const rows = await tx.activity.count({ where: { seriesId: saved.seriesId } });
        const seats = await tx.seat.count({ where: { activityId: { in: saved.ids } } });
        staged = rows === 10 && seats === 40;
        conflict();
      }
    }
  };
  await create(actor, source, { requestId, registry, status: 409 });
  assert.ok(staged);
  assert.equal(await db.requestReceipt.count({ where: { requestId } }), 0);
  assert.equal(await db.activity.count({ where: { creatorId: actor.account.id } }), 0);
  assert.equal(await db.activitySeries.count({ where: { activities: { none: {} } } }), 0);
  assert.equal(
    await db.rateSample.count({
      where: { bucket: fingerprint('quota:activity-create:' + actor.account.id) }
    }),
    0
  );
  const event = await create(actor, source, { requestId });
  assert.equal(event.ids.length, 10);
  assert.equal(
    await db.rateSample.count({
      where: { bucket: fingerprint('quota:activity-create:' + actor.account.id) }
    }),
    1
  );
});

test('成团写入末尾冲突时后续名单、版本、通知和回执全部回滚，原请求可重试', async () => {
  const event = await create(one, { periodCount: 3 });
  await register(two, event, 1);
  await register(friend, event, 2);
  const first = await detail(one, event.id);
  const previous = await periods(event.seriesId);
  const input = { ...confirmationOf(first), requestId: randomUUID() };
  const path = 'activities/confirm',
    api = endpoints[path];
  let staged = false;
  const registry = {
    [path]: {
      ...api,
      async run(tx, ctx) {
        await api.run(tx, ctx);
        const record = await tx.activitySeries.findUniqueOrThrow({ where: { id: event.seriesId } });
        const joined = await tx.registration.count({
          where: { activityId: { in: event.ids }, endedAt: null }
        });
        const delivered = await tx.notification.count({
          where: { subjectId: event.id, source: 'activity-formed' }
        });
        staged = Boolean(record.confirmedAt) && joined === 6 && delivered === 2;
        conflict();
      }
    }
  };
  await write(one, 'confirm', input, { status: 409, registry });
  assert.ok(staged);
  assert.equal((await team(event.seriesId)).confirmedAt, null);
  assert.deepEqual(await periods(event.seriesId), previous);
  assert.equal(await db.requestReceipt.count({ where: { requestId: input.requestId } }), 0);
  assert.equal((await notes(event.id, 'activity-formed')).length, 0);
  for (const id of event.ids.slice(1)) assert.equal((await active(id)).length, 0);
  const confirmed = await write(one, 'confirm', input);
  assert.equal(confirmed.scheduleVersion, first.scheduleVersion + 1);
  for (const id of event.ids) assert.equal((await active(id)).length, 2);
  assert.equal((await notes(event.id, 'activity-formed')).length, 2);
});

test('确认与首期退出并发，只允许一方提交，不得复制已退出者', async () => {
  const event = await create(one, { capacity: 1 });
  await register(friend, event, 1);
  const ready = await detail(one, event.id);
  const exit = confirm(await effect(friend, event.id, 'withdraw'), 'withdraw');
  const responses = await Promise.all([
    post(one, 'confirm', confirmationOf(ready)),
    post(friend, 'withdraw', exit)
  ]);
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409]);
  const formed = responses[0].status === 200;
  assert.equal(Boolean((await team(event.seriesId)).confirmedAt), formed);
  for (const id of event.ids) assert.equal((await active(id)).length, formed ? 1 : 0);
  assert.equal((await notes(event.id, 'activity-formed')).length, formed ? 1 : 0);
  assert.equal((await notes(event.id, 'activity-withdrawn')).length, formed ? 0 : 1);
});

test('长期副本的集合说明随活动说明更新，旧表单省略字段时保留，未登录不可见', async () => {
  const creator = await member(db);
  const event = await create(creator, {
    kind: 'duty',
    composition: 'CUSTOM',
    customCapacity: 1,
    meeting: '队伍密码仅在游戏内发放'
  });
  await register(friend, await detail(friend, event.id), 1, '骑士');
  await formation(creator, await detail(creator, event.id));
  const second = await detail(creator, event.ids[1]);
  assert.equal(second.meetingInstructions, '队伍密码仅在游戏内发放');
  await write(creator, 'edit', seriesEdit(second, { meeting: '🌙'.repeat(2001) }), { status: 400 });
  await write(creator, 'edit', seriesEdit(second, { meeting: '  改到游戏南门  ' }));
  const updated = await detail(creator, event.ids[1]);
  await write(creator, 'edit', seriesEdit(updated));
  for (const id of event.ids) {
    assert.equal((await detail(friend, id)).meetingInstructions, '改到游戏南门');
    assert.ok(!Object.hasOwn(await detail(null, id), 'meetingInstructions'));
  }
  const alerts = await notes(second.id, 'activity-updated');
  assert.equal(alerts.length, 1);
  const notice = await dataOf(
    await request('inbox/notice', { cookie: friend.cookie, query: { id: alerts[0].id } })
  );
  assert.ok(!JSON.stringify(notice).includes('改到游戏南门'));
});
