import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import {
  ACTIVITY_JOBS,
  DUTY_CATALOG_DATA,
  DUTY_CATALOG_VERSION,
  fromBeijingPicker,
  toBeijingParts,
  toBeijingPicker
} from '@artzoo/domain';
import { dataOf, member, request } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import {
  activityDetail as detail,
  activityDraft as draft,
  activityTime,
  publishActivity as create
} from '../fixtures/astra-activities.mjs';

let isolated, db, author, other, friend, admin, owner;
before(async () => {
  isolated = await createAstraDatabase();
  db = isolated.db;
  author = await member(db);
  other = await member(db);
  friend = await member(db, { membership: 'FRIEND' });
  admin = await member(db, { role: 'ADMIN' });
  owner = await member(db, { role: 'SUPER_ADMIN' });
});
after(async () => isolated?.close());

const year = toBeijingParts(Date.now()).year + 2;
const clock = (day, time = '19:00') => year + '-' + day + 'T' + time;
const iso = (start, minutes = 0) =>
  new Date(fromBeijingPicker(start).getTime() + minutes * 60000).toISOString();
const ids = (rows) => rows.map((row) => row.id);
const row = (id) => db.activity.findUniqueOrThrow({ where: { id } });
const seats = (id) =>
  db.seat.findMany({ where: { activityId: id, active: true }, orderBy: { number: 'asc' } });
const get = async (actor, path, query = {}, status = 200, registry) =>
  dataOf(await request(path, { cookie: actor?.cookie, query, registry }), status);
const list = (actor, query, status) => get(actor, 'activities', query, status);
const upcoming = (actor) => get(actor, 'activities/upcoming');
const updates = (actor, event, patch, extra = {}, registry) =>
  request('activities/edit', {
    cookie: actor?.cookie,
    body: { id: event.id, scheduleVersion: event.scheduleVersion, draft: draft(patch), ...extra },
    registry
  });
const edit = async (actor, event, patch, status = 200, extra = {}, registry) =>
  dataOf(await updates(actor, event, patch, extra, registry), status);
const duty = (patch = {}) => ({ kind: 'duty', dutyType: 'OTHER', customDuty: '自定义任务', ...patch });
const offline = (patch = {}) => ({
  kind: 'offline',
  location: '仅登录可见地址',
  meeting: '仅登录可见集合说明',
  ...patch
});
const agenda = (...times) =>
  times.map((minutesAfterStart, i) => ({
    id: 'step-' + i,
    minutesAfterStart,
    description: '安排' + (i + 1)
  }));
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const any = { kind: 'ANY' };
const job = (name) => ({ kind: 'JOB', job: name });
const role = (name) => ({ kind: 'ROLE', role: name });

test('发起须正式成员，角色不能抵扣。未经授权不得改期或冒用旧会话', async () => {
  await create(null, {}, { status: 401 });
  for (const actor of [
    friend,
    await member(db, { membership: 'FRIEND', role: 'ADMIN' }),
    await member(db, { membership: 'FRIEND', role: 'SUPER_ADMIN' })
  ])
    await create(actor, {}, { status: 403 });
  const creator = await member(db);
  const fields = { startsAt: clock('01-08'), title: '本人管理的聚会' };
  const item = await create(creator, fields);
  assert.match(item.id, uuid);
  assert.deepEqual(item.ids, [item.id]);
  assert.equal(item.scheduleVersion, 1);
  assert.equal(item.startsAt, iso(fields.startsAt));
  const mine = await detail(creator, item.id);
  assert.ok(mine.owned);
  assert.equal(mine.creatorId, creator.account.id);
  const theirs = await detail(friend, item.id);
  assert.ok(!theirs.owned);
  assert.equal(theirs.creatorId, creator.account.id);
  await edit(null, item, fields, 401);
  for (const actor of [other, friend, admin, owner]) await edit(actor, item, fields, 403);
  await edit(creator, item, offline(fields), 400);
  await edit(creator, item, duty(fields), 400);
  await edit(creator, { ...item, id: randomUUID() }, fields, 404);
  await detail(null, randomUUID(), 404);
  await detail(null, '不合法编号', 400);
  await db.account.update({ where: { id: creator.account.id }, data: { membership: 'FRIEND' } });
  assert.ok(!(await detail(creator, item.id)).owned);
  await edit(creator, item, { ...fields, title: '降权后操作' }, 403);
  await create(creator, fields, { status: 403 });
  assert.equal((await row(item.id)).scheduleVersion, 1);
});

