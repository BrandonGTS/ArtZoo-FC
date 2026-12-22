import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { lock, transaction } from '@artzoo/db/astra';
import { toBeijingPicker } from '@artzoo/domain';
import { calendarKey } from '../../apps/web/server/astra/activities/gate.ts';
import { conflict } from '../../apps/web/server/astra/contract.ts';
import { endpoints } from '../../apps/web/server/astra/routes.ts';
import { fingerprint } from '../../apps/web/server/astra/service.ts';
import { dataOf, member, request } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import {
  activityConfirmation as confirm,
  activityDetail as detail,
  activityDraft as draft,
  activityEffect as effect,
  activityPost as post,
  activityRead as read,
  activityWrite as write,
  publishActivity as create,
  registerActivity as register,
  registrationOf,
  scheduleOf
} from '../fixtures/astra-activities.mjs';

let isolated, db, host, friend, one, two, admin, owner;
before(async () => {
  isolated = await createAstraDatabase();
  db = isolated.db;
  host = await member(db);
  friend = await member(db, { membership: 'FRIEND' });
  one = await member(db);
  two = await member(db);
  admin = await member(db, { role: 'ADMIN' });
  owner = await member(db, { role: 'SUPER_ADMIN' });
});
after(async () => isolated?.close());
const row = (id) => db.activity.findUniqueOrThrow({ where: { id } });
const record = (id) => db.registration.findUniqueOrThrow({ where: { id } });
const active = (activityId) => db.registration.findMany({ where: { activityId, endedAt: null } });
const notices = (subjectId, source) =>
  db.notification.findMany({ where: { subjectId, source }, orderBy: { seq: 'asc' } });
const roster = (actor, id, page = 1, status = 200) => read(actor, 'roster', { id, page }, { status });
const at = (activity, minutes) => Date.parse(activity.startsAt) + minutes * 60000;
const fields = (event, registration) => ({ ...scheduleOf(event), ...registrationOf(registration) });
const move = (event, registration, seatId, job) => ({
  ...fields(event, registration),
  seatId,
  ...(job && { job })
});
const alter = (event, patch) => ({ ...scheduleOf(event), draft: draft(patch) });
const join = (event, seatId, job) => ({ ...scheduleOf(event), seatId, ...(job && { job }) });
const getSeats = async (event, viewer = friend) =>
  (await detail(viewer, event.id)).registrationSeats.map((s) => s.id);
const offline = { kind: 'offline', location: '模拟线下集合地点', meeting: '仅登录可见集合提示' };
const duty = { kind: 'duty', composition: 'LIGHT' };
const notice = async (actor, id) =>
  dataOf(await request('inbox/notice', { cookie: actor.cookie, query: { id } }));

async function oneWinner(responses) {
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409]);
  const index = responses.findIndex((r) => r.status === 200);
  return { index, result: await dataOf(responses[index]) };
}

// 真实事务占住日历锁。只有数据库确认本次请求正在等待该事务后，才让业务时钟跨过边界。
async function queued(actor, action, body, deadline) {
  const path = 'activities/' + action,
    api = endpoints[path];
  const ready = Promise.withResolvers();
  let now = deadline - 1,
    pending,
    blocked = false;
  const registry = {
    [path]: {
      ...api,
      async run(tx, ctx) {
        const [row] = await tx.$queryRaw`SELECT pg_backend_pid() AS pid`;
        ctx.clock = () => new Date(now);
        ctx.now = ctx.clock();
        ready.resolve(row.pid);
        return api.run(tx, ctx);
      }
    }
  };
  try {
    await transaction(async (holder) => {
      await lock(holder, calendarKey);
      pending = post(actor, action, body, { registry });
      const pid = await Promise.race([ready.promise, pending.then(() => null)]);
      assert.ok(pid, '受测请求未进入活动事务');
      const end = Date.now() + 4000;
      do {
        const [state] =
          await holder.$queryRaw`SELECT pg_backend_pid() = ANY(pg_blocking_pids(${pid}::integer)) AS waiting`;
        if (state.waiting) {
          blocked = true;
          break;
        }
        await delay(10);
      } while (Date.now() < end);
      now = deadline;
    });
  } finally {
    if (pending) await pending;
  }
  assert.ok(blocked, '未观察到本次请求等待日历锁');
  await dataOf(await pending, 409);
}

