import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { drawLottery } from '@artzoo/db/astra';
import { maintenance, runMaintenance } from '../../apps/worker/src/maintenance.ts';
import { member } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import { base, day, writeAt } from '../fixtures/astra-lotteries.mjs';
import {
  accountId,
  draw,
  deliver,
  current,
  tickets,
  summary,
  notices,
  deliveries,
  openDraw,
  snapshot
} from '../fixtures/astra-draw.mjs';

let isolated, db, creator;
before(async () => {
  isolated = await createAstraDatabase();
  db = isolated.db;
  creator = await member(db);
});
after(async () => isolated?.close());
const all = ['lottery', 'lotteryNotices'];
function sweep(at, steps = all, source = db, report) {
  const tasks = Object.fromEntries(steps.map((key) => [key, maintenance[key]]));
  return runMaintenance(source, new AbortController().signal, new Date(at), tasks, report);
}

test('两轮真实任务并行，计划时刻不提前开奖，首个可用时刻只产生一份结果和每人一次提醒', async () => {
  const at = base + day;
  const people = [await member(db), await member(db), creator];
  const event = await openDraw(creator, people, at);
  assert.deepEqual(await sweep(at), []);
  assert.equal(await summary(db, event), null);
  assert.deepEqual(await Promise.all([sweep(at + 1), sweep(at + 1)]), [[], []]);
  const saved = await snapshot(db, event);
  assert.equal(saved.event.state, 'DRAWN');
  assert.equal(saved.event.revision, event.revision + 1);
  assert.equal(saved.result.processedAt.getTime(), at + 1);
  assert.equal(saved.result.awarded, 1);
  assert.equal(saved.tickets.length, 3);
  assert.equal(saved.deliveries.length, 3);
  assert.ok(saved.deliveries.every((item) => item.sentAt.getTime() === at + 1 && !item.skippedAt));
  assert.deepEqual(saved.notices.map((item) => item.recipientId).sort(), people.map(accountId).sort());
  assert.deepEqual(await sweep(at + day), []);
  assert.deepEqual(await snapshot(db, event), saved);
});

test('开奖事务末尾中断，已生成的结果、资格券和提醒意图整体回滚。重新处理后只补投递，无需再次开奖', async () => {
  const at = base + 2 * day;
  const people = [await member(db), await member(db)];
  const event = await openDraw(creator, people, at);
  const before = await snapshot(db, event);
  let staged;
  await assert.rejects(
    db.$transaction(async (tx) => {
      await drawLottery(tx, event.id, new Date(at + 1));
      staged = await snapshot(tx, event);
      throw new Error('模拟开奖写入完成后中断');
    }),
    /模拟开奖写入完成后中断/
  );
  assert.equal(staged.event.state, 'DRAWN');
  assert.equal(staged.result.participants, 2);
  assert.equal(staged.tickets.length, 2);
  assert.equal(staged.deliveries.length, 2);
  assert.equal(staged.notices.length, 0);
  assert.deepEqual(await snapshot(db, event), before);
  assert.deepEqual(await sweep(at + 2, ['lottery']), []);
  const resumed = await snapshot(db, event);
  assert.equal(resumed.result.processedAt.getTime(), at + 2);
  assert.equal(resumed.notices.length, 0);
  assert.equal(resumed.deliveries.length, 2);
  assert.ok(resumed.deliveries.every((row) => !row.sentAt && !row.skippedAt));
  assert.deepEqual(await sweep(at + 3, ['lotteryNotices']), []);
  const complete = await snapshot(db, event);
  assert.deepEqual(complete.result, resumed.result);
  assert.deepEqual(complete.tickets, resumed.tickets);
  assert.equal(complete.notices.length, 2);
  assert.ok(complete.deliveries.every((row) => row.sentAt.getTime() === at + 3));
});

