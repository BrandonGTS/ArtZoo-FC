import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { conflict } from '../../apps/web/server/astra/contract.ts';
import { dataOf, member, request } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import { activityTime } from '../fixtures/astra-activities.mjs';
import {
  base,
  day,
  hour,
  week,
  fullGame,
  getAt,
  lateCancel,
  lateWithdraw,
  mark,
  records,
  scores,
  settle,
  writeAt
} from '../fixtures/astra-scores.mjs';

let isolated, db, host, admin, owner, other;
before(async () => {
  isolated = await createAstraDatabase();
  db = isolated.db;
  host = await member(db, { role: 'ADMIN' });
  admin = await member(db, { role: 'ADMIN', membership: 'FRIEND' });
  owner = await member(db, { role: 'SUPER_ADMIN' });
  other = await member(db);
});
after(async () => isolated?.close());

const submit = (actor, body, at, status) => writeAt(actor, 'scores/appeal', body, at, status);
const penalty = (row, reason = '临时掉线，附后续说明') => ({
  kind: 'PENALTY',
  id: row.id,
  version: row.version,
  reason
});
const update = (row, requested = 'PRESENT') => ({
  kind: 'ATTENDANCE',
  id: row.id,
  version: 1,
  requested,
  reason: '请按团队记录核实'
});
const review = (actor, row, at, status) => getAt(actor, 'scores/review', { id: row.id }, at, status);
const queue = (actor, scope, at, status) => getAt(actor, 'scores/reviews', { scope }, at, status);
const decision = (r, approved = true) => ({
  id: r.id,
  version: r.version,
  reason: approved ? '资料已确认' : '还需要补充信息',
  approved,
  expectedPoints: r.points,
  expectedNext: approved ? r.next : r.points
});
const decide = (actor, body, at, status) => writeAt(actor, 'scores/decide', body, at, status);
const result = (id) => db.appeal.findUniqueOrThrow({ where: { id } });
const events = (registrationId) =>
  db.scoreEvent.findMany({ where: { registrationId }, orderBy: { seq: 'asc' } });
const notices = (subjectId) => db.notification.findMany({ where: { subjectId, source: 'appeal-result' } });
const raw = (actor, path, body, at) =>
  request(path, { cookie: actor.cookie, body, registry: activityTime(path, at) });
const identity = (person) => person.account.id;