test('到达时尚未截止，真实等待锁后恰逢截止，不得补报名、换位或退出线下活动', async () => {
  const event = await create(host, { capacity: 3 });
  const [first, second] = await getSeats(event);
  const joined = await register(one, event, 1);
  const closing = at(event, -30);
  await queued(friend, 'register', join(event, second), closing);
  await queued(one, 'move', move(event, joined.registration, second), closing);
  const rows = await active(event.id);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].seatId, first);
  assert.equal(rows[0].version, joined.registration.version);
  assert.equal((await row(event.id)).rosterVersion, joined.rosterVersion);
  const outing = await create(host, { ...offline, registrationLeadMinutes: 60 });
  const entry = await register(friend, outing);
  const confirmation = await effect(friend, outing.id, 'withdraw');
  await queued(friend, 'withdraw', confirm(confirmation, 'withdraw'), at(outing, -60));
  assert.equal((await record(entry.registration.id)).endedAt, null);
  assert.equal((await notices(outing.id, 'activity-withdrawn')).length, 0);
  await write(one, 'withdraw', confirm(await effect(one, event.id, 'withdraw'), 'withdraw'), {
    at: closing,
    status: 409
  });
  const late = await effect(one, event.id, 'withdraw', { at: closing });
  assert.equal(late.points, 1);
  await write(one, 'withdraw', confirm(late, 'withdraw'), { at: closing });
  assert.equal((await active(event.id)).length, 0);
});

test('双账号抢一个席位只有一人成功，同人并发选两席也只占一席，重复请求只触达一次', async () => {
  const event = await create(host, { capacity: 4 });
  const [a, b, c, d] = await getSeats(event);
  const competitors = [friend, one];
  const race = await oneWinner(
    await Promise.all(competitors.map((actor) => post(actor, 'register', join(event, a))))
  );
  const winner = competitors[race.index],
    loser = competitors[1 - race.index];
  assert.equal(race.result.id, event.id);
  assert.equal(race.result.rosterVersion, 1);
  assert.equal(race.result.registration.seatNumber, 1);
  assert.equal(race.result.registration.version, 1);
  assert.equal((await record(race.result.registration.id)).accountId, winner.account.id);
  await write(winner, 'register', join(event, b), { status: 409 });
  assert.ok(!(await detail(loser, event.id)).registration);
  const selfRace = await oneWinner(
    await Promise.all([b, c].map((seat) => post(loser, 'register', join(event, seat))))
  );
  assert.equal(selfRace.result.registration.seatNumber, selfRace.index + 2);
  const input = { ...join(event, d), requestId: randomUUID() };
  const [first, replay] = await Promise.all([write(two, 'register', input), write(two, 'register', input)]);
  assert.deepEqual(first, replay);
  assert.equal(first.rosterVersion, 3);
  await write(two, 'register', { ...input, seatId: c }, { status: 409 });
  assert.equal((await active(event.id)).length, 3);
  const messages = await notices(event.id, 'activity-joined');
  assert.equal(messages.length, 3);
  assert.ok(messages.every((x) => x.recipientId === host.account.id && x.type === '我的招募'));
  const link = await notice(host, messages[0].id);
  assert.equal(link.target, 'activity');
  assert.equal(link.subjectId, event.id);
  const guest = await detail(null, event.id);
  assert.equal(guest.registeredCount, 3);
  assert.equal(guest.registrationSeats.filter((s) => s.occupied).length, 3);
  for (const key of [
    'creatorId',
    'registration',
    'registrationId',
    'wasRegistered',
    'withdrawn',
    'freeWithdrawal'
  ])
    assert.ok(!Object.hasOwn(guest, key));
  for (const seat of guest.registrationSeats)
    assert.ok(!Object.hasOwn(seat, 'member') && !Object.hasOwn(seat, 'id'));
  const body = JSON.stringify(guest);
  for (const actor of [one, friend, two])
    assert.ok(!body.includes(actor.account.id) && !body.includes(actor.account.name));
  assert.ok(!body.includes(first.registration.id));
  const logged = await detail(two, event.id);
  assert.equal(logged.registeredCount, 3);
  assert.deepEqual(logged.registration, first.registration);
  assert.equal(logged.registrationSeats[3].member.name, two.account.name);
  assert.equal(logged.registrationSeats[0].member.name, winner.account.name);
  await roster(null, event.id, 1, 401);
  const names = await roster(owner, event.id);
  assert.equal(names.total, 3);
  assert.deepEqual(
    names.items.map((x) => x.seatNumber),
    [1, selfRace.index + 2, 4]
  );
  assert.ok(names.items.every((x) => Object.keys(x).every((k) => ['name', 'seatNumber', 'job'].includes(k))));
});

