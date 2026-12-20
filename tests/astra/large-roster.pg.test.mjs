import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import { member } from '../_shared/astra-api.mjs';
import { confirmSeries, publishSeries } from '../fixtures/astra-series.mjs';
import { fillTwoHundred } from '../fixtures/astra-full-game.mjs';
import { preview, apply, restore } from '../fixtures/astra-lifecycle.mjs';
import { base, game, hour, settle } from '../fixtures/astra-scores.mjs';

test('成团后移除一人，再停用发起者时十期 1990 个剩余报名全部取消，通知和历史准确', async (t) => {
  const isolated = await createAstraDatabase();
  t.after(() => isolated.close());
  const { db } = isolated,
    owner = await member(db, { role: 'SUPER_ADMIN' }),
    host = await member(db);
  const series = await publishSeries(host, { capacity: 200, periodCount: 10 });
  const members = await fillTwoHundred(db, series);
  await confirmSeries(host, series);
  const old = await preview(owner, host, Date.now());
  assert.equal(old.hosted.length, 10);
  assert.equal(old.affected, 200);
  const exiting = await preview(owner, { account: members[199] }, Date.now());
  assert.equal(exiting.joined.length, 10);
  assert.equal(exiting.affected, 1);
  assert.ok(exiting.joined.every((r) => r.formed && r.seatNumber === 200));
  await apply(owner, exiting, Date.now());
  const current = await preview(owner, host, Date.now());
  assert.notEqual(old.fingerprint, current.fingerprint);
  assert.equal(current.affected, 199);
  assert.ok(current.hosted.every((r) => r.people.length === 199));
  await apply(owner, current, Date.now());
  assert.equal(await db.activity.count({ where: { cancelCause: 'DISABLED' } }), 10);
  assert.equal(await db.registration.count({ where: { endedAt: null } }), 0);
  assert.equal(await db.registration.count({ where: { exit: 'DISABLED' } }), 10);
  assert.equal(await db.registration.count({ where: { exit: 'CANCELED' } }), 1990);
  assert.equal(await db.notification.count({ where: { source: 'activity-canceled' } }), 1990);
  assert.equal(await db.notification.count({ where: { source: 'activity-disabled' } }), 10);
  const audit = await db.audit.findFirstOrThrow({
    where: { targetId: host.account.id, action: 'MEMBER_DISABLED' }
  });
  assert.equal(audit.before.impact.hosted.length, 10);
  assert.equal(audit.before.impact.hosted.at(-1).people.length, 199);
  await restore(owner, host, Date.now());
  assert.equal(await db.registration.count({ where: { endedAt: null } }), 0);
  assert.equal(await db.scoreEvent.count(), 0);
});

test('200 人未登记同时到期，重复执行仍然恰好结算 200 份，不重复发消息', async (t) => {
  const isolated = await createAstraDatabase();
  t.after(() => isolated.close());
  const { db } = isolated,
    host = await member(db);
  const event = await game(host, base, { capacity: 200 });
  await fillTwoHundred(db, event);
  await Promise.all([settle(event.id, base + hour), settle(event.id, base + hour + 1)]);
  assert.equal(await db.attendance.count({ where: { source: 'AUTO', status: 'ABSENT' } }), 200);
  assert.equal(await db.scoreEvent.count({ where: { delta: 2, kind: 'ABSENT' } }), 200);
  assert.equal(await db.standing.count({ where: { points: 2 } }), 200);
  assert.equal(await db.notification.count({ where: { source: 'score-change' } }), 200);
});
