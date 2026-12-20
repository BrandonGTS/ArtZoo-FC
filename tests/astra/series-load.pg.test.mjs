import { test } from 'node:test';
import { fillTwoHundred } from '../fixtures/astra-full-game.mjs';
import assert from 'node:assert/strict';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import { member } from '../_shared/astra-api.mjs';
import { confirmSeries, publishSeries } from '../fixtures/astra-series.mjs';
import { activityDetail } from '../fixtures/astra-activities.mjs';

test('200 人报名后确认 10 期，每期都有独立席位和报名，每位成员只收到一条成团通知', async (t) => {
  const isolated = await createAstraDatabase();
  t.after(() => isolated.close());
  const { db } = isolated;
  const host = await member(db);
  const event = await publishSeries(host, { capacity: 200, periodCount: 10 });
  const members = await fillTwoHundred(db, event);
  const confirmed = await confirmSeries(host, event);
  assert.equal(confirmed.rosterVersion, 201);
  const rows = await db.registration.findMany({
    where: { activityId: { in: event.ids }, endedAt: null },
    select: { id: true, activityId: true, seatId: true, seatNumber: true, accountId: true }
  });
  assert.equal(rows.length, 2000);
  assert.equal(new Set(rows.map((x) => x.seatId)).size, 2000);
  for (const id of event.ids) {
    const participants = rows.filter((r) => r.activityId === id);
    assert.equal(participants.length, 200);
    for (const r of participants) assert.equal(r.accountId, members[r.seatNumber - 1].id);
  }
  const messages = await db.notification.findMany({
    where: { source: 'activity-formed' },
    select: { recipientId: true, subjectId: true }
  });
  assert.equal(messages.length, 200);
  assert.ok(messages.every((n) => n.subjectId === event.id));
  assert.deepEqual(new Set(messages.map((n) => n.recipientId)), new Set(members.map((m) => m.id)));
  const last = await activityDetail(null, event.ids.at(-1));
  assert.equal(last.period.number, 10);
  assert.ok(last.registrationSeats.every((seat) => seat.occupied && !seat.member && !seat.id));
});