test('副本按职业和职能校验，换位保留初次时间，原位换职业、越权与抢位失败都不动原席', async () => {
  const data = {
    ...duty,
    seatRequirements: [
      { kind: 'JOB', job: '骑士' },
      { kind: 'ROLE', role: 'HEALER' },
      { kind: 'ANY' },
      { kind: 'ANY' }
    ]
  };
  const event = await create(host, data);
  const [a, b, c, d] = await getSeats(event);
  for (const input of [
    join(event, a),
    join(event, a, '战士'),
    join(event, b, '骑士'),
    join(event, c, '无效职业')
  ])
    await write(friend, 'register', input, { status: 400 });
  const first = await register(friend, event, 1, '骑士');
  const second = await register(one, event, 2, '白魔法师');
  const initial = await record(first.registration.id);
  const same = await write(friend, 'move', move(event, first.registration, a, '骑士'));
  assert.deepEqual(same.registration, first.registration);
  assert.equal(same.rosterVersion, second.rosterVersion);
  await write(two, 'move', move(event, first.registration, c, '战士'), { status: 404 });
  await write(friend, 'move', move(event, first.registration, b, '白魔法师'), { status: 409 });
  const pending = [move(event, first.registration, c, '战士'), move(event, second.registration, c, '学者')];
  const actors = [friend, one],
    before = [first.registration, second.registration];
  const { index, result } = await oneWinner(
    await Promise.all(actors.map((actor, i) => post(actor, 'move', pending[i])))
  );
  const original = before[index],
    loser = before[1 - index];
  assert.equal(result.registration.id, original.id);
  assert.equal(result.registration.version, original.version + 1);
  assert.equal(result.registration.seatNumber, 3);
  assert.equal(result.registration.job, pending[index].job);
  assert.equal(result.rosterVersion, second.rosterVersion + 1);
  assert.deepEqual((await detail(actors[1 - index], event.id)).registration, loser);
  assert.equal((await record(first.registration.id)).registeredAt.getTime(), initial.registeredAt.getTime());
  await write(actors[index], 'move', move(event, result.registration, c, '骑士'), { status: 409 });
  await write(actors[index], 'move', move(event, original, d, '骑士'), { status: 409 });
  const retry = { ...move(event, result.registration, d, '骑士'), requestId: randomUUID() };
  const completed = await write(actors[index], 'move', retry);
  assert.deepEqual(await write(actors[index], 'move', retry), completed);
  assert.equal((await record(original.id)).seatId, d);
  assert.equal((await active(event.id)).length, 2);
  assert.equal((await notices(event.id)).length, 2);
  const publicView = await detail(null, event.id);
  assert.ok(!JSON.stringify(publicView.registrationSeats[3]).includes('骑士'));
  assert.equal((await detail(host, event.id)).registrationSeats[3].member.job, '骑士');
});

