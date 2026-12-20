import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { toBeijingPicker } from '@artzoo/domain';
import { member } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import { activityDraft, registerActivity } from '../fixtures/astra-activities.mjs';
import { confirmationOf, seriesDraft } from '../fixtures/astra-series.mjs';
import {
  base,
  minute,
  hour,
  day,
  getAt,
  writeAt,
  scores,
  fullGame,
  mark,
  settle,
  lateWithdraw,
  finishAction
} from '../fixtures/astra-scores.mjs';
import {
  preview,
  apply,
  confirmation,
  changeStatus,
  restore,
  activityRow,
  bookingRow,
  affectedNotices,
  history,
  privateReason,
  withoutFingerprint
} from '../fixtures/astra-lifecycle.mjs';

let isolated, db, owner, host;
before(async () => {
  isolated = await createAstraDatabase();
  db = isolated.db;
  owner = await member(db, { role: 'SUPER_ADMIN' });
  host = await member(db);
});
after(async () => isolated?.close());

const active = (activityId) =>
  db.registration.findMany({ where: { activityId, endedAt: null }, orderBy: { seatNumber: 'asc' } });
const actorId = (person) => person.account.id;
const ids = (rows) => rows.map((item) => item.id).sort();
const game = (id) => activityRow(db, id);
const booking = (entry) => bookingRow(db, entry.id);
const detail = (viewer, id, at) => getAt(viewer, 'activities/detail', { id }, at);
const roster = (row) => row.people.map((item) => item.id).sort();
async function launch(
  creator,
  people,
  start,
  { kind = 'social', album = false, series = false, formed = false, capacity = people.length } = {}
) {
  const at = Math.min(start, base) - 6 * hour;
  const make = series ? seriesDraft : activityDraft;
  const draft = make({ startsAt: toBeijingPicker(start), kind, duration: 60, capacity });
  const event = await writeAt(creator, 'activities/create', { draft, createAlbum: album }, at);
  const view = await detail(creator, event.id, at);
  const entries = [];
  for (const [i, person] of people.entries()) {
    const result = await registerActivity(person, view, kind === 'offline' ? undefined : i + 1, undefined, {
      at: at + 1
    });
    entries.push(result.registration);
  }
  if (formed) {
    const first = await detail(creator, event.id, at + 2);
    await writeAt(creator, 'activities/confirm', confirmationOf(first), at + 2);
  }
  return { event, entries };
}
function people(row, actors) {
  assert.deepEqual(roster(row), actors.map(actorId).sort());
  for (const person of actors)
    assert.deepEqual(
      row.people.find((p) => p.id === actorId(person)),
      { id: actorId(person), name: person.account.name }
    );
}
async function verifyNotices(expected, at = base) {
  const notices = await affectedNotices(
    db,
    expected.map(([id]) => id)
  );
  assert.equal(notices.length, expected.length);
  for (const [id, recipient, source] of expected) {
    const matching = notices.filter(
      (x) => x.subjectId === id && x.recipientId === actorId(recipient) && x.source === source
    );
    assert.equal(matching.length, 1);
    const row = matching[0];
    assert.equal(row.createdAt.getTime(), at);
    assert.equal(row.type, source === 'activity-disabled' ? '我的招募' : '我的报名');
    const view = await getAt(recipient, 'inbox/notice', { id: row.id }, at);
    assert.equal(view.target, 'activity');
    assert.equal(view.subjectId, id);
    assert.ok(!JSON.stringify(view).includes(privateReason));
    await getAt(owner, 'inbox/notice', { id: row.id }, at, 404);
  }
}