test('迟退出仅本人可提，游客和越权读取返回拒绝。管理员不能审自己，裁决后结果只给本人，原退出不恢复', async () => {
  const applicant = await member(db, { role: 'ADMIN' });
  const event = await lateWithdraw(host, applicant, base);
  const [item] = (await records(applicant, base)).items;
  assert.equal(item.kind, 'WITHDRAW');
  assert.ok(item.canAppeal);
  const body = { ...penalty(item), requestId: randomUUID() };
  await submit(null, body, base, 401);
  await submit(other, body, base, 404);
  await submit(applicant, { ...body, accountId: identity(other) }, base, 400);
  await submit(applicant, { ...body, expectedViewer: identity(other) }, base, 409);
  for (const reason of ['  ', 'a'.repeat(1001), '说明\u200b'])
    await submit(applicant, { ...body, reason }, base, 400);
  await submit(applicant, { ...body, version: 9 }, base, 409);
  const row = await submit(applicant, body, base);
  assert.deepEqual(await submit(applicant, body, base + 1), row);
  await submit(applicant, penalty(item, '新请求'), base + 1, 409);
  assert.equal((await notices(row.id)).length, 0);
  await queue(other, 'admin', base, 403);
  await review(other, row, base, 404);
  for (const path of ['scores', 'scores/records', 'scores/reviews', 'scores/review'])
    await getAt(applicant, path, { id: row.id, scope: 'mine', expectedViewer: identity(other) }, base, 409);
  const mine = (await queue(applicant, 'mine', base)).items;
  assert.equal(mine.length, 1);
  assert.equal(mine[0].canDecide, false);
  assert.equal(mine[0].record.id, item.id);
  assert.equal((await queue(other, 'mine', base)).items.length, 0);
  const staff = (await queue(admin, 'admin', base)).items.find((e) => e.id === row.id);
  assert.equal(staff.memberName, applicant.account.name);
  assert.equal(staff.member, identity(applicant));
  assert.ok(staff.canDecide);
  assert.equal(staff.points, 1);
  assert.equal(staff.next, 0);
  const input = { ...decision(staff), requestId: randomUUID() };
  for (const person of [applicant, other]) await decide(person, input, base + 1, 403);
  await decide(admin, { ...input, version: 2 }, base + 1, 409);
  await decide(admin, { ...input, expectedNext: 1 }, base + 1, 409);
  await decide(admin, { ...input, approved: 1 }, base + 1, 400);
  for (const reason of ['', '理由'.repeat(501)]) await decide(admin, { ...input, reason }, base + 1, 400);
  const ok = await decide(admin, input, base + 2);
  assert.equal(ok.version, 2);
  assert.deepEqual(ok, await decide(admin, input, base + 3));
  await decide(owner, decision(staff, false), base + 3, 409);
  const approved = await review(applicant, row, base + 4);
  assert.equal(approved.appeal.status, 'APPROVED');
  assert.equal(approved.appeal.decisionReason, input.reason);
  assert.equal(approved.handler, admin.account.name);
  assert.equal(approved.notifiedAt, base + 2);
  assert.ok(!approved.canDecide && approved.record.revoked && !approved.record.canAppeal);
  assert.equal((await scores(applicant, base + 4)).points, 0);
  assert.equal(
    (await db.registration.findFirstOrThrow({ where: { activityId: event.id } })).exit,
    'WITHDRAWN'
  );
  const messages = await notices(row.id);
  assert.equal(messages.length, 1);
  const opened = await getAt(applicant, 'inbox/notice', { id: messages[0].id }, base + 5);
  assert.equal(opened.target, 'appeal');
  assert.equal(opened.subjectId, row.id);
  assert.equal(opened.text, '已撤销');
  assert.notEqual(opened.id, row.id);
  await getAt(other, 'inbox/notice', { id: messages[0].id }, base + 5, 404);
  const changes = await db.notification.findMany({
    where: { source: 'score-change', recipientId: identity(applicant) },
    orderBy: { seq: 'asc' }
  });
  assert.equal(changes.length, 2);
  assert.match((await getAt(applicant, 'inbox/notice', { id: changes[1].id }, base + 5)).text, /1 点 → 0 点/);
  await submit(applicant, penalty(approved.record), base + 7, 409);
});

test('迟取消驳回后同一截止期换理由重提一次，批准可在过期之后，保留两轮和原取消', async () => {
  const person = await member(db);
  const event = await lateCancel(person, base);
  const [item] = (await records(person, base)).items;
  const first = await submit(person, penalty(item), base + 1);
  const adminView = await review(owner, first, base + 1);
  await decide(owner, decision(adminView, false), base + 2);
  const denied = await review(person, first, base + 2);
  assert.equal(denied.appeal.status, 'REJECTED');
  assert.ok(denied.record.canAppeal);
  assert.equal((await scores(person, base + 3)).points, 2);
  await submit(person, penalty(item, ' ' + denied.appeal.reason + ' '), base + 4, 400);
  const alternate = penalty(item, '补充现场情况');
  await submit(person, alternate, base + week, 409);
  await submit(person, alternate, base + week + 1, 409);
  const retry = await submit(person, alternate, base + week - 1);
  const now = base + week + day;
  await decide(admin, decision(await review(admin, retry, now)), now);
  const history = (await queue(person, 'mine', now)).items;
  assert.deepEqual(
    history.map((a) => a.appeal.status),
    ['APPROVED', 'REJECTED']
  );
  assert.equal(history[1].record.appeal.status, 'APPROVED');
  assert.equal((await db.activity.findUniqueOrThrow({ where: { id: event.id } })).cancelCause, 'HOST');
  assert.equal((await scores(person, now)).points, 0);
  assert.equal((await notices(first.id)).length, 1);
  assert.equal((await notices(retry.id)).length, 1);
});

