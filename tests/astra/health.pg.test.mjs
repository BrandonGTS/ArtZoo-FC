import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { checkDatabase, disconnectDatabase, getDatabase } from '@artzoo/db/astra';
import { GET as health } from '../../apps/web/app/api/health/route.ts';
import { createAstraDatabase } from '../_shared/astra-database.mjs';

let isolated;
before(async () => {
  isolated = await createAstraDatabase();
});
after(async () => {
  await isolated?.close();
});
async function probe(ok) {
  const response = await health();
  assert.equal(response.status, ok ? 200 : 503);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), { ok });
}

test('a reachable database without the Astra marker fails closed, then recovers', async () => {
  await disconnectDatabase();
  await probe(true);
  const row = await getDatabase().astraSystem.delete({ where: { marker: 'astra' } });
  try {
    await probe(false);
    await assert.rejects(checkDatabase(), /ASTRA_SCHEMA_UNAVAILABLE/);
  } finally {
    await getDatabase().astraSystem.create({ data: row });
  }
  await probe(true);
});

test('a real table lock is bounded by the probe deadline, the expired connection is gone', async () => {
  const client = await isolated.pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('LOCK TABLE "AstraSystem" IN ACCESS EXCLUSIVE MODE');
    const start = performance.now();
    await probe(false);
    const elapsed = performance.now() - start;
    assert.ok(elapsed >= 2500 && elapsed < 5000, 'deadline ' + elapsed);
    const open = await client.query(
      "SELECT pid FROM pg_stat_activity WHERE datname=current_database() AND application_name='astra-web' AND state <> 'idle'"
    );
    assert.equal(open.rowCount, 0);
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
  await probe(true);
  assert.ok(await getDatabase().astraSystem.count());
});