test('副本目录决定编制、分组和快照，客户端人数与名称不能覆盖目录', async () => {
  for (const [composition, capacity] of [
    ['LIGHT', 4],
    ['FULL', 8],
    ['ALLIANCE', 24]
  ]) {
    const selected = DUTY_CATALOG_DATA.find((x) => x.enabled && x.partyComposition === composition);
    assert.ok(selected);
    const fields = duty({
      startsAt: clock('02-10'),
      dutyId: selected.id,
      dutyType: selected.type,
      capacity: 199,
      customCapacity: 197,
      composition: 'CUSTOM',
      customDuty: '伪造副本名'
    });
    const event = await create(author, fields);
    const saved = await row(event.id);
    const preview = await detail(null, event.id);
    assert.equal(saved.dutyId, selected.id);
    assert.equal(saved.dutyRevision, selected.entryRevision);
    assert.equal(saved.catalogVersion, DUTY_CATALOG_VERSION);
    assert.equal(preview.scene, 'GAME');
    assert.equal(preview.dutyType, selected.type);
    assert.equal(preview.dutyId, selected.id);
    assert.equal(preview.location, selected.name);
    assert.equal(preview.capacity, capacity);
    assert.equal(preview.composition, composition);
    assert.equal(preview.registrationClosesAt, iso(fields.startsAt, -30));
    const slots = await seats(event.id);
    assert.equal(slots.length, capacity);
    assert.deepEqual(
      slots.map((s) => s.number),
      Array.from({ length: capacity }, (_, i) => i + 1)
    );
    assert.deepEqual(
      slots.map(({ groupKey, requirement }) => ({ groupKey, requirement })),
      selected.defaultSeats
    );
    assert.equal(new Set(ids(slots)).size, capacity);
    const forMember = await detail(friend, event.id);
    for (const [i, seat] of forMember.registrationSeats.entries()) {
      const guestSeat = preview.registrationSeats[i];
      assert.ok(!Object.hasOwn(guestSeat, 'id') && !Object.hasOwn(guestSeat, 'member'));
      assert.deepEqual(guestSeat.requirement, slots[i].requirement);
      assert.equal(guestSeat.occupied, false);
      assert.match(seat.id, uuid);
      assert.equal(seat.id, slots[i].id);
      assert.deepEqual(seat.requirement, slots[i].requirement);
      assert.equal(seat.groupKey ?? null, slots[i].groupKey);
      assert.ok(!seat.occupied && !Object.hasOwn(seat, 'member'));
    }
    assert.deepEqual(ids(forMember.registrationSeats), ids(slots));
    assert.equal(preview.registrationSeats.length, slots.length);
    assert.ok(!Object.hasOwn(preview, 'creatorId'));
    assert.equal(preview.registeredCount, 0);
    assert.ok(!Object.hasOwn(preview, 'initialRegistration'));
  }
  const catalog = DUTY_CATALOG_DATA.find((x) => x.enabled);
  for (const patch of [
    { dutyId: catalog.id, dutyType: catalog.type === 'SAVAGE' ? 'ULTIMATE' : 'SAVAGE' },
    { dutyType: catalog.type, dutyId: 'missing-duty' },
    { dutyType: catalog.type, dutyId: catalog.id, seatRequirements: [any] },
    { dutyType: 'UNKNOWN' },
    { customDuty: ' ' },
    { customDuty: '字'.repeat(101) },
    { composition: 'UNKNOWN' }
  ])
    await create(author, duty(patch), { status: 400 });
});

