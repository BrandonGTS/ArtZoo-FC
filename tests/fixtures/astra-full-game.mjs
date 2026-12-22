import { randomBytes, randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';

// Synthetic participants have no usable credentials. Only the measured
// actions use authenticated sessions, not the preparation of the roster.
export async function fillTwoHundred(db, event) {
  const seats = await db.seat.findMany({ where: { activityId: event.id }, orderBy: { number: 'asc' } });
  assert.equal(seats.length, 200);
  const members = seats.map(({ number }) => ({
    id: randomUUID(),
    phoneHash: randomBytes(32).toString('hex'),
    phoneTail: '0000',
    passwordHash: randomBytes(32).toString('hex'),
    phoneCipher: randomBytes(32).toString('hex'),
    membership: 'MEMBER',
    region: '陆行鸟',
    world: '红玉海',
    name: '参团测试' + number
  }));
  await db.account.createMany({ data: members });
  await db.registration.createMany({
    data: seats.map((seat, i) => ({
      accountId: members[i].id,
      activityId: event.id,
      seatNumber: seat.number,
      seatId: seat.id
    }))
  });
  await db.activity.update({ where: { id: event.id }, data: { rosterVersion: 200 } });
  return members;
}
