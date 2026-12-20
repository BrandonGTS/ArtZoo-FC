import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { conflict } from '../../apps/web/server/astra/contract.ts';
import { dataOf, member, request } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import { activityTime, registerActivity, scheduleOf } from '../fixtures/astra-activities.mjs';
import { confirmSeries, publishSeries } from '../fixtures/astra-series.mjs';
import {
  base,
  hour,
  minute,
  day,
  week,
  fullGame,
  getAt,
  mark,
  records,
  scores,
  settle,
  writeAt,
  finishAction
} from '../fixtures/astra-scores.mjs';

let isolated, db, host, friend, helper, admin, owner;
before(async () => {
  isolated = await createAstraDatabase();
  db = isolated.db;
  host = await member(db);
  friend = await member(db, { membership: 'FRIEND' });
  helper = await member(db);
  admin = await member(db, { role: 'ADMIN' });
  owner = await member(db, { role: 'SUPER_ADMIN' });
});
after(async () => isolated?.close());
const path = 'activities/attendance';
const view = (actor, event, at) => getAt(actor, 'activities/detail', { id: event.id }, at);
const slots = async (actor, event, at) => (await view(actor, event, at)).attendanceSlots;
const attendance = (registrationId) => db.attendance.findUnique({ where: { registrationId } });
const events = (registrationId) =>
  db.scoreEvent.findMany({ where: { registrationId }, orderBy: { seq: 'asc' } });
const noticeCount = (actor) =>
  db.notification.count({ where: { recipientId: actor.account.id, source: 'score-change' } });
const command = (event, registration, status, version = 0) => ({
  ...scheduleOf(event),
  registrationId: registration.id,
  status,
  version
});

test('开场才显示出勤。发起人可看全队，报名者只看自己的槽位，游客与旁观者不见出勤或报名编号', async () => {
  const {
    event,
    registrations: [one, two],
    start,
    end
  } = await fullGame(host, [friend, helper], base);
  assert.equal(await slots(host, event, start - 1), undefined);
  await mark(host, event, one, 'PRESENT', start - 1, 0, 409);
  const team = await slots(host, event, start);
  assert.deepEqual(Object.keys(team), ['1', '2']);
  assert.equal(team[1].registrationId, one.id);
  assert.equal(team[2].registrationId, two.id);
  for (const entry of Object.values(team)) {
    assert.equal(entry.version, 0);
    assert.ok(entry.canMark && !entry.canAppeal && !entry.pending);
    for (const key of ['recordedAt', 'status', 'source']) assert.ok(!Object.hasOwn(entry, key));
  }
  for (const actor of [null, admin, owner]) {
    const page = await view(actor, event, start);
    assert.ok(!Object.hasOwn(page, 'attendanceSlots'));
    const body = JSON.stringify(page);
    assert.ok(!body.includes(one.id) && !body.includes(two.id));
  }
  const mine = await slots(friend, event, start);
  assert.deepEqual(Object.keys(mine), ['1']);
  assert.equal(mine[1].registrationId, one.id);
  assert.ok(!mine[1].canMark && !mine[1].canAppeal);
  assert.ok(!JSON.stringify(await view(friend, event, start)).includes(two.id));
  await mark(null, event, one, 'PRESENT', start, 0, 401);
  for (const actor of [friend, admin, owner]) await mark(actor, event, one, 'PRESENT', start, 0, 403);
  await mark(host, event, randomUUID(), 'PRESENT', start, 0, 404);
  await mark(host, event, one, 'UNKNOWN', start, 0, 400);
  const input = command(event, one, 'PRESENT');
  for (const key of ['actorId', 'accountId'])
    await writeAt(host, path, { ...input, [key]: helper.account.id }, start, 400);
  await writeAt(host, path, { ...input, expectedViewer: helper.account.id }, start, 409);
  await writeAt(host, path, { ...input, scheduleVersion: event.scheduleVersion + 1 }, start, 409);
  const result = await mark(host, event, one, 'PRESENT', start);
  assert.deepEqual(result, { id: event.id, registrationId: one.id, version: 1, status: 'PRESENT' });
  const saved = await attendance(one.id);
  assert.equal(saved.source, 'HOST');
  assert.equal(saved.recorderId, host.account.id);
  assert.equal(saved.recordedAt.getTime(), start);
  assert.equal(saved.settledAt, null);
  const last = await mark(host, event, two, 'PRESENT', end - 1);
  await mark(host, event, two, 'ABSENT', end, last.version, 409);
  assert.equal((await attendance(two.id)).recordedAt.getTime(), end - 1);
  const now = await slots(host, event, end);
  assert.ok(!now[1].canMark && !now[2].canMark);
  const beforeSettlement = await slots(friend, event, end);
  assert.ok(beforeSettlement[1].canAppeal);
  assert.equal(beforeSettlement[1].status, 'PRESENT');
  assert.equal(beforeSettlement[1].source, 'HOST');
  assert.equal(beforeSettlement[1].recordedAt, new Date(start).toISOString());
  assert.equal(beforeSettlement[1].deadline, new Date(end + week).toISOString());
  assert.equal((await events(one.id)).length, 0);
});