test('预览按活动逐一列出参与人，跨场人数只算一次。停用只通知在册成员和对方发起者，线下不虚构席位', async () => {
  const target = await member(db),
    other = await member(db),
    third = await member(db, { membership: 'FRIEND' });
  const own = await launch(target, [target, host, third], base + hour);
  const offline = await launch(target, [host], base + day, { kind: 'offline' });
  const joined = await launch(host, [third, target], base + hour);
  const guest = await launch(other, [target], base + 2 * day, { kind: 'offline' });
  const original = await booking(joined.entries[0]);
  const plan = await preview(owner, target);
  assert.deepEqual(ids(plan.hosted), [own.event.id, offline.event.id].sort());
  assert.deepEqual(ids(plan.joined), [guest.event.id, joined.event.id].sort());
  assert.equal(plan.affected, 3);
  assert.equal(plan.sessions, 1);
  const gameRow = plan.hosted.find((r) => r.id === own.event.id);
  people(gameRow, [host, third]);
  people(
    plan.hosted.find((r) => r.id === offline.event.id),
    [host]
  );
  const seat = plan.joined.find((r) => r.id === joined.event.id);
  const out = plan.joined.find((r) => r.id === guest.event.id);
  people(seat, [host]);
  people(out, [other]);
  assert.equal(seat.seatNumber, 2);
  assert.equal(seat.scene, 'GAME');
  assert.equal(out.scene, 'OFFLINE');
  assert.ok(!Object.hasOwn(out, 'seatNumber'));
  for (const item of [...plan.hosted, ...plan.joined]) {
    const row = await game(item.id);
    assert.equal(item.title, row.title);
    assert.equal(item.startsAt, row.startsAt.toISOString());
    assert.equal(item.endsAt, row.endsAt.toISOString());
    assert.equal(item.formed, false);
    assert.equal(item.started, false);
    assert.equal(item.reversed, 0);
  }
  const body = confirmation(plan);
  const first = await changeStatus(owner, body);
  assert.deepEqual(await changeStatus(owner, body, base + 1), first);
  for (const { event, entries } of [own, offline]) {
    const data = await game(event.id);
    assert.equal(data.cancelCause, 'DISABLED');
    assert.equal(data.canceledAt.getTime(), base);
    for (const entry of entries) {
      const ended = await booking(entry);
      assert.equal(ended.exit, 'CANCELED');
      assert.equal(ended.endedAt.getTime(), base);
      assert.equal(ended.version, entry.version + 1);
    }
  }
  for (const { event, entries } of [joined, guest]) {
    assert.equal((await game(event.id)).canceledAt, null);
    const record = await booking(entries.at(-1));
    assert.equal(record.exit, 'DISABLED');
    assert.equal(record.endedAt.getTime(), base);
    assert.equal(record.version, entries.at(-1).version + 1);
  }
  assert.deepEqual(await booking(joined.entries[0]), original);
  const expected = [
    [own.event.id, host, 'activity-canceled'],
    [own.event.id, third, 'activity-canceled'],
    [offline.event.id, host, 'activity-canceled'],
    [joined.event.id, host, 'activity-disabled'],
    [guest.event.id, other, 'activity-disabled']
  ];
  await verifyNotices(expected);
  const [change] = await history(owner, target);
  assert.deepEqual(change.before.impact, withoutFingerprint(plan));
  assert.equal(change.reason, privateReason);
  const fresh = await restore(owner, target);
  assert.equal((await scores(fresh, base + 2)).points, 0);
  assert.deepEqual(await active(own.event.id), []);
  assert.deepEqual(await active(joined.event.id), [original]);
  assert.equal((await game(own.event.id)).cancelCause, 'DISABLED');
  await verifyNotices(expected);
});

test('停用发起者和报名者各自冲回本次未结缺席，既有迟退和同场他人的结果保留，恢复与结算不重复撤分', async () => {
  const target = await member(db),
    guest = await member(db),
    other = await member(db);
  const start = base - 15 * minute;
  const own = await fullGame(target, [guest], start);
  const joined = await fullGame(host, [target, other], start);
  await lateWithdraw(host, guest, base - hour);
  await lateWithdraw(host, target, base - hour);
  await mark(target, own.event, own.registrations[0], 'ABSENT', start);
  await mark(host, joined.event, joined.registrations[0], 'ABSENT', start + 1);
  await mark(host, joined.event, joined.registrations[1], 'ABSENT', start + 2);
  const before = await booking(joined.registrations[1]);
  const plan = await preview(owner, target);
  assert.deepEqual(ids(plan.hosted), [own.event.id]);
  assert.deepEqual(ids(plan.joined), [joined.event.id]);
  for (const row of [...plan.joined, ...plan.hosted]) {
    assert.equal(row.started, true);
    assert.equal(row.reversed, 2);
  }
  for (const viewer of [target, guest]) assert.equal((await scores(viewer, base)).points, 3);
  await apply(owner, plan);
  assert.equal((await game(own.event.id)).cancelCause, 'DISABLED');
  assert.equal((await game(joined.event.id)).canceledAt, null);
  assert.deepEqual(await booking(joined.registrations[1]), before);
  for (const viewer of [target, guest]) {
    const accountId = actorId(viewer);
    const person = await db.standing.findUniqueOrThrow({ where: { accountId } });
    assert.equal(person.points, 1);
    assert.equal(person.restrictedSince, null);
    assert.equal(person.nextDecayAt, null);
    const changes = await db.scoreEvent.findMany({ where: { accountId }, orderBy: { seq: 'asc' } });
    assert.deepEqual(
      changes.map((x) => [x.kind, x.delta, x.revokedAt?.getTime() ?? null]),
      [
        ['WITHDRAW', 1, null],
        ['ABSENT', 2, base]
      ]
    );
  }
  const current = await scores(guest, base);
  assert.equal(current.revoked, 2);
  assert.equal(current.total, 3);
  assert.equal((await scores(other, base)).points, 2);
  const fresh = await restore(owner, target);
  await settle(own.event.id, own.end);
  await settle(joined.event.id, joined.end);
  assert.equal((await scores(fresh, joined.end)).points, 1);
  assert.equal((await scores(guest, joined.end)).points, 1);
  assert.equal((await scores(other, joined.end)).points, 2);
  assert.equal(
    await db.scoreEvent.count({ where: { activityId: { in: [own.event.id, joined.event.id] } } }),
    3
  );
  assert.equal(
    (await db.attendance.findUniqueOrThrow({ where: { registrationId: before.id } })).settledAt.getTime(),
    joined.end
  );
});

