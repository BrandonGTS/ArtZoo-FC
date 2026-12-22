import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { member } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import { activityPost, activityDetail, scheduleOf } from '../fixtures/astra-activities.mjs';
import { finishAction, fullGame, lateCancel, scores } from '../fixtures/astra-scores.mjs';
import {
  base,
  minute,
  hour,
  mockBridge,
  clearBridge,
  bind,
  unlink,
  synthetic,
  send,
  notify,
  toggle,
  privateOnly
} from '../fixtures/astra-qq.mjs';
import {
  announcing,
  publish,
  edit,
  listing,
  claim,
  begin,
  ack,
  deliver,
  book,
  respond,
  denied
} from '../fixtures/astra-qq-delivery.mjs';

let isolated, db, owner, host;
before(async () => {
  mockBridge();
  isolated = await createAstraDatabase();
  db = isolated.db;
  owner = await member(db, { role: 'SUPER_ADMIN' });
  host = await member(db);
});
after(async () => {
  clearBridge();
  await isolated?.close();
});

const group = () => announcing(owner, base - 3 * minute);
async function participant(g, options = {}) {
  const actor = await member(db, options);
  return { ...actor, ...(await bind(actor, g, base - 2 * minute)) };
}
const active = (event) => db.registration.findMany({ where: { activityId: event.id, endedAt: null } });
const joined = (event) =>
  db.notification.count({ where: { subjectId: event.id, source: 'activity-joined' } });
async function seat(event, actor, seatNumber, job) {
  const records = (await active(event)).filter((r) => r.accountId === actor.account.id);
  assert.equal(records.length, 1);
  const entry = records[0];
  assert.equal(entry.seatNumber, seatNumber);
  assert.equal(entry.job, job);
  const view = await activityDetail(actor, event.id);
  assert.equal(view.registration.id, entry.id);
  assert.equal(view.registration.version, entry.version);
  if (seatNumber !== null) assert.equal(view.registrationSeats[seatNumber - 1].id, entry.seatId);
  else assert.equal(entry.seatId, null);
  return entry;
}

test('排队、已领取和发送中都不能凭编号报名。确认送达后同一事件只报一次，重放不重复通知，不允许借报名换位', async () => {
  const g = await group(),
    actor = await participant(g, { membership: 'FRIEND' });
  const event = await publish(host);
  const { code } = await listing(db, g, event);
  const input = () => book(g, actor, code + ' T 骑士');
  await denied(input(), base + 1);
  const item = await claim(g, base + 2);
  await denied(input(), base + 3);
  const text = await begin(g, item, base + 4);
  assert.ok(text.text.includes(code));
  await denied(input(), base + 5);
  assert.equal((await active(event)).length, 0);
  const messageId = synthetic();
  await ack(g, item, base + 6, 'SENT', messageId);
  const at = base + minute + 10,
    eventInput = input();
  await respond(eventInput, at);
  await respond(eventInput, at + 1, 'BOOKED', true);
  const entry = await seat(event, actor, 1, '骑士');
  assert.equal(entry.registeredAt.getTime(), at);
  await denied(book(g, actor, code + ' H 白魔'), at + 2);
  assert.equal((await active(event)).length, 1);
  assert.equal(await joined(event), 1);
  assert.equal((await seat(event, actor, 1, '骑士')).version, entry.version);
  const records = await db.qqEvent.findMany({ where: { groupId: g.id } });
  privateOnly(
    [records, entry, await db.notification.findMany({ where: { subjectId: event.id } })],
    g.groupOpenId,
    actor.memberOpenId,
    messageId,
    eventInput.eventId,
    eventInput.text
  );
});

test('轻锐、满编、团队按队伍席位选人。支持大小写、职业简称与全名，引用和编号都在时须一致', async () => {
  const g = await group();
  const first = await participant(g),
    second = await participant(g);
  const cases = [
    ['LIGHT', 't 骑士', 1, '骑士', 'H 白魔', 2],
    ['FULL', 'MT 骑士', 1, '骑士', 'h1 白魔法师', 3],
    ['ALLIANCE', 'A队 T 骑士', 1, '骑士', 'B队 H1 白魔', 10]
  ];
  for (const [index, [composition, slot, n, job, healer, h]] of cases.entries()) {
    const at = base + index * 2 * minute;
    const event = await publish(host, at, { composition });
    const { code, messageId } = await deliver(db, g, event, at);
    await respond(book(g, first, code + ' ' + slot), at + 1);
    await respond(book(g, second, (index === 0 ? '' : code + ' ') + healer, messageId), at + 2);
    await seat(event, first, n, job);
    await seat(event, second, h, '白魔法师');
    assert.equal(await joined(event), 2);
  }
});