test('人工缺席即时加两点，同状态不再计分或改时间，更正冲销原记录，完成时保留名义减点即使余额为零', async () => {
  const person = await member(db);
  const {
    event,
    registrations: [entry],
    start,
    end
  } = await fullGame(host, [person], base);
  const input = { ...command(event, entry, 'ABSENT'), requestId: randomUUID() };
  const result = await writeAt(host, path, input, start);
  assert.deepEqual(await writeAt(host, path, input, start + 1), result);
  assert.deepEqual(await mark(host, event, entry, 'ABSENT', start + 2, result.version), result);
  const old = await attendance(entry.id);
  assert.equal(old.recordedAt.getTime(), start);
  assert.equal(old.version, 1);
  assert.equal((await scores(person, start + 2)).points, 2);
  assert.equal(await noticeCount(person), 1);
  const [original] = await events(entry.id);
  assert.equal(original.kind, 'ABSENT');
  assert.equal(original.delta, 2);
  assert.equal(original.occurredAt.getTime(), start);
  assert.equal(original.recordedAt.getTime(), start);
  await mark(host, event, entry, 'PRESENT', start + 3, 0, 409);
  const corrected = await mark(host, event, entry, 'PRESENT', start + 4, 1);
  assert.equal(corrected.version, 2);
  const updated = await attendance(entry.id);
  assert.equal(updated.source, 'HOST');
  assert.equal(updated.status, 'PRESENT');
  assert.equal(updated.recordedAt.getTime(), start + 4);
  const revoked = await events(entry.id);
  assert.equal(revoked.length, 1);
  assert.equal(revoked[0].id, original.id);
  assert.equal(revoked[0].version, original.version + 1);
  assert.equal(revoked[0].revokedAt.getTime(), start + 4);
  assert.equal((await scores(person, start + 5)).points, 0);
  await settle(event.id, end - 1);
  assert.equal((await attendance(entry.id)).settledAt, null);
  await Promise.all([settle(event.id, end), settle(event.id, end)]);
  const history = await events(entry.id);
  assert.equal(history.length, 2);
  assert.equal(history[1].kind, 'COMPLETE');
  assert.equal(history[1].delta, -1);
  assert.equal(history[1].occurredAt.getTime(), end);
  const summary = await scores(person, end);
  assert.equal(summary.points, 0);
  assert.equal(summary.total, 2);
  assert.equal(summary.revoked, 2);
  assert.equal(summary.completed, 1);
  assert.equal(summary.adjustment, 0);
  const items = (await records(person, end)).items;
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, 'ABSENT');
  assert.equal(items[0].id, original.id);
  assert.equal(items[0].revoked, true);
  assert.equal(items[0].version, history[0].version);
  assert.ok(!JSON.stringify(items).includes(host.account.name));
});