test('通知已写入后故障不影响其他场次，失败场不重复开奖，重试与并发轮询都不能重复发或复活已删除消息', async () => {
  const at = base + 3 * day;
  const actor = await member(db),
    other = await member(db);
  const failed = await openDraw(creator, [actor, other], at);
  const healthy = await openDraw(creator, [other], at);
  await draw(db, failed, at + 1);
  await draw(db, healthy, at + 1);
  const prior = await snapshot(db, failed);
  const errors = [];
  let staged;
  const injected = {
    lottery: db.lottery,
    $transaction(work) {
      return db.$transaction(async (tx) => {
        const value = await work(tx);
        const proposed = await notices(tx, failed);
        if (proposed.length) {
          staged = await deliveries(tx, failed);
          throw new Error('模拟提醒提交失败');
        }
        return value;
      });
    }
  };
  assert.deepEqual(await sweep(at + 2, ['lotteryNotices'], injected, (error) => errors.push(error)), [
    'lotteryNotices'
  ]);
  assert.deepEqual(
    errors.map((x) => [x.step, x.id]),
    [['lotteryNotices', failed.id]]
  );
  assert.equal(staged.length, 2);
  assert.ok(staged.every((x) => x.sentAt.getTime() === at + 2));
  assert.deepEqual(await snapshot(db, failed), prior);
  assert.equal((await notices(db, healthy)).length, 1);
  await Promise.all([deliver(db, failed, at + 3), deliver(db, failed, at + 3)]);
  assert.deepEqual(await tickets(db, failed), prior.tickets);
  assert.deepEqual(await summary(db, failed), prior.result);
  const delivered = await notices(db, failed);
  assert.equal(delivered.length, 2);
  const own = delivered.find((item) => item.recipientId === accountId(actor));
  await writeAt(actor, 'inbox/mark', { id: own.id, status: 'deleted' }, at + 4);
  const removed = await notices(db, failed);
  assert.equal(removed.length, 2);
  assert.ok(removed.find((x) => x.id === own.id).deletedAt);
  assert.deepEqual(await sweep(at + day), []);
  await deliver(db, failed, at + day);
  assert.deepEqual(await notices(db, failed), removed);
  assert.deepEqual(await tickets(db, failed), prior.tickets);
});

test('创建时间与基线不符、历史计数缺失或前后值断裂时拒开，仅上报对应场次，健康场次仍可开奖并投递', async () => {
  const at = base + 4 * day;
  const badStart = await member(db),
    gap = await member(db),
    broken = await member(db),
    good = await member(db);
  const events = [];
  for (const actor of [badStart, gap, broken]) events.push(await openDraw(creator, [actor], at));
  const healthy = await openDraw(creator, [good], at);
  await db.account.updateMany({
    where: { id: accountId(badStart) },
    data: { createdAt: new Date(badStart.account.createdAt.getTime() + 1) }
  });
  await db.account.updateMany({
    where: { id: { in: [accountId(gap), accountId(broken)] } },
    data: { membership: 'FRIEND', version: { increment: 1 } }
  });
  // 条数与当前值均对得上，第一步的变更前值和初始状态对不上。
  await db.accountTransition.create({
    data: {
      accountId: accountId(broken),
      at: new Date(at - 1),
      version: broken.account.version + 1,
      beforeMembership: 'FRIEND',
      membership: 'FRIEND',
      wasDisabled: true,
      disabled: false
    }
  });
  const expected = events.map((x) => x.id).sort();
  for (const now of [at + 1, at + day]) {
    const failures = [];
    assert.deepEqual(await sweep(now, all, db, (error) => failures.push(error)), ['lottery']);
    assert.deepEqual(failures.map((x) => x.id).sort(), expected);
    assert.ok(failures.every((row) => row.step === 'lottery' && row.name === 'Error' && !('message' in row)));
    for (const event of events) {
      assert.equal((await current(db, event)).state, 'OPEN');
      assert.equal(await summary(db, event), null);
      assert.deepEqual(await tickets(db, event), []);
      assert.deepEqual(await deliveries(db, event), []);
    }
    assert.equal((await current(db, healthy)).state, 'DRAWN');
    assert.equal((await summary(db, healthy)).processedAt.getTime(), at + 1);
    assert.equal((await notices(db, healthy)).length, 1);
  }
});
