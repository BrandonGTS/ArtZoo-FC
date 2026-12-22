import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { checkStart, transaction } from '@artzoo/db/astra';
import { toBeijingPicker } from '@artzoo/domain';
import { member } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import { registerActivity } from '../fixtures/astra-activities.mjs';
import { confirmationOf, seriesDraft, seriesEdit } from '../fixtures/astra-series.mjs';
import { apply, preview, privateReason } from '../fixtures/astra-lifecycle.mjs';
import {
  base,
  minute,
  hour,
  getAt,
  writeAt,
  mockBridge,
  clearBridge,
  bind,
  manage,
  enabledGroup,
  privateOnly,
  synthetic
} from '../fixtures/astra-qq.mjs';
import {
  announcing,
  publish,
  queue,
  row,
  claim,
  begin,
  ack,
  deliver,
  book,
  denied
} from '../fixtures/astra-qq-delivery.mjs';

let isolated, db, owner, people;
before(async () => {
  mockBridge();
  isolated = await createAstraDatabase();
  db = isolated.db;
  owner = await member(db, { role: 'SUPER_ADMIN' });
  people = [await member(db), await member(db), await member(db), await member(db)];
});
after(async () => {
  clearBridge();
  await isolated?.close();
});

const start = base + 6 * hour;
const afterFirst = start + 2 * hour;
const draft = () => seriesDraft({ kind: 'duty', startsAt: toBeijingPicker(start) });
const detail = (host, id, at) => getAt(host, 'activities/detail', { id }, at);
const tasks = (group, period, extra = {}) =>
  queue(db, group, period, { scheduleVersion: period.scheduleVersion, ...extra });
const kinds = (items) => items.map((r) => r.kind).sort();
const move = (period, patch = {}) =>
  seriesEdit(
    period,
    { startsAt: toBeijingPicker(Date.parse(period.startsAt) + hour), ...patch },
    { rescheduleAgreed: true, requestId: randomUUID() }
  );
async function formed(host) {
  const event = await publish(host, base, draft(), start);
  const first = await detail(host, event.id, base);
  const jobs = ['骑士', '白魔法师', '龙骑士', '武士'];
  for (const [i, person] of people.entries()) {
    await registerActivity(person, first, i + 1, jobs[i], { at: base + 1 });
  }
  const ready = await detail(host, event.id, base + 2);
  await writeAt(host, 'activities/confirm', confirmationOf(ready), base + 2);
  return Promise.all(event.ids.map((id) => detail(host, id, base + 3)));
}

test('成团后仅改第 2 期，直接送达一次。新编号和精确引用均不能开放后期报名，撤销这期不影响其他期', async () => {
  const host = await member(db);
  const guest = await member(db);
  const group = await announcing(owner);
  const quiet = await enabledGroup(owner);
  const [first, second, third] = await formed(host);
  const at = afterFirst;
  const link = await bind(guest, group, at - minute);
  const change = move(second);
  await writeAt(owner, 'activities/edit', change, at, 403);
  await writeAt(host, 'activities/edit', { ...change, rescheduleAgreed: false }, at, 400);
  assert.deepEqual(await queue(db, group, second), []);
  const saved = await writeAt(host, 'activities/edit', change, at);
  assert.deepEqual(await writeAt(host, 'activities/edit', change, at + 1), saved);
  const changes = await tasks(group, saved);
  assert.deepEqual(kinds(changes), ['CHANGED']);
  assert.equal(changes[0].expiresAt.getTime(), at + 10 * minute);
  const sent = await deliver(db, group, saved, at + 2, 'CHANGED');
  assert.match(sent.text, /第 2 期/);
  assert.ok(sent.text.includes(change.draft.startsAt.replace('T', ' ')));
  assert.doesNotMatch(sent.text, /报名 [0-9]{8}/);
  privateOnly(sent.text, second.id, host.account.id, second.requirements, guest.account.name);
  await denied(book(group, link, sent.code + ' T 骑士'), at + 3);
  await denied(book(group, link, 'H 白魔', sent.messageId), at + 4);
  assert.equal(
    await db.registration.count({ where: { activityId: second.id, accountId: guest.account.id } }),
    0
  );
  const current = await detail(host, second.id, at + 5);
  const body = { ...confirmationOf(current), agreed: true, expectedPoints: 0, requestId: randomUUID() };
  await writeAt(host, 'activities/cancel', { ...body, agreed: false }, at + 5, 400);
  const canceled = await writeAt(host, 'activities/cancel', body, at + 6);
  assert.deepEqual(await writeAt(host, 'activities/cancel', body, at + 7), canceled);
  const notices = await tasks(group, canceled);
  assert.deepEqual(kinds(notices), ['CANCELED']);
  assert.equal(notices[0].expiresAt.getTime(), at + 6 + 10 * minute);
  const item = await claim(group, at + 8);
  assert.equal(item.id, notices[0].id);
  const result = await begin(group, item, at + 8);
  assert.match(result.text, /取消.*第 2 期/);
  assert.doesNotMatch(result.text, /系列未结束|活动编号/);
  await ack(group, item, at + 9, 'UNKNOWN');
  const review = (await manage(owner, at + 10)).unknown.find((r) => r.id === item.id);
  assert.match(review.summary, /第 2 期/);
  assert.equal((await row(db, sent.item)).state, 'SENT');
  assert.equal(await claim(group, at + 11), null);
  assert.deepEqual(await queue(db, quiet, second), []);
  assert.deepEqual(await queue(db, group, third), []);
  for (const period of [first, third]) {
    const view = await detail(host, period.id, at + 11);
    assert.equal(view.canceled, false);
    assert.equal(view.scheduleVersion, period.scheduleVersion);
  }
});

