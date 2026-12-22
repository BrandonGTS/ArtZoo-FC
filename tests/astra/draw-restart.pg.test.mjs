import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { member } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import { openDraw, snapshot } from '../fixtures/astra-draw.mjs';

function oneRound(url, expectedStep) {
  const root = new URL('../../', import.meta.url);
  const worker =
    process.env.REV_WORKER_COMPILED === '1'
      ? ['apps/worker/dist/index.js']
      : ['--import', './tests/_shared/loader.mjs', 'apps/worker/src/index.ts'];
  return new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      [...worker, '--once', '--require-db'],
      {
        cwd: fileURLToPath(root),
        timeout: 30000,
        env: { ASTRA_DATABASE_URL: url, ARTZOO_DEPLOYMENT_ENV: 'local' }
      },
      (error, stdout, stderr) => {
        try {
          assert.equal(error?.code ?? 0, expectedStep ? 1 : 0);
          assert.ok(!stderr.includes('injected failure') && !stderr.includes(url));
          const result = JSON.parse(stdout.trim());
          assert.deepEqual(result, {
            service: 'astra-worker',
            database: 'ok',
            failedSteps: expectedStep ? [expectedStep] : []
          });
          if (expectedStep) assert.equal(JSON.parse(stderr.trim()).step, expectedStep);
          else assert.equal(stderr.trim(), '');
          resolve();
        } catch (problem) {
          reject(problem);
        }
      }
    );
  });
}
test('后台进程退出、投递故障与两个新进程竞争补发，封存结果和每位收件人的事件均保持唯一', async (t) => {
  const isolated = await createAstraDatabase();
  t.after(() => isolated.close());
  const { db, pool, url } = isolated;
  const at = Math.floor(Date.now() / 60000) * 60000 - 60000;
  const createdAt = new Date(at - 2 * 86400000);
  const [creator, first, second] = await Promise.all(
    Array.from({ length: 3 }, () => member(db, { createdAt }))
  );
  const event = await openDraw(creator, [first, second], at);
  // Only the disposable test database is affected. No production hook is replaced.
  await pool.query(
    "CREATE FUNCTION reject_test_delivery() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected failure'; END; $$"
  );
  await pool.query(
    'CREATE TRIGGER force_test_failure BEFORE INSERT ON "Notification" FOR EACH ROW WHEN (NEW."source"=\'lottery-drawn\') EXECUTE FUNCTION reject_test_delivery()'
  );
  await oneRound(url, 'lotteryNotices');
  const failed = await snapshot(db, event);
  assert.equal(failed.event.state, 'DRAWN');
  assert.equal(failed.result.awarded, 1);
  assert.equal(failed.tickets.length, 2);
  assert.equal(failed.notices.length, 0);
  assert.ok(failed.deliveries.every((d) => !d.sentAt && !d.skippedAt));
  await pool.query('DROP TRIGGER force_test_failure ON "Notification"');
  await Promise.all([oneRound(url), oneRound(url)]);
  const recovered = await snapshot(db, event);
  assert.deepEqual(recovered.tickets, failed.tickets);
  assert.deepEqual(recovered.result, failed.result);
  assert.deepEqual(recovered.event, failed.event);
  assert.equal(recovered.notices.length, 2);
  assert.ok(recovered.deliveries.every((d) => d.sentAt && !d.skippedAt));
  await oneRound(url);
  assert.deepEqual(await snapshot(db, event), recovered);
});