test('线下无席位和职业，最后一个名额并发不超额，报名回执与退出通知各一次，退出释放名额可重报', async () => {
  const event = await create(host, { ...offline, capacity: 1, registrationLeadMinutes: 20 });
  const body = scheduleOf(event);
  for (const patch of [{ seatId: randomUUID() }, { job: '骑士' }])
    await write(friend, 'register', { ...body, ...patch }, { status: 400 });
  const actors = [one, friend];
  const { index, result } = await oneWinner(
    await Promise.all(actors.map((actor) => post(actor, 'register', body)))
  );
  const winner = actors[index],
    loser = actors[1 - index];
  const reg = result.registration;
  assert.equal(reg.scene, 'OFFLINE');
  assert.ok(!Object.hasOwn(reg, 'seatNumber') && !Object.hasOwn(reg, 'job'));
  assert.equal((await record(reg.id)).seatId, null);
  await register(loser, event, undefined, undefined, { status: 409 });
  const entries = await roster(friend, event.id);
  assert.deepEqual(entries.items, [{ name: winner.account.name }]);
  const receipts = await notices(event.id, 'activity-enrolled');
  assert.equal(receipts.length, 1);
  assert.equal(receipts[0].recipientId, winner.account.id);
  assert.equal(receipts[0].type, '我的报名');
  assert.equal((await notice(winner, receipts[0].id)).target, 'activity');
  assert.equal((await notices(event.id, 'activity-joined')).length, 1);
  const preview = await effect(winner, event.id, 'withdraw');
  assert.equal(preview.points, 0);
  assert.equal(preview.registrationId, reg.id);
  assert.equal(preview.version, reg.version);
  const withdrawal = { ...confirm(preview, 'withdraw'), requestId: randomUUID() };
  await write(loser, 'withdraw', withdrawal, { status: 404 });
  await write(winner, 'withdraw', { ...withdrawal, expectedPoints: undefined }, { status: 400 });
  await write(winner, 'withdraw', { ...withdrawal, expectedPoints: 1 }, { status: 409 });
  const gone = await write(winner, 'withdraw', withdrawal);
  assert.deepEqual(await write(winner, 'withdraw', withdrawal), gone);
  const old = await record(reg.id);
  assert.ok(old.endedAt && old.exit === 'WITHDRAWN');
  const updated = await detail(winner, event.id);
  assert.equal(updated.registeredCount, 0);
  assert.ok(updated.wasRegistered && updated.withdrawn && !updated.registration);
  assert.equal((await notices(event.id, 'activity-withdrawn')).length, 1);
  const next = await register(winner, event);
  assert.notEqual(next.registration.id, reg.id);
  assert.equal((await active(event.id)).length, 1);
  assert.equal((await notices(event.id, 'activity-enrolled')).length, 2);
  await effect(loser, event.id, 'withdraw', { status: 404 });
  await effect(friend, event.id, 'cancel', { status: 403 });
});

test('拒绝客户端指定身份、跨场席位和错传职业，退出须以本人的最新有效报名和变更后版本确认', async () => {
  const first = await create(host),
    second = await create(host);
  const [a, b] = await getSeats(first),
    [foreign] = await getSeats(second);
  const body = join(first, a);
  await write(null, 'register', body, { status: 401 });
  await effect(null, first.id, 'withdraw', { status: 401 });
  for (const key of ['accountId', 'actorId', 'userId'])
    await write(friend, 'register', { ...body, [key]: one.account.id }, { status: 400 });
  await write(friend, 'register', { ...body, id: randomUUID() }, { status: 404 });
  await write(friend, 'register', { ...body, seatId: foreign }, { status: 400 });
  await write(friend, 'register', { ...body, job: '骑士' }, { status: 400 });
  await write(friend, 'register', scheduleOf(first), { status: 400 });
  await write(friend, 'register', { ...body, scheduleVersion: 2 }, { status: 409 });
  assert.equal((await active(first.id)).length, 0);
  const registered = await write(friend, 'register', body);
  const original = registered.registration;
  const old = confirm(await effect(friend, first.id, 'withdraw'), 'withdraw');
  await write(friend, 'move', move(first, original, foreign), { status: 400 });
  await write(friend, 'move', move(first, original, b, '骑士'), { status: 400 });
  const moved = await write(friend, 'move', move(first, original, b));
  await write(friend, 'withdraw', old, { status: 409 });
  await write(friend, 'withdraw', { ...old, id: second.id }, { status: 404 });
  assert.equal((await record(original.id)).seatId, b);
  const latest = confirm(await effect(friend, first.id, 'withdraw'), 'withdraw');
  assert.equal(latest.version, moved.registration.version);
  await write(friend, 'withdraw', latest, { at: at(first, 0), status: 409 });
  const lastInstant = at(first, 0) - 1;
  await write(friend, 'withdraw', latest, { at: lastInstant, status: 409 });
  const refreshed = await effect(friend, first.id, 'withdraw', { at: lastInstant });
  assert.equal(refreshed.points, 1);
  await write(friend, 'withdraw', confirm(refreshed, 'withdraw'), { at: lastInstant });
  assert.equal((await active(first.id)).length, 0);
});