test('自定义副本允许不限、职能和 21 个职业，预设编制按各组 1/1/2、2/2/4、1/2/5 排列', async () => {
  const creator = await member(db);
  for (const [composition, groups, counts] of [
    ['LIGHT', [null], [1, 1, 2]],
    ['FULL', [null], [2, 2, 4]],
    ['ALLIANCE', ['A', 'B', 'C'], [1, 2, 5]]
  ]) {
    const item = await create(creator, duty({ composition, startsAt: clock('02-15'), capacity: 1 }));
    const positions = await seats(item.id);
    const expected = groups.flatMap((groupKey) =>
      ['TANK', 'HEALER', 'DAMAGE'].flatMap((name, i) =>
        Array.from({ length: counts[i] }, () => ({ groupKey, requirement: role(name) }))
      )
    );
    assert.deepEqual(
      positions.map(({ groupKey, requirement }) => ({ groupKey, requirement })),
      expected
    );
    assert.equal((await detail(null, item.id)).capacity, expected.length);
  }
  assert.equal(ACTIVITY_JOBS.length, 21);
  const choices = [
    any,
    role('TANK'),
    role('HEALER'),
    role('DAMAGE'),
    ...ACTIVITY_JOBS.map((x) => job(x.name))
  ];
  const custom = duty({
    composition: 'CUSTOM',
    customCapacity: choices.length,
    startsAt: clock('02-17'),
    seatRequirements: choices
  });
  const item = await create(creator, custom);
  const live = await detail(friend, item.id);
  assert.equal(live.capacity, choices.length);
  assert.deepEqual(
    live.registrationSeats.map((s) => s.requirement),
    choices
  );
  const changed = await edit(creator, item, {
    ...custom,
    title: '改名后仍保留席位',
    seatRequirements: choices.toReversed()
  });
  const after = await detail(friend, item.id);
  assert.equal(changed.scheduleVersion, 2);
  assert.deepEqual(ids(after.registrationSeats), ids(live.registrationSeats));
  assert.deepEqual(
    after.registrationSeats.map((s) => s.requirement),
    choices.toReversed()
  );
  for (const customCapacity of [0, 201, 1.5, null])
    await create(creator, { ...custom, customCapacity, seatRequirements: [] }, { status: 400 });
  for (const requirement of [job('其他职业'), role('OTHER'), { kind: 'NONE' }, null])
    await create(creator, { ...custom, customCapacity: 1, seatRequirements: [requirement] }, { status: 400 });
  for (const customCapacity of [1, 200]) {
    const created = await create(creator, { ...custom, customCapacity, seatRequirements: [] });
    const slots = await seats(created.id);
    assert.equal(slots.length, customCapacity);
    assert.ok(slots.every((slot) => slot.requirement.kind === 'ANY' && !slot.groupKey));
  }
});

test('社交聚会无需职业，容量变化后原席位编号不变。并发编辑仅一份成功，改期平移全部安排', async () => {
  const fields = { startsAt: clock('03-01', '00:05'), capacity: 3, agenda: agenda(0, 15, 90) };
  const event = await create(other, fields);
  const original = await detail(friend, event.id);
  assert.equal(original.mode, 'SINGLE');
  assert.equal(original.scene, 'GAME');
  assert.equal(original.location, '游戏内');
  assert.equal(original.registrationClosesAt, iso(fields.startsAt, -30));
  assert.equal(original.registrationSeats.length, 3);
  assert.ok(original.registrationSeats.every((x) => x.requirement.kind === 'ANY' && !x.occupied));
  assert.equal(original.rosterVersion, 0);
  const plans = [clock('04-01'), clock('04-02')].map((startsAt, i) => ({
    ...fields,
    startsAt,
    capacity: 5,
    title: '改期' + i
  }));
  const responses = await Promise.all(plans.map((patch) => updates(other, event, patch)));
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409]);
  const i = responses.findIndex((r) => r.status === 200);
  const changed = await dataOf(responses[i]);
  assert.equal(changed.scheduleVersion, 2);
  assert.equal(changed.startsAt, iso(plans[i].startsAt));
  const after = await detail(friend, event.id);
  assert.equal(after.title, plans[i].title);
  assert.equal(after.capacity, 5);
  assert.equal(after.registeredCount, 0);
  assert.deepEqual(ids(after.registrationSeats.slice(0, 3)), ids(original.registrationSeats));
  assert.deepEqual(
    after.agenda,
    fields.agenda.map(({ minutesAfterStart, description }) => ({ minutesAfterStart, description }))
  );
  assert.equal(after.registrationClosesAt, iso(plans[i].startsAt, -30));
  const persisted = await row(event.id);
  assert.equal(persisted.endsAt.toISOString(), iso(plans[i].startsAt, 90));
  assert.ok(!(await list(null, { month: year + '-03' })).items.some((x) => x.id === event.id));
  await edit(other, event, plans[1 - i], 409);
  await edit(other, changed, { ...fields, duration: 89 }, 400);
  assert.equal((await row(event.id)).scheduleVersion, 2);
  const last = await edit(other, changed, { ...fields, capacity: 1 });
  assert.equal(last.scheduleVersion, 3);
  assert.deepEqual(ids(await seats(event.id)), [original.registrationSeats[0].id]);
});