test('恰好开场已满员但尚未人工登记，停用一人后其余成员仍可正常登记并完成', async () => {
  const target = await member(db),
    other = await member(db);
  const { event, registrations, end } = await fullGame(host, [target, other], base);
  assert.equal((await game(event.id)).checkedAt, null);
  const plan = await preview(owner, target);
  assert.equal(plan.joined[0].started, true);
  await apply(owner, plan);
  const row = await game(event.id);
  assert.ok(row.checkedAt || row.continuedAt);
  assert.equal(row.canceledAt, null);
  await mark(host, event, registrations[1], 'PRESENT', base + 1);
  await settle(event.id, end);
  assert.equal((await game(event.id)).canceledAt, null);
  assert.equal((await scores(other, end)).completed, 1);
  assert.equal(await db.scoreEvent.count({ where: { registrationId: registrations[0].id } }), 0);
});

test('恰好结束的场次和已结算历史保持不变，既往独立退报和取消也不重复处理', async () => {
  const target = await member(db),
    guest = await member(db);
  const own = await fullGame(target, [guest], base - hour);
  const joined = await fullGame(host, [target], base - 2 * hour);
  const dropped = await fullGame(host, [target], base + 2 * hour);
  const canceled = await fullGame(target, [guest], base + 3 * hour);
  await finishAction(target, dropped.event.id, 'withdraw', base - 2 * hour);
  await finishAction(target, canceled.event.id, 'cancel', base - 2 * hour);
  await mark(target, own.event, own.registrations[0], 'ABSENT', own.start);
  await settle(joined.event.id, joined.end);
  const keys = [own, joined, dropped, canceled].map((x) => x.event.id);
  const state = () =>
    Promise.all([
      db.activity.findMany({ where: { id: { in: keys } }, orderBy: { id: 'asc' } }),
      db.registration.findMany({
        where: { activityId: { in: keys } },
        orderBy: { id: 'asc' },
        include: { attendance: true }
      }),
      db.scoreEvent.findMany({ where: { activityId: { in: keys } }, orderBy: { seq: 'asc' } }),
      affectedNotices(db, keys)
    ]);
  const prior = await state();
  const ending = await preview(owner, target, base - 1);
  assert.deepEqual(ids(ending.hosted), [own.event.id]);
  assert.equal(ending.hosted[0].reversed, 2);
  await changeStatus(owner, confirmation(ending), base, 409);
  const plan = await preview(owner, target, base);
  assert.deepEqual([plan.hosted, plan.joined, plan.affected], [[], [], 0]);
  await apply(owner, plan);
  assert.deepEqual(await state(), prior);
  await settle(own.event.id, base + 1);
  assert.equal((await scores(guest, base + 1)).points, 2);
  const fresh = await restore(owner, target, base + 2);
  assert.equal((await scores(fresh, base + 2)).points, 2);
  assert.equal((await booking(joined.registrations[0])).endedAt, null);
  assert.equal((await booking(dropped.registrations[0])).exit, 'WITHDRAWN');
  assert.equal((await game(canceled.event.id)).cancelCause, 'HOST');
});