test('发起者可为自己报名和退出，自己触发的招募及报名提醒不会重复发送', async () => {
  const event = await create(host, { capacity: 2 });
  const input = await register(host, event, 2);
  const mine = await detail(host, event.id);
  assert.ok(mine.owned);
  assert.equal(mine.registeredCount, 1);
  assert.equal(mine.registration.id, input.registration.id);
  assert.equal(mine.registrationSeats[1].member.name, host.account.name);
  await write(host, 'withdraw', confirm(await effect(host, event.id, 'withdraw'), 'withdraw'));
  assert.equal((await notices(event.id)).length, 0);
});

test('报名和换位共用个人限额，重复回执不重复计数，过期后恢复', async () => {
  const actor = await member(db);
  const event = await create(host);
  const [a, b] = await getSeats(event);
  const bucket = fingerprint('quota:activity-book:' + actor.account.id);
  await db.rateSample.createMany({ data: Array.from({ length: 119 }, () => ({ bucket })) });
  const first = { ...join(event, a), requestId: randomUUID() };
  const result = await write(actor, 'register', first);
  assert.deepEqual(await write(actor, 'register', first), result);
  const change = move(event, result.registration, b);
  await write(actor, 'move', change, { status: 429 });
  assert.equal((await record(result.registration.id)).seatId, a);
  await register(friend, event, 3);
  const sample = await db.rateSample.findFirstOrThrow({ where: { bucket }, select: { id: true } });
  await db.rateSample.update({
    where: { id: sample.id },
    data: { createdAt: new Date(Date.now() - 901000) }
  });
  await write(actor, 'move', change);
  assert.equal((await record(result.registration.id)).seatId, b);
});

test('报名写入、名单版本、通知和回执一同提交，故障后同号可重试', async () => {
  const event = await create(host, { ...offline, capacity: 1 });
  const body = { ...scheduleOf(event), requestId: randomUUID() };
  const path = 'activities/register',
    api = endpoints[path];
  let observed = false;
  const registry = {
    [path]: {
      ...api,
      async run(tx, ctx) {
        await api.run(tx, ctx);
        const registrations = await tx.registration.count({ where: { activityId: event.id } });
        const messages = await tx.notification.count({ where: { subjectId: event.id } });
        const activity = await tx.activity.findUniqueOrThrow({ where: { id: event.id } });
        observed = registrations === 1 && messages === 2 && activity.rosterVersion === 1;
        conflict();
      }
    }
  };
  await write(friend, 'register', body, { registry, status: 409 });
  assert.ok(observed);
  assert.equal((await active(event.id)).length, 0);
  assert.equal((await row(event.id)).rosterVersion, 0);
  assert.equal((await notices(event.id)).length, 0);
  assert.equal(await db.requestReceipt.count({ where: { requestId: body.requestId } }), 0);
  await write(friend, 'register', body);
  assert.equal((await active(event.id)).length, 1);
  assert.equal((await notices(event.id)).length, 2);
});

