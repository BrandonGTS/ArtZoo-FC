import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { maintenance, runMaintenance } from '../../apps/worker/src/maintenance.ts';
import { makeAccount } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import { base, day, minute } from '../fixtures/astra-lotteries.mjs';
import { accountId, notices, summary, tickets } from '../fixtures/astra-draw.mjs';

test('前一百场资格历史缺失时，下一轮越过故障批次，后续健康场次仍能开奖并通知', async (t) => {
  const isolated = await createAstraDatabase();
  t.after(async () => isolated.close());
  const { db } = isolated;
  const creator = await makeAccount(db),
    broken = await makeAccount(db),
    ready = await makeAccount(db);
  const at = base + day;
  // 每场均用真实嵌套写入，提交时由数据库封存奖品，避免准备数据绕过发布后不可修改的规则。
  async function seed(actor, when) {
    return db.lottery.create({
      data: {
        creatorId: accountId(creator),
        publicationId: randomUUID(),
        signature: randomBytes(32).toString('hex'),
        kind: 'ORDINARY',
        mode: 'MANUAL',
        audience: 'MEMBER_FRIEND',
        title: '批次测试',
        createdAt: new Date(base),
        drawAt: new Date(when),
        prizes: { create: { position: 1, name: '纪念品', quantity: 1 } },
        entries: { create: { accountId: accountId(actor), joinedAt: new Date(base + 1) } }
      },
      select: { id: true }
    });
  }
  const earlier = [];
  for (let i = 0; i < 100; i++) earlier.push((await seed(broken, at)).id);
  const last = await seed(ready, at + minute);
  await db.account.updateMany({
    where: { id: accountId(broken) },
    data: { membership: 'FRIEND', version: { increment: 1 } }
  });
  const faults = [];
  const run = (now) =>
    runMaintenance(
      db,
      new AbortController().signal,
      new Date(now),
      {
        lottery: maintenance.lottery,
        lotteryNotices: maintenance.lotteryNotices
      },
      (issue) => faults.push(issue)
    );
  assert.deepEqual(await run(at + minute + 1), ['lottery']);
  assert.deepEqual(faults.map((x) => x.id).sort(), earlier.sort());
  assert.equal(await summary(db, last), null);
  assert.deepEqual(await run(at + minute + 2), []);
  assert.equal((await summary(db, last)).processedAt.getTime(), at + minute + 2);
  assert.deepEqual(
    (await tickets(db, last)).map((row) => row.accountId),
    [accountId(ready)]
  );
  assert.deepEqual(
    (await notices(db, last)).map((row) => row.recipientId),
    [accountId(ready)]
  );
  assert.equal(await db.lottery.count({ where: { state: 'OPEN' } }), 100);
  assert.equal(await db.lotteryDraw.count(), 1);
});