test('线下不限人数与自定截止，地址和集合说明仅登录可见，改期不能重开已截止的报名', async () => {
  const fields = offline({
    startsAt: clock('05-03', '00:10'),
    unlimited: true,
    capacity: null,
    registrationLeadMinutes: 75
  });
  const event = await create(author, fields);
  const guest = await detail(null, event.id);
  assert.equal(guest.scene, 'OFFLINE');
  assert.equal(guest.capacity, null);
  assert.equal(guest.registrationClosesAt, iso(fields.startsAt, -75));
  assert.equal((await seats(event.id)).length, 0);
  const loggedIn = await detail(friend, event.id);
  assert.equal(loggedIn.location, fields.location);
  assert.equal(loggedIn.meetingInstructions, fields.meeting);
  assert.equal(loggedIn.creatorId, author.account.id);
  assert.equal(loggedIn.registrationLeadMinutes, 75);
  const month = { month: year + '-05' };
  const publicPage = await list(null, month);
  const entry = publicPage.items.find((x) => x.id === event.id);
  assert.ok(entry);
  for (const current of [entry, guest]) noPrivateData(current, fields, author);
  assert.equal((await list(friend, month)).items.find((x) => x.id === event.id).location, fields.location);
  const replacement = offline({
    startsAt: clock('05-06'),
    location: '改后集合地点',
    meeting: '',
    capacity: 1
  });
  const changed = await edit(author, event, replacement);
  const updated = await detail(friend, changed.id);
  assert.equal(updated.location, replacement.location);
  assert.equal(updated.capacity, 1);
  assert.equal(updated.registrationClosesAt, updated.startsAt);
  assert.equal((await seats(event.id)).length, 0);
  noPrivateData(await detail(null, event.id), replacement, author);

  const closed = await create(other, fields);
  const deadline = iso(fields.startsAt, -75);
  await edit(other, closed, replacement, 409, {}, activityTime('activities/edit', deadline));
  assert.equal((await row(closed.id)).scheduleVersion, 1);
  const started = await create(other, { startsAt: clock('05-08') });
  await edit(
    other,
    started,
    { startsAt: clock('05-12') },
    409,
    {},
    activityTime('activities/edit', started.startsAt)
  );
  await db.activity.update({ where: { id: started.id }, data: { canceledAt: new Date() } });
  await edit(other, started, { startsAt: clock('05-12') }, 409);
  assert.ok((await detail(null, started.id)).canceled);
});

function noPrivateData(item, source, creator) {
  for (const key of [
    'location',
    'address',
    'meeting',
    'meetingInstructions',
    'creatorId',
    'initialRegistration',
    'registrations',
    'members',
    'registrationId',
    'registrationSeats'
  ])
    assert.ok(!Object.hasOwn(item, key));
  const body = JSON.stringify(item);
  for (const value of [source.location, source.meeting, creator.account.id])
    if (value) assert.ok(!body.includes(value));
}

