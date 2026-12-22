import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { member } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import { base, minute, mockBridge, clearBridge, bind } from '../fixtures/astra-qq.mjs';
import { announcing, publish, deliver, book, respond, denied } from '../fixtures/astra-qq-delivery.mjs';
import { activityDetail } from '../fixtures/astra-activities.mjs';

let isolated, db, owner, host, group;
const people = [];
before(async () => {
  mockBridge();
  isolated = await createAstraDatabase();
  db = isolated.db;
  owner = await member(db, { role: 'SUPER_ADMIN' });
  host = await member(db);
  group = await announcing(owner, base - 12 * minute);
  for (let i = 0; i < 24; i += 2) {
    const pair = await Promise.all([member(db), member(db)]);
    for (const actor of pair) {
      const at = base + (-10 + Math.floor(people.length / 8) * 2) * minute;
      people.push({ actor, ...(await bind(actor, group, at)) });
    }
  }
});
after(async () => {
  clearBridge();
  await isolated?.close();
});
const light = ['T', 'H', 'D1', 'D2'];
const full = ['MT', 'ST', 'H1', 'H2', 'D1', 'D2', 'D3', 'D4'];
const alliance = ['A', 'B', 'C'].flatMap((group) =>
  ['T', 'H1', 'H2', 'D1', 'D2', 'D3', 'D4', 'D5'].map((label) => group + '队 ' + label)
);

for (const [i, [composition, labels]] of [
  ['LIGHT', light],
  ['FULL', full],
  ['ALLIANCE', alliance]
].entries()) {
  test(
    composition + ' reports every canonical slot in the right party and maps the exact website ID',
    async () => {
      const at = base + i * 5 * minute;
      const event = await publish(host, at, { composition });
      const { code, text } = await deliver(db, group, event, at);
      const { registrationSeats } = await activityDetail(host, event.id);
      assert.equal(registrationSeats.length, labels.length);
      assert.ok(text.includes('报名 ' + code + ' ' + labels[0] + ' 骑士'));
      for (const [index, label] of labels.entries()) {
        const job = /T$/.test(label) ? '骑士' : /H[12]?$/.test(label) ? '白魔法师' : '武僧';
        const actor = people[index];
        const when = at + Math.floor(index / 8) * minute + index + 1;
        await respond(book(group, actor, code + ' ' + label + ' ' + job), when);
        const row = await db.registration.findFirstOrThrow({
          where: { accountId: actor.actor.account.id, activityId: event.id, endedAt: null }
        });
        assert.equal(row.seatId, registrationSeats[index].id);
        assert.equal(row.seatNumber, index + 1);
        assert.equal(row.job, job);
      }
      const count = await db.registration.count({ where: { activityId: event.id, endedAt: null } });
      assert.equal(count, labels.length);
    }
  );
}

test('no inference for ambiguous teams, repeated labels, unknown jobs or unsupported roles', async () => {
  const at = base + 20 * minute;
  const event = await publish(host, at, { composition: 'ALLIANCE' });
  const { code } = await deliver(db, group, event, at);
  for (const [i, payload] of [
    'T 骑士',
    'A T 骑士',
    '第四队 T 骑士',
    'A队 A队 T 骑士',
    'A队 T 黑骑 多余',
    'C队 MT 骑士',
    'D队 H1 学者',
    'B队 H 占星',
    'A队 D6 武僧',
    'C队 T 不知道'
  ].entries()) {
    await denied(book(group, people[i], code + ' ' + payload), at + i + 1);
  }
  assert.equal(await db.registration.count({ where: { activityId: event.id } }), 0);
});
