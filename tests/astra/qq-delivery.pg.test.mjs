import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { toBeijingPicker } from '@artzoo/domain';
import { conflict } from '../../apps/web/server/astra/contract.ts';
import { member, request, dataOf } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import { activityTime, registerActivity } from '../fixtures/astra-activities.mjs';
import { finishAction } from '../fixtures/astra-scores.mjs';
import { seriesDraft } from '../fixtures/astra-series.mjs';
import {
  base,
  minute,
  hour,
  mockBridge,
  clearBridge,
  enabledGroup,
  createGroup,
  notify,
  toggle,
  bind,
  manage,
  synthetic,
  privateOnly
} from '../fixtures/astra-qq.mjs';
import {
  duty,
  announcing,
  publish,
  edit,
  queue,
  row,
  listing,
  claim,
  begin,
  ack,
  deliver,
  book,
  respond,
  denied,
  deliverRequest,
  handle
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

const group = () => announcing(owner);
const generation = async (g) => (await db.qqGroup.findUniqueOrThrow({ where: { id: g.id } })).generation;
const state = async (item) => (await row(db, item)).state;
const kinds = (items) => items.map((r) => r.kind).sort();
const all = ['PUBLISHED', 'REMIND_120', 'REMIND_60'];
const changed = ['CHANGED', 'REMIND_120', 'REMIND_60'];

test('仅开启通知的群同步入队，重试发布不重复投递，后开通知不补发。每群编号和任务只对应当前期次、版本与群代次', async () => {
  const g = await group(),
    peer = await group(),
    quiet = await enabledGroup(owner),
    paused = await createGroup(owner);
  const requestId = randomUUID(),
    start = base + 6 * hour;
  const submit = () => publish(host, base, {}, start, { requestId });
  const event = await submit();
  assert.deepEqual(await submit(), event);
  for (const selected of [g, peer]) {
    const items = await queue(db, selected, event);
    const ref = await listing(db, selected, event);
    assert.equal(ref.generation, await generation(selected));
    assert.deepEqual(kinds(items), all);
    assert.ok(
      items.every((i) => i.scheduleVersion === event.scheduleVersion && i.generation === ref.generation)
    );
    assert.ok(items.every((i) => i.state === 'PENDING' && i.fence === 0 && i.startedAt === null));
    const [first, early, late] = items;
    assert.deepEqual([first.dueAt.getTime(), first.expiresAt.getTime()], [base, base + 10 * minute]);
    for (const [item, offset] of [
      [early, 120],
      [late, 60]
    ]) {
      const due = start - offset * minute;
      assert.deepEqual([item.dueAt.getTime(), item.expiresAt.getTime()], [due, due + minute]);
    }
  }
  await notify(owner, quiet, true, base + 1);
  const opened = await toggle(owner, paused, true, base + 1);
  await notify(owner, opened, true, base + 2);
  for (const selected of [quiet, paused]) {
    assert.deepEqual(await queue(db, selected), []);
    assert.equal(await claim(selected, base + 3), null);
  }
});

test('创建事务最后中断时，活动、编号、发布消息、提醒和请求回执都回滚。同号重试只有一组任务', async () => {
  const g = await group(),
    path = 'activities/create',
    requestId = randomUUID(),
    start = base + 6 * hour;
  const api = activityTime(path, base)[path];
  let staged, id;
  const registry = {
    [path]: {
      ...api,
      async run(tx, ctx) {
        const event = await api.run(tx, ctx);
        id = event.id;
        const where = { activityId: id, groupId: g.id };
        staged = [await tx.qqListing.count({ where }), await tx.qqDelivery.count({ where })];
        conflict('模拟消息入队后提交失败');
      }
    }
  };
  await dataOf(
    await request(path, {
      cookie: host.cookie,
      registry,
      body: { draft: duty(start), requestId }
    }),
    409
  );
  assert.deepEqual(staged, [1, 3]);
  assert.equal(await db.activity.count({ where: { id } }), 0);
  assert.equal(await db.qqListing.count({ where: { activityId: id } }), 0);
  assert.equal(await db.qqDelivery.count({ where: { activityId: id } }), 0);
  assert.equal(await db.requestReceipt.count({ where: { requestId } }), 0);
  const saved = await publish(host, base + 1, {}, start, { requestId });
  assert.deepEqual(kinds(await queue(db, g, saved)), all);
  assert.equal(await db.requestReceipt.count({ where: { requestId } }), 1);
});

test('120 和 60 分钟提醒按创建时剩余时间判断，过点不补。临近开场的发布只保留至开场', async () => {
  const g = await group();
  for (const [remaining, expected] of [
    [120, all],
    [119, ['PUBLISHED', 'REMIND_60']],
    [60, ['PUBLISHED', 'REMIND_60']],
    [59, ['PUBLISHED']],
    [5, ['PUBLISHED']]
  ]) {
    const start = base + remaining * minute;
    const event = await publish(host, base, { kind: 'offline' }, start);
    const tasks = await queue(db, g, event);
    assert.deepEqual(kinds(tasks), expected);
    const posted = tasks.find((row) => row.kind === 'PUBLISHED');
    assert.equal(posted.expiresAt.getTime(), Math.min(base + 10 * minute, start));
    for (const item of tasks) assert.ok(item.dueAt.getTime() >= base && item.expiresAt > item.dueAt);
  }
});

test('长期活动仅首期有发布和提醒。提前领取为空，两次提醒沿用首期编号，精确引用提醒只报名首期', async () => {
  const g = await group(),
    actor = await member(db);
  const link = await bind(actor, g, base);
  const start = base + 6 * hour;
  const draft = seriesDraft({ kind: 'duty', startsAt: toBeijingPicker(start) });
  const event = await publish(host, base + 2, draft, start);
  assert.equal(event.ids.length, 3);
  assert.deepEqual(kinds(await queue(db, g, event)), all);
  for (const id of event.ids.slice(1)) {
    assert.equal((await queue(db, g, { id })).length, 0);
    assert.equal(await db.qqListing.count({ where: { groupId: g.id, activityId: id } }), 0);
  }
  const sent = await deliver(db, g, event, base + 3);
  for (const offset of [120, 60]) {
    const at = start - offset * minute;
    assert.equal(await claim(g, at - 1), null);
    const reminder = await deliver(db, g, event, at, 'REMIND_' + offset);
    assert.equal(reminder.code, sent.code);
    if (offset === 120) await respond(book(g, link, 'H 白魔', reminder.messageId), at + 1);
  }
  const rows = await db.registration.findMany({
    where: { accountId: actor.account.id, activityId: { in: event.ids } }
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].activityId, event.id);
  assert.equal(rows[0].seatNumber, 2);
  assert.equal(await claim(g, start), null);
});

test('改期淘汰旧版已领取和未领取项，旧持有人不能开始。取消再作废改期提醒，只留取消和已送达记录', async () => {
  const g = await group(),
    actor = await member(db),
    event = await publish(host);
  const link = await bind(actor, g, base);
  const first = await claim(g, base + 1);
  const next = await edit(host, event, base + 2, {}, base + 8 * hour);
  const records = (version) => queue(db, g, event, { scheduleVersion: version.scheduleVersion });
  const original = await records(event);
  assert.equal(original.length, 3);
  assert.ok(original.every((item) => item.state === 'VOID'));
  await begin(g, first, base + 3, 409);
  const replacement = await records(next);
  assert.deepEqual(kinds(replacement), changed);
  assert.deepEqual(
    replacement.map((r) => r.dueAt.getTime()),
    [base + 2, base + 6 * hour, base + 7 * hour]
  );
  assert.equal(replacement[0].expiresAt.getTime(), base + 2 + 10 * minute);
  const sent = await deliver(db, g, next, base + 4, 'CHANGED');
  const canceled = await finishAction(host, event.id, 'cancel', base + 5);
  assert.equal(await state(sent.item), 'SENT');
  assert.deepEqual(
    (await records(next)).map((r) => r.state),
    ['SENT', 'VOID', 'VOID']
  );
  const final = await records(canceled);
  assert.deepEqual(kinds(final), ['CANCELED']);
  assert.equal(final[0].dueAt.getTime(), base + 5);
  assert.equal(final[0].expiresAt.getTime(), base + 5 + 10 * minute);
  const cancel = await claim(g, base + 6);
  assert.equal(cancel.id, final[0].id);
  const shown = await begin(g, cancel, base + 7);
  assert.ok(shown.text.includes('取消'));
  const receipt = synthetic();
  await ack(g, cancel, base + 8, 'SENT', receipt);
  await denied(book(g, link, 'T 骑士', receipt), base + 9);
  await denied(book(g, link, sent.code + ' H 白魔'), base + 10);
  assert.equal(await claim(g, base + 7 * hour), null);
});

test('五个模板均有说明、格式和示例。线下实际通知不公开地址、集合提示、私人备注、报名成员与平台标识', async () => {
  const g = await group(),
    actor = await member(db);
  const privateFields = [synthetic(), synthetic(), synthetic(), synthetic()];
  const patch = {
    kind: 'offline',
    location: privateFields[0],
    meeting: privateFields[1],
    requirements: privateFields[2],
    agenda: [{ id: 'opening', minutesAfterStart: 0, description: privateFields[3] }]
  };
  const event = await publish(host, base, patch);
  await registerActivity(actor, event, undefined, undefined, { at: base + 1 });
  const preview = await manage(owner, base + 1);
  assert.deepEqual(preview.templates.map((t) => t.id).sort(), ['CANCELED', 'CHANGED', ...all]);
  for (const t of preview.templates) {
    for (const key of ['name', 'hint', 'pattern', 'example'])
      assert.ok(typeof t[key] === 'string' && t[key].trim().length > 0);
  }
  const output = await deliver(db, g, event, base + 2);
  privateOnly(
    [preview, output.text],
    ...privateFields,
    actor.account.name,
    actor.account.id,
    host.account.id,
    g.groupOpenId,
    event.id,
    output.item.clientId,
    output.item.id,
    output.messageId
  );
  const saved = await row(db, output.item);
  assert.ok(/^[a-f0-9]{64}$/.test(saved.messageHash));
  privateOnly(saved, output.messageId, g.groupOpenId, ...privateFields);
});

test('关群或关闭主动通知立即清掉排队和已领取项。已开始的发送可确认送达，重开也不补发', async () => {
  for (const off of [toggle, notify]) {
    const g = await group();
    const first = await publish(host);
    const started = await claim(g, base);
    await begin(g, started, base + 1);
    const second = await publish(host, base + 2);
    const claimed = await claim(g, base + 2);
    const disabled = await off(owner, g, false, base + 3);
    assert.equal(await state(started), 'DISPATCHING');
    assert.equal(await state(claimed), 'VOID');
    assert.ok((await queue(db, g, second)).every((r) => r.state === 'VOID'));
    await deliverRequest(g, 'claim', { clientId: randomUUID() }, base + 4, 403);
    await deliverRequest(g, 'begin', handle(claimed), base + 4, 403);
    await ack(g, started, base + 5, 'SENT', synthetic());
    assert.equal(await state(started), 'SENT');
    const enabled = off === toggle ? await toggle(owner, disabled, true, base + 6) : disabled;
    await notify(owner, enabled, true, base + 7);
    assert.equal(await claim(g, base + 8), null);
    assert.equal(await claim(g, base + 4 * hour), null);
    assert.deepEqual(
      (await queue(db, g, first)).map((item) => item.state),
      ['SENT', 'VOID', 'VOID']
    );
  }
});
