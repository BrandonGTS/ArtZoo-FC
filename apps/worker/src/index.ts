import { setTimeout as sleep } from 'node:timers/promises';
import { failure, report, runMaintenance } from './maintenance.js';

process.env.ARTZOO_PROCESS_ROLE = 'worker';

function heartbeat(database: 'unconfigured' | 'unavailable' | 'ok', failedSteps: string[] = []) {
  console.log(JSON.stringify({ service: 'astra-worker', database, failedSteps }));
}

async function run(signal: AbortSignal) {
  const args = process.argv.slice(2);
  if (args.some((arg) => arg !== '--once' && arg !== '--require-db')) throw new TypeError();
  const once = args.includes('--once');
  const requireDb = args.includes('--require-db');
  if (!process.env.ASTRA_DATABASE_URL?.trim()) {
    heartbeat('unconfigured');
    return 1;
  }

  const { checkDatabase, getDatabase, disconnectDatabase } = await import('@artzoo/db/astra');
  let status = 0;
  try {
    while (!signal.aborted) {
      let db;
      try {
        await checkDatabase();
        if (signal.aborted) break;
        db = getDatabase();
      } catch (reason) {
        report(failure('database', reason));
        heartbeat('unavailable');
        if (once || requireDb) {
          status = 1;
          break;
        }
      }
      if (db) {
        const failed = await runMaintenance(db, signal);
        heartbeat('ok', failed);
        if (once) {
          if (failed.length) status = 1;
          break;
        }
      }
      // The next tick starts only after this one has drained.
      if (signal.aborted) break;
      try {
        await sleep(30_000, undefined, { signal });
      } catch (reason) {
        if (!signal.aborted) throw reason;
      }
    }
  } finally {
    try {
      await disconnectDatabase();
    } catch (reason) {
      report(failure('disconnect', reason));
      status = 1;
    }
  }
  return status;
}

const controller = new AbortController();
const stop = () => controller.abort();
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
try {
  process.exitCode = await run(controller.signal);
  if (controller.signal.aborted && !process.exitCode) console.log('Worker stopped');
} catch (reason) {
  report(failure('worker', reason));
  process.exitCode = 1;
} finally {
  process.off('SIGTERM', stop);
  process.off('SIGINT', stop);
}
