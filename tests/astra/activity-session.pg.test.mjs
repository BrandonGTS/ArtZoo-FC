import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { member, request, dataOf } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import {
  activityDetail,
  activityWrite,
  publishActivity,
  scheduleOf,
  registerActivity
} from '../fixtures/astra-activities.mjs';

test('换号后的旧页面和过期会话拿不到同号报名回执，不能在新账号名下报名', async (t) => {
  const isolated = await createAstraDatabase();
  t.after(() => isolated.close());
  const { db } = isolated;
  const host = await member(db);
  const original = await member(db);
  const next = await member(db, { membership: 'FRIEND' });
  const event = await publishActivity(host, { capacity: 2 });
  const { registrationSeats } = await activityDetail(original, event.id);
  const body = {
    ...scheduleOf(event),
    expectedViewer: original.account.id,
    seatId: registrationSeats[0].id,
    requestId: randomUUID()
  };
  const changed = await activityWrite(next, 'register', body, { status: 409 });
  assert.equal(changed.code, 'SESSION_CHANGED');
  assert.equal(await db.registration.count(), 0);
  await activityWrite(original, 'register', body);
  assert.equal(await db.registration.count(), 1);
  await db.session.updateMany({
    where: { accountId: original.account.id },
    data: { createdAt: new Date(Date.now() - 60000), expiresAt: new Date(Date.now() - 1000) }
  });
  await activityWrite(original, 'register', body, { status: 401 });
  await activityWrite(next, 'register', body, { status: 409 });
  const guest = await activityDetail(original, event.id);
  assert.equal(guest.registrationSeats[0].occupied, true);
  assert.equal(guest.registrationSeats[0].member, undefined);
  assert.equal(guest.registration, undefined);
  const active = await db.registration.findMany({ select: { accountId: true } });
  assert.deepEqual(active, [{ accountId: original.account.id }]);
});

test('近期招募跳过已满和已取消场次，游客及两名用户都按当前资格读详情', async (t) => {
  const isolated = await createAstraDatabase();
  t.after(() => isolated.close());
  const { db } = isolated;
  const host = await member(db),
    actor = await member(db);
  const items = [];
  for (let i = 0; i < 5; i++) {
    const startsAt = new Date(Date.now() + 3 * 86400000 + i * 60000).toISOString().slice(0, 16);
    items.push(await publishActivity(host, { startsAt, capacity: 1 }));
  }
  await registerActivity(actor, items[0], 1);
  await db.activity.update({ where: { id: items[1].id }, data: { canceledAt: new Date() } });
  for (const viewer of [undefined, host, actor]) {
    const visible = await dataOf(await request('activities/upcoming', { cookie: viewer?.cookie }));
    assert.deepEqual(
      visible.items.map((row) => row.id),
      items.slice(2).map((row) => row.id)
    );
    const detail = await activityDetail(viewer, items[0].id);
    assert.equal(detail.registeredCount, 1);
    assert.equal(detail.registrationSeats[0].member?.name, viewer ? actor.account.name : undefined);
    assert.equal(detail.registration?.seatNumber, viewer === actor ? 1 : undefined);
  }
});

test('换到别的成员时，未参与活动不出现，报名后只有报名关系，管理员不能代管', async (t) => {
  const isolated = await createAstraDatabase();
  t.after(() => isolated.close());
  const { db } = isolated;
  const creator = await member(db),
    reader = await member(db, { role: 'ADMIN' });
  const event = await publishActivity(creator);
  const list = async (category) =>
    dataOf(
      await request('activities/mine', { cookie: reader.cookie, query: { category, period: 'current' } })
    );
  assert.equal((await list('全部')).total, 0);
  await registerActivity(reader, event, 1);
  assert.equal((await list('我发起的')).total, 0);
  const joined = await list('我报名的');
  assert.equal(joined.total, 1);
  assert.equal(joined.items[0].owned, false);
  assert.equal(joined.items[0].creatorId, creator.account.id);
  assert.equal(joined.items[0].registration.seatNumber, 1);
  await activityWrite(
    reader,
    'cancel',
    { ...scheduleOf(event), rosterVersion: 1, expectedPoints: null },
    { status: 403 }
  );
});