test('同版本争相登记到场和缺席只提交一份，原发起者降为亲友后不能继续更正', async () => {
  const creator = await member(db),
    person = await member(db);
  const {
    event,
    registrations: [entry]
  } = await fullGame(creator, [person], base);
  const choices = ['ABSENT', 'PRESENT'];
  const attempts = await Promise.all(
    choices.map((status) =>
      request(path, {
        cookie: creator.cookie,
        body: command(event, entry, status),
        registry: activityTime(path, base)
      })
    )
  );
  assert.deepEqual(attempts.map((r) => r.status).sort(), [200, 409]);
  const index = attempts.findIndex((r) => r.status === 200);
  const result = await dataOf(attempts[index]);
  assert.equal(result.status, choices[index]);
  assert.equal(result.version, 1);
  assert.equal((await attendance(entry.id)).status, result.status);
  assert.equal((await scores(person, base)).points, index === 0 ? 2 : 0);
  await db.account.update({ where: { id: creator.account.id }, data: { membership: 'FRIEND' } });
  await mark(creator, event, entry, choices[1 - index], base + 1, 1, 403);
  assert.equal((await attendance(entry.id)).version, 1);
});

test('延迟结算只补未登记者，人工缺席不重复，迟到的自动缺席以实登时刻起算申诉期', async () => {
  const people = [await member(db), await member(db), await member(db)];
  const {
    event,
    registrations: [present, absent, missed],
    start,
    end
  } = await fullGame(host, people, base);
  await mark(host, event, present, 'PRESENT', start);
  await mark(host, event, absent, 'ABSENT', start + minute);
  const waiting = (await slots(people[2], event, end))[3];
  assert.equal(waiting.version, 0);
  assert.ok(!waiting.status && !waiting.source && !waiting.canMark && !waiting.canAppeal);
  assert.equal(await attendance(missed.id), null);
  const late = end + day + 123;
  await settle(event.id, late);
  const stored = await attendance(missed.id);
  assert.equal(stored.status, 'ABSENT');
  assert.equal(stored.source, 'AUTO');
  assert.equal(stored.recorderId, null);
  assert.equal(stored.recordedAt.getTime(), late);
  assert.equal(stored.settledAt.getTime(), late);
  const [eventAuto] = await events(missed.id);
  assert.equal(eventAuto.kind, 'ABSENT');
  assert.equal(eventAuto.occurredAt.getTime(), end);
  assert.equal(eventAuto.recordedAt.getTime(), late);
  for (const [i, entry] of [present, absent, missed].entries()) {
    const saved = await attendance(entry.id);
    assert.equal(saved.settledAt.getTime(), late);
    assert.equal((await events(entry.id)).length, 1);
    assert.equal((await scores(people[i], late)).points, i === 0 ? 0 : 2);
    const slot = (await slots(people[i], event, late))[i + 1];
    assert.ok(slot.settled && slot.canAppeal && !slot.canMark);
    const deadline = (i === 2 ? late : end) + week;
    assert.equal(slot.deadline, new Date(deadline).toISOString());
    assert.ok((await slots(people[i], event, deadline - 1))[i + 1].canAppeal);
    assert.ok(!(await slots(people[i], event, deadline))[i + 1].canAppeal);
  }
  assert.equal((await attendance(absent.id)).source, 'HOST');
  assert.equal((await attendance(absent.id)).recordedAt.getTime(), start + minute);
  await settle(event.id, late + day);
  assert.deepEqual(await attendance(missed.id), stored);
  assert.equal(await noticeCount(people[2]), 1);
});

test('缺员未继续的游戏不允许登记，补跑开场检查自动取消且不记分。已确认继续则如常结算', async () => {
  const person = await member(db);
  const partial = await fullGame(host, [person], base, { capacity: 2 });
  const [entry] = partial.registrations;
  assert.equal(await slots(host, partial.event, base), undefined);
  await mark(host, partial.event, entry, 'ABSENT', base, 0, 409);
  await settle(partial.event.id, partial.end + hour);
  assert.ok((await view(null, partial.event, partial.end + hour)).canceled);
  assert.equal(await attendance(entry.id), null);
  assert.equal((await events(entry.id)).length, 0);
  assert.equal((await scores(person, partial.end + hour)).points, 0);
  const accepted = await fullGame(host, [person], base + 8 * hour, { capacity: 2 });
  const close = accepted.start - 30 * minute;
  const latest = await view(host, accepted.event, close);
  const continued = await writeAt(
    host,
    'activities/continue',
    { ...scheduleOf(latest), rosterVersion: latest.rosterVersion },
    close
  );
  const entries = await slots(host, continued, accepted.start);
  assert.deepEqual(Object.keys(entries), ['1']);
  await mark(host, continued, accepted.registrations[0], 'PRESENT', accepted.start);
  await settle(continued.id, accepted.end);
  assert.equal((await events(accepted.registrations[0].id))[0].kind, 'COMPLETE');
});