test('创建时截止必须晚于现在，北京时间精确到分钟，开始日期和日历参数严格校验', async () => {
  const creator = await member(db);
  const origin = clock('06-01', '00:00');
  const registry = activityTime('activities/create', iso(origin));
  for (const startsAt of [
    origin,
    clock('06-01', '00:30'),
    clock('02-30'),
    clock('06-01', '25:00'),
    origin + 'Z',
    origin + ':30',
    null
  ])
    await create(creator, { startsAt }, { status: 400, registry });
  const valid = await create(creator, { startsAt: clock('06-01', '00:31') }, { registry });
  assert.equal((await detail(null, valid.id)).registrationClosesAt, iso(origin, 1));
  for (const registrationLeadMinutes of [-1, 0.5, 60, 61])
    await create(creator, offline({ startsAt: clock('06-01', '01:00'), registrationLeadMinutes }), {
      registry,
      status: 400
    });
  const event = await create(creator, offline({ startsAt: clock('06-01', '00:01') }), { registry });
  assert.equal((await detail(null, event.id)).registrationClosesAt, iso(origin, 1));
  for (const query of [
    {},
    { month: year + '-00' },
    { month: year + '-13' },
    { month: year + '-2' },
    { month: year + '-01', from: year + '-01-01', to: year + '-01-16' },
    { from: year + '-01-01' },
    { from: year + '-02-30', to: year + '-03-01' },
    { from: year + '-04-02', to: year + '-04-01' },
    { from: year + '-07-01', to: year + '-09-01' }
  ])
    await list(null, query, 400);
  await list(null, { from: year + '-07-01', to: year + '-08-31' });
});

test('标题、非空安排和要求合计长度、容量及线下地址边界，非法草稿不得留下活动或席位', async () => {
  const creator = await member(db);
  const max = {
    title: '名'.repeat(100),
    startsAt: clock('06-14'),
    agenda: [{ id: 'a', minutesAfterStart: 0, description: '安'.repeat(1999) }],
    requirements: '到',
    duration: 1
  };
  const game = await create(creator, { ...max, capacity: 200 });
  assert.equal((await seats(game.id)).length, 200);
  const out = await create(
    creator,
    offline({ ...max, location: '地'.repeat(500), meeting: '说'.repeat(2000), capacity: 200 })
  );
  assert.equal((await detail(friend, out.id)).meetingInstructions.length, 2000);
  const bad = [
    { title: ' ' },
    { title: '名'.repeat(101) },
    { ...max, requirements: '准时' },
    { requirements: ' ' },
    { duration: 0 },
    { duration: -1 },
    { duration: 1.5 },
    { duration: null },
    { agenda: [] },
    { agenda: agenda(-1) },
    { agenda: agenda(20, 19) },
    { agenda: agenda(91) },
    { agenda: agenda(1.5) },
    { agenda: [{ id: 'a', minutesAfterStart: 0, description: ' ' }] },
    { capacity: 0 },
    { capacity: 201 },
    { capacity: 1.2 },
    { unlimited: true },
    { seatRequirements: [any] },
    offline({ location: ' ' }),
    offline({ location: '地'.repeat(501) }),
    offline({ meeting: '说'.repeat(2001) }),
    offline({ capacity: 201 }),
    offline({ seatRequirements: [any] }),
    offline({ mode: 'SERIES' }),
    { kind: 'other' },
    { mode: 'BAD' }
  ];
  for (const patch of bad) await create(creator, patch, { status: 400 });
  assert.equal(await db.activity.count({ where: { creatorId: creator.account.id } }), 2);
  assert.equal((await seats(out.id)).length, 0);
});

test('月历按北京时间与日期相交。恰在次月零点结束只计上月，跨年项目两个窗口可见', async () => {
  const a = await create(other, { startsAt: clock('12-31', '22:00'), duration: 120 });
  const b = await create(other, { startsAt: clock('12-31', '23:30'), duration: 60 });
  const c = await create(other, { startsAt: year + 1 + '-01-01T00:00', duration: 15 });
  assert.equal(c.startsAt, year + '-12-31T16:00:00.000Z');
  assert.equal((await row(a.id)).endsAt.toISOString(), c.startsAt);
  const december = await list(null, { month: year + '-12' });
  assert.ok(Number.isSafeInteger(december.now));
  assert.deepEqual(ids(december.items), [a.id, b.id]);
  const january = await list(friend, { month: year + 1 + '-01' });
  assert.deepEqual(ids(january.items), [b.id, c.id]);
  const window = await list(null, { from: year + '-12-31', to: year + 1 + '-01-01' });
  assert.deepEqual(ids(window.items), [a.id, b.id, c.id]);
  for (const item of window.items) {
    assert.ok(!Object.hasOwn(item, 'registrationSeats') && !Object.hasOwn(item, 'creatorId'));
    assert.equal(item.mode, 'SINGLE');
  }
  assert.equal((await detail(null, b.id)).registrationSeats.length, 4);
});