test('选位同时校验编制、实际职业要求和占用。聚会及自定义编制转回网站，不自动推断席位', async () => {
  const g = await group(),
    actor = await participant(g),
    other = await participant(g);
  const event = await publish(host, base, {
    seatRequirements: [
      { kind: 'JOB', job: '战士' },
      { kind: 'ROLE', role: 'HEALER' },
      { kind: 'ANY' },
      { kind: 'ANY' }
    ]
  });
  const { code } = await deliver(db, g, event);
  for (const [i, position] of ['T 骑士', 'H 骑士', 'B队 T 战士'].entries())
    await denied(book(g, actor, code + ' ' + position), base + 1 + i);
  assert.equal((await active(event)).length, 0);
  await respond(book(g, actor, code + ' T 战士'), base + 2 * minute);
  await seat(event, actor, 1, '战士');
  await denied(book(g, other, code + ' T 战士'), base + 2 * minute + 1);
  for (const [i, patch] of [{ kind: 'social' }, { composition: 'CUSTOM', customCapacity: 4 }].entries()) {
    const at = base + (4 + i) * minute;
    const unsupported = await publish(host, at, patch);
    const delivered = await deliver(db, g, unsupported, at);
    await denied(book(g, other, delivered.code + ' H 白魔'), at + 1);
    assert.equal((await active(unsupported)).length, 0);
  }
});

test('不猜最近通知。陌生引用、冲突引用、跨群引用、未绑定和已经解绑的身份均不受理', async () => {
  const g = await group(),
    other = await group(),
    actor = await participant(g);
  const peer = await bind(actor, other, base - minute, actor.memberOpenId);
  const first = await publish(host);
  const a = await deliver(db, g, first);
  const { messageId: otherMessage } = await deliver(db, other, first);
  const second = await publish(host, base + 1);
  const b = await deliver(db, g, second, base + 1);
  await denied(book(g, actor, 'T 骑士'), base + 2);
  await denied(book(g, actor, b.code + ' T 骑士', synthetic()), base + 3);
  await denied(book(g, actor, b.code + ' T 骑士', a.messageId), base + 4);
  await denied(book(other, peer, 'T 骑士', a.messageId), base + 5);
  await denied(book(g, { memberOpenId: synthetic() }, a.code + ' T 骑士'), base + 6);
  await unlink(actor, actor.binding, base + 7);
  await denied(book(g, actor, a.code + ' T 骑士'), base + 2 * minute);
  assert.deepEqual(await active(first), []);
  assert.deepEqual(await active(second), []);
  await respond(book(other, peer, 'H 白魔', otherMessage), base + 2 * minute + 1);
  await seat(first, actor, 2, '白魔法师');
});

test('三点时只限制游戏。线下凭编号或单独引用报名，不得夹带席位，截止前一毫秒仍有效，截止即拒绝', async () => {
  const actor = await member(db);
  const prior = await fullGame(host, [actor], base + hour);
  await lateCancel(actor, base - hour);
  await finishAction(actor, prior.event.id, 'withdraw', base);
  assert.equal((await scores(actor, base)).points, 3);
  const g = await group(),
    peer = await participant(g),
    late = await participant(g);
  const link = await bind(actor, g, base + 1);
  const game = await publish(host, base + 2);
  const sent = await deliver(db, g, game, base + 2);
  await denied(book(g, link, sent.code + ' T 骑士'), base + 3);
  assert.deepEqual(await active(game), []);
  const start = base + 4 * hour,
    deadline = start - hour;
  const event = await publish(
    host,
    base + 4,
    { kind: 'offline', registrationLeadMinutes: 60, capacity: 3 },
    start
  );
  const { code, messageId } = await deliver(db, g, event, base + 4);
  await denied(book(g, peer, code + ' H 白魔'), base + 5);
  await respond(book(g, link, code), base + 6);
  await respond(book(g, peer, '', messageId), deadline - 1);
  await denied(book(g, late, code), deadline);
  await seat(event, actor, null, null);
  const last = await seat(event, peer, null, null);
  assert.equal(last.registeredAt.getTime(), deadline - 1);
  assert.equal((await active(event)).length, 2);
  assert.equal(
    await db.notification.count({ where: { subjectId: event.id, source: 'activity-enrolled' } }),
    2
  );
});