test('撤销和退出记录不能被用来登记，另一场的报名编号也无效。线下和长期不产生出勤分', async () => {
  const person = await member(db),
    another = await member(db);
  const first = await fullGame(host, [person], base);
  const [gone] = first.registrations;
  await finishAction(person, first.event.id, 'withdraw', base - 3 * hour);
  const next = await registerActivity(another, first.event, 1, undefined, { at: base - 2 * hour });
  await mark(host, first.event, gone, 'ABSENT', base, 0, 404);
  const other = await fullGame(host, [person], base + hour);
  await mark(host, other.event, next.registration, 'ABSENT', other.start, 0, 404);
  await finishAction(host, other.event.id, 'cancel', other.start - 5 * hour);
  const canceled = await view(host, other.event, other.start);
  assert.ok(canceled.canceled && !canceled.attendanceSlots);
  await mark(host, canceled, other.registrations[0], 'ABSENT', other.start, 0, 409);
  const outing = await fullGame(host, [person], base + day, { kind: 'offline' });
  assert.equal(await slots(person, outing.event, outing.start), undefined);
  await mark(host, outing.event, outing.registrations[0], 'ABSENT', outing.start, 0, 409);
  await settle(outing.event.id, outing.end);
  assert.equal((await events(outing.registrations[0].id)).length, 0);
  const team = await publishSeries(host, { capacity: 1 });
  await registerActivity(person, team, 1);
  await confirmSeries(host, team);
  for (const id of team.ids) {
    const item = await getAt(person, 'activities/detail', { id }, base);
    const start = Date.parse(item.startsAt);
    assert.ok(!item.attendanceSlots);
    await mark(host, item, item.registration, 'ABSENT', start, 0, 409);
    await settle(id, start + 2 * hour);
    assert.equal(await attendance(item.registration.id), null);
    assert.equal((await events(item.registration.id)).length, 0);
  }
});

test('登记中断时人工缺席、积分账本、站内消息与回执均不提交，同号重试只生效一次', async () => {
  const person = await member(db);
  const {
    event,
    registrations: [entry]
  } = await fullGame(host, [person], base);
  const body = { ...command(event, entry, 'ABSENT'), requestId: randomUUID() };
  const api = activityTime(path, base)[path];
  const accountId = person.account.id;
  let staged = false;
  const registry = {
    [path]: {
      ...api,
      async run(tx, ctx) {
        await api.run(tx, ctx);
        const saved = await tx.attendance.findUniqueOrThrow({ where: { registrationId: entry.id } });
        const value = await tx.standing.findUniqueOrThrow({ where: { accountId } });
        const notices = await tx.notification.count({
          where: { recipientId: accountId, source: 'score-change' }
        });
        staged = saved.status === 'ABSENT' && value.points === 2 && notices === 1;
        conflict();
      }
    }
  };
  await dataOf(await request(path, { cookie: host.cookie, body, registry }), 409);
  assert.ok(staged);
  assert.equal(await attendance(entry.id), null);
  assert.equal((await events(entry.id)).length, 0);
  assert.equal(await db.scoreChange.count({ where: { accountId } }), 0);
  assert.equal(await noticeCount(person), 0);
  assert.equal(await db.requestReceipt.count({ where: { requestId: body.requestId } }), 0);
  const result = await writeAt(host, path, body, base + 1);
  assert.deepEqual(await writeAt(host, path, body, base + 2), result);
  assert.equal((await events(entry.id)).length, 1);
  assert.equal(await noticeCount(person), 1);
});