test('首页只取仍开放的最近三场，取消和已截止活动留在月历。公开首页保留线下隐私', async () => {
  const day = toBeijingPicker(Date.now() + 86400000).slice(0, 10);
  const at = (time) => day + 'T' + time;
  const createOne = (patch) => create(other, patch);
  await createOne(offline({ startsAt: at('08:10') }));
  await createOne({ startsAt: at('08:50') });
  await createOne(offline({ startsAt: at('09:00'), registrationLeadMinutes: 40 }));
  const canceled = await createOne({ startsAt: at('09:05') });
  await db.activity.update({ where: { id: canceled.id }, data: { canceledAt: new Date() } });
  const secret = offline({ startsAt: at('09:10'), unlimited: true, capacity: null });
  const first = await createOne(secret);
  const second = await createOne(duty({ startsAt: at('09:20') }));
  const third = await createOne({ startsAt: at('09:30') });
  const fourth = await createOne({ startsAt: at('09:40') });
  const earliest = await upcoming(null);
  assert.equal(earliest.items.length, 3);
  const path = 'activities/upcoming';
  const registry = activityTime(path, iso(at('08:20')));
  const current = await get(null, path, {}, 200, registry);
  assert.deepEqual(ids(current.items), [first.id, second.id, third.id]);
  noPrivateData(current.items[0], secret, other);
  assert.ok(current.items.every((item) => !Object.hasOwn(item, 'registrationSeats')));
  assert.equal((await get(friend, path, {}, 200, registry)).items[0].location, secret.location);
  const all = await list(null, { from: day, to: day });
  assert.equal(all.items.length, 8);
  assert.ok(all.items.find((x) => x.id === canceled.id).canceled);
  assert.ok(all.items.some((x) => x.id === fourth.id));
});

test('同一天 20 场排序稳定，重复请求不多建也不占发布额度，第 30 场并发仅一份成功', async () => {
  const creator = await member(db);
  const options = { requestId: randomUUID() };
  const fields = { title: '第 1 场', startsAt: clock('10-21', '09:00') };
  const [original, replayed] = await Promise.all([
    create(creator, fields, options),
    create(creator, fields, options)
  ]);
  assert.deepEqual(original, replayed);
  await create(creator, { ...fields, title: '冒用旧请求号' }, { ...options, status: 409 });
  const activities = [original];
  for (let i = 1; i < 20; i++)
    activities.push(
      await create(creator, {
        title: '第 ' + (i + 1) + ' 场',
        startsAt: clock('10-21', i === 19 ? '22:30' : '10:00'),
        duration: 45
      })
    );
  const compare = (a, b) => a.startsAt.localeCompare(b.startsAt) || a.id.localeCompare(b.id);
  const expected = ids(activities.toSorted(compare));
  const day = year + '-10-21';
  const result = await list(null, { from: day, to: day });
  assert.equal(result.items.length, 20);
  assert.deepEqual(ids(result.items), expected);
  assert.deepEqual(ids((await list(friend, { month: year + '-10' })).items), expected);
  assert.equal(result.items.at(-1).title, '第 20 场');
  assert.equal((await detail(null, expected.at(-1))).title, '第 20 场');
  assert.ok(result.items.every((x) => !Object.hasOwn(x, 'registrationSeats')));
  for (let i = 0; i < 9; i++) await create(creator, { startsAt: clock('11-02'), title: '计次场次' + i });
  const final = await Promise.all(
    [0, 1].map((index) =>
      request('activities/create', {
        cookie: creator.cookie,
        body: { draft: draft({ startsAt: clock('11-04'), title: '最后余量' + index }) }
      })
    )
  );
  assert.deepEqual(final.map((r) => r.status).sort(), [200, 429]);
  assert.deepEqual(await create(creator, fields, options), original);
  await create(creator, fields, { status: 429 });
  assert.equal(await db.activity.count({ where: { creatorId: creator.account.id } }), 30);
  await create(admin, { startsAt: clock('11-05') });
});