test('编辑不能撤掉已占席或改成不相容职业，也不能把线下上限降至已报名人数以下', async () => {
  const setup = draft({ ...duty, composition: 'CUSTOM', customCapacity: 3 });
  const event = await create(host, setup);
  const joined = await register(friend, event, 3, '骑士');
  const initial = await record(joined.registration.id);
  await write(host, 'edit', alter(event, { ...setup, customCapacity: 2 }), { status: 409 });
  const constraints = [{ kind: 'ANY' }, { kind: 'ANY' }, { kind: 'ROLE', role: 'HEALER' }];
  await write(host, 'edit', alter(event, { ...setup, seatRequirements: constraints }), { status: 409 });
  assert.equal((await row(event.id)).scheduleVersion, 1);
  assert.deepEqual(await record(initial.id), initial);
  constraints[2] = { kind: 'ROLE', role: 'TANK' };
  const edited = await write(host, 'edit', alter(event, { ...setup, seatRequirements: constraints }));
  const updated = await detail(friend, event.id);
  assert.equal(updated.scheduleVersion, edited.scheduleVersion);
  assert.equal(updated.registrationSeats[2].id, initial.seatId);
  assert.equal(updated.registrationSeats[2].member.job, '骑士');
  assert.deepEqual(updated.registration, joined.registration);
  assert.equal((await notices(event.id, 'activity-updated')).length, 0);
  const data = draft({ ...offline, capacity: 2 });
  const outing = await create(host, data);
  await register(friend, outing);
  await register(two, outing);
  await write(host, 'edit', alter(outing, { ...data, capacity: 1 }), { status: 409 });
  assert.equal((await row(outing.id)).capacity, 2);
  assert.equal((await active(outing.id)).length, 2);
});

test('单次游戏改期以原开场前四小时为界，仅改结束不免罚。改期时在册者可免罚，退后重报不继承', async () => {
  const setup = draft({ capacity: 3 });
  const event = await create(host, setup);
  const joined = await register(one, event, 1);
  const old = confirm(await effect(one, event.id, 'withdraw'), 'withdraw');
  const boundary = at(event, -240);
  const onlyEnd = { ...setup, duration: setup.duration + 10 };
  const extended = await write(host, 'edit', alter(event, onlyEnd), { at: boundary - 1000 });
  assert.equal((await record(joined.registration.id)).freeWithdrawal, false);
  assert.equal((await notices(event.id, 'activity-updated')).length, 1);
  await write(one, 'withdraw', old, { status: 409 });
  const later = { ...onlyEnd, startsAt: toBeijingPicker(at(event, 240)) };
  const update = { ...alter(extended, later), requestId: randomUUID() };
  await write(host, 'edit', update, { at: boundary + 1, status: 409 });
  const rescheduled = await write(host, 'edit', update, { at: boundary });
  assert.deepEqual(await write(host, 'edit', update, { at: boundary + 1 }), rescheduled);
  assert.equal((await notices(event.id, 'activity-updated')).length, 2);
  assert.ok((await record(joined.registration.id)).freeWithdrawal);
  assert.equal((await detail(one, event.id)).freeWithdrawal, true);
  const next = await register(two, rescheduled, 2, undefined, { at: boundary + 1000 });
  assert.equal((await record(next.registration.id)).freeWithdrawal, false);
  const fresh = await effect(one, event.id, 'withdraw', { at: boundary + 2000 });
  await write(one, 'withdraw', confirm(fresh, 'withdraw'), { at: boundary + 2000 });
  const rejoined = await register(one, rescheduled, 1, undefined, { at: boundary + 3000 });
  assert.notEqual(rejoined.registration.id, joined.registration.id);
  assert.equal((await record(rejoined.registration.id)).freeWithdrawal, false);
  assert.equal((await detail(one, event.id)).freeWithdrawal, false);
  const empty = await create(host, setup);
  const unchanged = await write(host, 'edit', alter(empty, later), { at: at(empty, -10) });
  assert.equal(unchanged.scheduleVersion, 2);
});