test('改期后原编号和引用失效，新版本必须重新确认送达。关闭通知不撤销已送达的报名资格，取消活动则立即失效', async () => {
  const g = await group(),
    actor = await participant(g),
    peer = await participant(g);
  const event = await publish(host);
  const old = await deliver(db, g, event);
  const changed = await edit(host, event, base + 1, {}, base + 7 * hour);
  const latest = await listing(db, g, changed);
  assert.notEqual(latest.code, old.code);
  await denied(book(g, actor, latest.code + ' H 白魔'), base + 2);
  const next = await deliver(db, g, changed, base + 3, 'CHANGED');
  await denied(book(g, actor, old.code + ' H 白魔'), base + 4);
  await denied(book(g, actor, 'H 白魔', old.messageId), base + 5);
  await denied(book(g, peer, next.code + ' H 白魔', old.messageId), base + 6);
  assert.deepEqual(await active(event), []);
  await notify(owner, g, false, base + 7);
  await respond(book(g, actor, next.code + ' H 白魔', next.messageId), base + 2 * minute);
  await seat(changed, actor, 2, '白魔法师');
  await finishAction(host, event.id, 'cancel', base + 2 * minute + 1);
  await denied(book(g, peer, next.code + ' T 骑士'), base + 2 * minute + 2);
  assert.deepEqual(await active(event), []);
});

test('关群期间不接受新命令。重开保留账号绑定，旧代次的已送达通知不会再次开放报名', async () => {
  const g = await group(),
    actor = await participant(g);
  const event = await publish(host);
  const old = await deliver(db, g, event);
  const paused = await toggle(owner, g, false, base + 1);
  const input = book(g, actor, old.code + ' T 骑士');
  await send(input, base + 2, { status: 403 });
  const restored = await toggle(owner, paused, true, base + 3);
  await denied(input, base + 4);
  await denied(book(g, actor, 'T 骑士', old.messageId), base + 5);
  assert.deepEqual(await active(event), []);
  await notify(owner, restored, true, base + 6);
  const fresh = await publish(host, base + 7);
  const next = await deliver(db, g, fresh, base + 7);
  await respond(book(g, actor, next.code + ' T 骑士'), base + 8);
  await seat(fresh, actor, 1, '骑士');
});

test('网站与群并发争同一席位只有一人成功。另一个席位可继续报名，截止时不再接受', async () => {
  const g = await group(),
    first = await participant(g),
    second = await participant(g),
    web = await member(db);
  const event = await publish(host);
  const view = await activityDetail(web, event.id);
  const { code } = await deliver(db, g, event);
  const input = book(g, first, code + ' T 骑士');
  const [site, bot] = await Promise.all([
    activityPost(
      web,
      'register',
      { ...scheduleOf(event), seatId: view.registrationSeats[0].id, job: '骑士' },
      { at: base + 1 }
    ),
    send(input, base + 1)
  ]);
  assert.ok(
    (site.status === 200 && bot.code === 'BOOK_REJECTED') || (site.status === 409 && bot.code === 'BOOKED')
  );
  await seat(event, site.status === 200 ? web : first, 1, '骑士');
  assert.equal((await active(event)).length, 1);
  assert.equal(await joined(event), 1);
  await respond(input, base + 2, bot.code, true);
  const closes = Date.parse(event.startsAt) - 30 * minute;
  await respond(book(g, second, code + ' H 白魔'), closes - 1);
  await seat(event, second, 2, '白魔法师');
  const third = await participant(g);
  await denied(book(g, third, code + ' D1 武士'), closes);
  assert.equal((await active(event)).length, 2);
  assert.equal(await joined(event), 2);
});