test('停用撤销报名相册上传资格，恢复不重建旧报名；可按招募规则重新报名，仅新报名重新授权', async () => {
  const target = await member(db),
    guest = await member(db);
  const own = await launch(target, [guest], base + day, { album: true });
  const joined = await launch(host, [target, guest], base + day, { album: true });
  const album = (viewer, session, at) => getAt(viewer, 'albums/detail', { id: session.event.albumId }, at);
  const before = await album(target, joined, base);
  assert.ok(before.canUpload);
  const byTarget = await album(guest, own, base);
  assert.ok(byTarget.canUpload);
  const submit = (viewer, row, at, status) =>
    writeAt(
      viewer,
      'albums/upload',
      {
        id: row.id,
        version: row.version,
        photos: [{ name: '测试.png', url: '/api/astra/media/' + randomUUID() + '/preview' }]
      },
      at,
      status
    );
  await apply(owner, await preview(owner, target));
  await submit(target, before, base + 1, 401);
  await submit(guest, byTarget, base + 1, 403);
  assert.ok(!(await album(guest, own, base + 1)).canUpload);
  assert.ok((await album(guest, joined, base + 1)).canUpload);
  const fresh = await restore(owner, target, base + 2);
  assert.ok(!(await album(fresh, joined, base + 2)).canUpload);
  await submit(fresh, before, base + 2, 403);
  assert.equal((await booking(joined.entries[0])).exit, 'DISABLED');
  const detailNow = await detail(fresh, joined.event.id, base + 3);
  const result = await registerActivity(fresh, detailNow, 1, undefined, { at: base + 3 });
  assert.notEqual(result.registration.id, joined.entries[0].id);
  assert.equal((await booking(joined.entries[0])).exit, 'DISABLED');
  assert.ok((await album(fresh, joined, base + 4)).canUpload);
  assert.ok(!(await album(guest, own, base + 4)).canUpload);
  assert.equal((await game(own.event.id)).cancelCause, 'DISABLED');
});

test('已成团系列仅退出尚未结束的期次，保留首期、同队席位和期号，逐场协调而不开放自由补报', async () => {
  const target = await member(db),
    other = await member(db),
    replacement = await member(db);
  const { event } = await launch(host, [target, other], base - 2 * hour, { series: true, formed: true });
  const [first, ...future] = event.ids;
  const historic = await active(first);
  const original = await Promise.all(future.map(active));
  const plan = await preview(owner, target);
  assert.equal(plan.affected, 1);
  assert.deepEqual(
    plan.joined.map((x) => [x.id, x.periodNumber, x.formed, x.seatNumber]),
    future.map((id, i) => [id, i + 2, true, 1])
  );
  await apply(owner, plan);
  assert.deepEqual(await active(first), historic);
  await verifyNotices(future.map((id) => [id, host, 'activity-disabled']));
  assert.deepEqual(await affectedNotices(db, [first]), []);
  for (const notice of await affectedNotices(db, future)) {
    const view = await getAt(host, 'inbox/notice', { id: notice.id }, base);
    assert.match(view.text, /协调.*空位/);
  }
  const fresh = await restore(owner, target);
  for (const [i, id] of future.entries()) {
    const row = await game(id);
    assert.equal(row.periodNumber, i + 2);
    assert.equal(row.canceledAt, null);
    assert.deepEqual(await active(id), [original[i][1]]);
    assert.equal((await booking(original[i][0])).exit, 'DISABLED');
    const current = await detail(other, id, base + 2);
    assert.equal(current.confirmed, true);
    assert.equal(current.registration.seatNumber, 2);
    for (const actor of [fresh, replacement])
      await registerActivity(actor, current, 1, undefined, { at: base + 2, status: 409 });
  }
  const team = await db.activitySeries.findUniqueOrThrow({ where: { id: event.seriesId } });
  assert.ok(team.confirmedAt && !team.canceledAt);
  assert.equal((await scores(fresh, base + 2)).points, 0);
});

test('停用长期发起人时已成团的既往期次保留，未成团的未来系列同步结束，恢复不复建名单', async () => {
  const target = await member(db),
    guest = await member(db);
  const formed = await launch(target, [guest], base - 2 * hour, { series: true, formed: true });
  const unformed = await launch(target, [guest], base + day, { series: true, capacity: 2 });
  const [old, ...future] = formed.event.ids;
  const oldRow = await game(old);
  const rosterBefore = await active(old);
  const plan = await preview(owner, target);
  assert.deepEqual(ids(plan.hosted), [...future, ...unformed.event.ids].sort());
  assert.equal(plan.affected, 1);
  for (const item of plan.hosted) {
    assert.equal(item.formed, future.includes(item.id));
    assert.equal(item.periodNumber, (await game(item.id)).periodNumber);
  }
  await apply(owner, plan);
  assert.deepEqual(await game(old), oldRow);
  assert.deepEqual(await active(old), rosterBefore);
  const team = await db.activitySeries.findUniqueOrThrow({ where: { id: unformed.event.seriesId } });
  assert.equal(team.canceledAt.getTime(), base);
  assert.equal(team.confirmedAt, null);
  await verifyNotices([...future, unformed.event.id].map((id) => [id, guest, 'activity-canceled']));
  assert.deepEqual(await affectedNotices(db, [old, ...unformed.event.ids.slice(1)]), []);
  await restore(owner, target);
  for (const id of [...future, ...unformed.event.ids]) {
    const row = await game(id);
    assert.equal(row.cancelCause, 'DISABLED');
    assert.equal(row.canceledAt.getTime(), base);
    assert.deepEqual(await active(id), []);
  }
  assert.equal((await scores(guest, base + 1)).points, 0);
});