test('改期兼改全系说明，旧投递与旧提醒失效，只通知所改期。首期保有新版本提醒，后期没有提醒', async () => {
  const host = await member(db);
  const group = await announcing(owner);
  const [first, second, third] = await formed(host);
  const old = await claim(group, base + 4);
  assert.equal((await row(db, old)).activityId, first.id);
  const privateText = synthetic();
  const saved = await writeAt(host, 'activities/edit', move(second, { requirements: privateText }), base + 5);
  await begin(group, old, base + 6, 409);
  assert.ok((await tasks(group, first)).every((r) => r.state === 'VOID'));
  const fresh = await detail(host, first.id, base + 7);
  assert.equal(fresh.scheduleVersion, first.scheduleVersion + 1);
  assert.deepEqual(kinds(await tasks(group, fresh)), ['REMIND_120', 'REMIND_60']);
  assert.deepEqual(kinds(await tasks(group, saved)), ['CHANGED']);
  assert.deepEqual(await queue(db, group, third), []);
  const sent = await deliver(db, group, saved, base + 8, 'CHANGED');
  privateOnly(sent.text, privateText);
  assert.equal(await claim(group, base + 9), null);
  for (const lead of [120, 60]) {
    const reminder = await deliver(db, group, fresh, start - lead * minute, 'REMIND_' + lead);
    assert.match(reminder.text, /第 1 期/);
    privateOnly(reminder.text, privateText);
  }
  const at = afterFirst;
  const current = await detail(host, second.id, at);
  const change = await writeAt(host, 'activities/edit', move(current), at);
  const held = await claim(group, at + 1);
  assert.equal(held.id, (await tasks(group, change))[0].id);
  const newer = await writeAt(host, 'activities/edit', move(await detail(host, second.id, at + 2)), at + 2);
  await begin(group, held, at + 3, 409);
  assert.equal((await row(db, held)).state, 'VOID');
  assert.deepEqual(kinds(await tasks(group, newer)), ['CHANGED']);
  assert.equal((await row(db, sent.item)).state, 'SENT');
});

test('首期已经结束，停用发起者合并其余期次的群取消，撤回各期待发任务，站内消息仍按期保留', async () => {
  const host = await member(db);
  const group = await announcing(owner);
  const [first, second, third] = await formed(host);
  const at = afterFirst;
  await writeAt(host, 'activities/edit', move(second), at);
  await writeAt(host, 'activities/edit', move(third), at + 1);
  const held = await claim(group, at + 2);
  const plan = await preview(owner, host, at + 3);
  assert.deepEqual(
    plan.hosted.map((r) => r.id),
    [second.id, third.id]
  );
  await apply(owner, plan, at + 4);
  const tasks = await queue(db, group);
  const announcements = tasks.filter((r) => r.kind === 'CANCELED');
  assert.equal(announcements.length, 1);
  assert.equal(announcements[0].activityId, second.id);
  await begin(group, held, at + 5, 409);
  assert.ok(tasks.every((r) => r.kind === 'CANCELED' || r.state === 'VOID'));
  const item = await claim(group, at + 6);
  assert.equal(item.id, announcements[0].id);
  const { text } = await begin(group, item, at + 6);
  assert.match(text, /系列未结束的全部期次/);
  assert.doesNotMatch(text, /停用|DISABLED|活动编号/);
  privateOnly(text, privateReason, host.account.id, host.account.name);
  await ack(group, item, at + 7, 'SENT', synthetic());
  assert.equal(await claim(group, at + 8), null);
  for (const period of [first, second, third]) {
    const notices = await db.notification.count({
      where: { source: 'activity-canceled', subjectId: period.id }
    });
    assert.equal(notices, period === first ? 0 : people.length);
  }
});

test('未成团不预发后续期次，未报满自动取消与停用发起者都只发一条系列群取消', async () => {
  for (const disabled of [false, true]) {
    const host = await member(db);
    const group = await announcing(owner);
    const event = await publish(host, base, draft(), start);
    const at = start - 30 * minute;
    if (disabled) {
      await apply(owner, await preview(owner, host, at), at);
    } else {
      for (let i = 0; i < 2; i++) {
        await transaction((tx) => checkStart(tx, event.id, new Date(at)));
      }
    }
    const tasks = await queue(db, group);
    assert.deepEqual(kinds(tasks), ['CANCELED', 'PUBLISHED', 'REMIND_120', 'REMIND_60']);
    assert.ok(tasks.every((r) => r.activityId === event.id));
    assert.ok(tasks.every((r) => r.kind === 'CANCELED' || r.state === 'VOID'));
    assert.equal(
      await db.qqListing.count({ where: { groupId: group.id, activityId: { in: event.ids.slice(1) } } }),
      0
    );
    const item = await claim(group, at + 1);
    const { text } = await begin(group, item, at + 2);
    assert.match(text, /系列未结束的全部期次/);
    assert.doesNotMatch(text, /停用|DISABLED|活动编号/);
    await ack(group, item, at + 3, 'SENT', synthetic());
    assert.equal(await claim(group, at + 4), null);
  }
});