test('出勤申请须有结果且已结束，不能转走处罚申诉。原登记人回避，回放撤销缺席并按正常完成重新计分', async () => {
  const person = await member(db, { membership: 'FRIEND' });
  const {
    event,
    registrations: [r],
    start,
    end
  } = await fullGame(host, [person], base);
  const data = update(r);
  await submit(person, data, end, 409);
  await mark(host, event, r, 'ABSENT', start);
  await submit(person, data, end - 1, 409);
  await submit(other, data, end, 404);
  await submit(person, update(r, 'ABSENT'), end, 400);
  const [item] = (await records(person, end)).items;
  assert.equal(item.kind, 'ABSENT');
  assert.equal(item.canAppeal, true);
  await submit(person, penalty(item), end, 400);
  const row = await submit(person, data, end);
  assert.equal(
    (await db.attendance.findUniqueOrThrow({ where: { registrationId: r.id } })).settledAt.getTime(),
    end
  );
  const view = await review(host, row, end);
  assert.equal(view.canDecide, false);
  assert.equal(view.record.seat, 1);
  assert.equal(view.record.from, 'ABSENT');
  assert.equal(view.record.requested, 'PRESENT');
  await decide(host, decision(view), end, 403);
  const slots = (await getAt(person, 'activities/detail', { id: event.id }, end)).attendanceSlots;
  assert.ok(slots[1].pending && !slots[1].canAppeal);
  const hostSlots = (await getAt(host, 'activities/detail', { id: event.id }, end)).attendanceSlots;
  assert.ok(!hostSlots[1].pending && !hostSlots[1].deadline);
  await decide(admin, decision(await review(admin, row, end)), end + 1);
  const after = (await getAt(person, 'activities/detail', { id: event.id }, end + 2)).attendanceSlots[1];
  assert.equal(after.status, 'PRESENT');
  assert.equal(after.source, 'REVIEW');
  assert.ok(!after.canAppeal && !after.pending);
  const entries = await events(r.id);
  assert.equal(entries.length, 2);
  assert.ok(entries[0].revokedAt);
  assert.equal(entries[1].delta, -1);
  assert.equal(entries[1].occurredAt.getTime(), end);
  const s = await scores(person, end + 1);
  assert.equal(s.points, 0);
  assert.equal(s.completed, 1);
  await settle(event.id, end + 5);
  assert.equal((await events(r.id)).length, 2);
  await submit(person, { ...update(r, 'ABSENT'), version: after.version }, end + 4, 409);
});

test('自动缺席迟处理，从实际登记时起七天。驳回两次终止且不改变缺席或点数', async () => {
  const person = await member(db);
  const {
    event,
    registrations: [r],
    end
  } = await fullGame(host, [person], base);
  const at = end + week + hour;
  await settle(event.id, at);
  const record = (await records(person, at)).items[0];
  assert.equal(record.deadline, new Date(at + week).toISOString());
  const body = update(r);
  for (const moment of [at + week, at + week + 1]) await submit(person, body, moment, 409);
  const [a, b] = await Promise.all([
    raw(person, 'scores/appeal', body, at + week - 10),
    raw(person, 'scores/appeal', body, at + week - 10)
  ]);
  assert.deepEqual([a.status, b.status].sort(), [200, 409]);
  const row = await dataOf(a.status === 200 ? a : b);
  await decide(owner, decision(await review(owner, row, at + week - 9), false), at + week - 8);
  await submit(person, body, at + week - 7, 400);
  const second = await submit(person, { ...body, reason: '补充一条队伍记录' }, at + week - 6);
  await decide(admin, decision(await review(admin, second, at + week - 5), false), at + week - 4);
  await submit(person, { ...body, reason: '第三份现场记录' }, at + week - 1, 409);
  const s = await scores(person, at + week);
  assert.equal(s.points, 2);
  assert.equal(s.revoked, 0);
  const check = (await getAt(person, 'activities/detail', { id: event.id }, at + week - 1))
    .attendanceSlots[1];
  assert.equal(check.status, 'ABSENT');
  assert.ok(!check.canAppeal && !check.pending);
  const later = await member(db);
  const last = await fullGame(host, [later], base + day);
  await settle(last.event.id, last.end);
  await submit(later, update(last.registrations[0]), last.end + week - 1);
});

test('更正已到场为缺席，原完成在零点也留存。补算后续完成以及完整七天周期，预览与裁决一致', async () => {
  const person = await member(db);
  const first = await fullGame(host, [person], base);
  const next = await fullGame(host, [person], base + day);
  for (const game of [first, next]) {
    await mark(host, game.event, game.registrations[0], 'PRESENT', game.start);
    await settle(game.event.id, game.end);
  }
  const row = await submit(person, update(first.registrations[0], 'ABSENT'), next.end);
  const preview = await review(admin, row, next.end);
  assert.equal(preview.points, 0);
  assert.equal(preview.next, 1);
  await lateCancel(person, next.end + hour);
  await decide(admin, decision(preview), next.end + hour + 1, 409);
  const onset = next.end + hour;
  const restricted = await review(admin, row, onset + 1);
  assert.equal(restricted.points, 2);
  assert.equal(restricted.next, 3);
  await decide(admin, decision(restricted), onset + 2);
  const standing = await scores(person, onset + 2);
  assert.equal(standing.points, 3);
  assert.equal(standing.completed, 1);
  assert.ok(standing.restricted);
  assert.equal(Date.parse(standing.restrictedSince), onset);
  assert.equal(Date.parse(standing.releaseAt), onset + week);
  assert.equal((await scores(person, onset + week - 1)).points, 3);
  assert.equal((await scores(person, onset + week)).points, 2);
  const history = await events(first.registrations[0].id);
  assert.equal(history[0].delta, -1);
  assert.ok(history[0].revokedAt);
  assert.equal(history[1].delta, 2);
  const entry = await db.attendance.findUniqueOrThrow({
    where: { registrationId: first.registrations[0].id }
  });
  assert.equal(entry.status, 'ABSENT');
  assert.equal(entry.recorderId, identity(admin));
});

test('撤销早期迟取消时重算已衰减的历史，撤掉的是实际多算的一点。原审单处理后同号重放不会再冲销', async () => {
  const person = await member(db);
  await lateCancel(person, base);
  const initial = (await records(person, base)).items[0];
  await lateWithdraw(host, person, base + hour);
  const submitted = await submit(person, penalty(initial), base + day);
  const at = base + hour + week;
  const view = await review(owner, submitted, at);
  assert.equal(view.points, 2);
  assert.equal(view.next, 1);
  const body = decision(view);
  const [one, two] = await Promise.all([
    raw(owner, 'scores/decide', body, at),
    raw(admin, 'scores/decide', body, at)
  ]);
  assert.deepEqual([one.status, two.status].sort(), [200, 409]);
  const res = await result(view.id);
  assert.equal(res.pointsBefore, 2);
  assert.equal(res.pointsAfter, 1);
  const s = await scores(person, at);
  assert.equal(s.points, 1);
  assert.equal(s.adjustment, 0);
  assert.equal(s.revoked, 2);
  assert.equal((await notices(view.id)).length, 1);
  assert.equal(await db.audit.count({ where: { targetId: view.id, action: 'activity.appeal' } }), 1);
});

test('申请来源已变不能裁决。写入后强制失败也会恢复账本、出勤、审计、消息和可重试回执', async () => {
  const person = await member(db);
  const {
    event,
    registrations: [r],
    end
  } = await fullGame(host, [person], base);
  await settle(event.id, end);
  const row = await submit(person, update(r), end);
  const input = { ...decision(await review(owner, row, end)), requestId: randomUUID() };
  const where = { registrationId: r.id };
  await db.attendance.update({ where, data: { version: 2 } });
  await decide(owner, input, end + 1, 409);
  await db.attendance.update({ where, data: { version: 1 } });
  const path = 'scores/decide',
    api = activityTime(path, end + 2)[path];
  let observed = false;
  const registry = {
    [path]: {
      ...api,
      async run(tx, ctx) {
        await api.run(tx, ctx);
        const check = await tx.appeal.findUniqueOrThrow({ where: { id: row.id } });
        const audit = await tx.audit.count({ where: { targetId: row.id } });
        const sent = await tx.notification.count({ where: { subjectId: row.id } });
        const current = await tx.attendance.findUniqueOrThrow({ where });
        const entries = await tx.scoreEvent.count({ where });
        observed =
          check.status === 'APPROVED' &&
          audit === 1 &&
          sent === 1 &&
          current.status === 'PRESENT' &&
          entries === 2;
        conflict();
      }
    }
  };
  await dataOf(await request(path, { cookie: owner.cookie, body: input, registry }), 409);
  assert.ok(observed);
  assert.equal((await result(row.id)).status, 'PENDING');
  assert.equal((await db.attendance.findUniqueOrThrow({ where })).status, 'ABSENT');
  assert.equal((await events(r.id)).length, 1);
  assert.equal((await scores(person, end + 3)).points, 2);
  assert.equal(await db.audit.count({ where: { targetId: row.id } }), 0);
  assert.equal((await notices(row.id)).length, 0);
  assert.equal(await db.requestReceipt.count({ where: { requestId: input.requestId } }), 0);
  await decide(owner, input, end + 4);
  assert.equal((await notices(row.id)).length, 1);
  assert.equal((await scores(person, end + 4)).points, 0);
});
