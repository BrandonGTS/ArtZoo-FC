import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { randomBytes, randomUUID } from 'node:crypto';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import { dispatch } from '../../apps/web/server/astra/http.ts';
import { assertVersion, reject } from '../../apps/web/server/astra/contract.ts';
import { charge } from '../../apps/web/server/astra/service.ts';
import { GET as health } from '../../apps/web/app/api/health/route.ts';
import { lock, disconnectDatabase } from '@artzoo/db/astra';
const origin = 'http://127.0.0.1:3100';
process.env.ARTZOO_DEPLOYMENT_ENV = 'local';
process.env.ARTZOO_PUBLIC_ORIGIN = origin;
process.env.ASTRA_SIGNING_KEY = randomBytes(32).toString('hex');
let isolated;
before(async () => {
  isolated = await createAstraDatabase();
});
after(async () => {
  await isolated?.close();
});
const where = { marker: 'astra' };
const get = () => isolated.db.astraSystem.findUniqueOrThrow({ where });
const action = {
  write: true,
  access: 'public',
  async run(tx, ctx) {
    await lock(tx, 'test:version');
    const current = await tx.astraSystem.findUniqueOrThrow({ where });
    assertVersion(ctx.body.version, current.version);
    const row = await tx.astraSystem.update({ where, data: { version: { increment: 1 } } });
    if (ctx.body.fail) reject('VALIDATION_ERROR', '回滚。');
    return { version: row.version };
  }
};
const invoke = (body, overrides = {}, endpoint = action) =>
  dispatch(
    new Request(origin + '/api/astra/check', {
      method: 'POST',
      headers: { origin, 'x-artzoo-request': '1', 'content-type': 'application/json', ...overrides },
      body: JSON.stringify(body)
    }),
    'check',
    { check: endpoint }
  );

test('readiness uses an independent database without a business account', async () => {
  const response = await health();
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true });
  const ready = await dispatch(new Request(origin + '/api/astra/system/ready'), 'system/ready');
  assert.equal(ready.status, 200);
  assert.deepEqual(await ready.json(), { ok: true, data: { ready: true } });
});
test('rejects cross-origin, oversized and protected requests before business processing', async () => {
  const before = await get();
  assert.equal((await invoke({}, { origin: 'https://other.invalid' })).status, 403);
  assert.equal((await invoke({}, { 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.equal((await invoke({}, { 'content-length': '120000' })).status, 413);
  assert.equal(
    (await invoke({}, { 'content-length': '120000' }, { ...action, access: 'owner' })).status,
    401
  );
  assert.equal((await invoke({ version: 1 })).status, 400);
  assert.deepEqual(await get(), before);
});
test('concurrent duplicate requests return one receipt even with reordered fields', async () => {
  const version = (await get()).version;
  const requestId = randomUUID();
  const responses = await Promise.all(
    Array.from({ length: 8 }, (_, i) => invoke(i % 2 ? { requestId, version } : { version, requestId }))
  );
  for (const res of responses) {
    assert.equal(res.status, 200);
    assert.deepEqual((await res.json()).data, { version: version + 1 });
  }
  assert.equal((await get()).version, version + 1);
  assert.equal(await isolated.db.requestReceipt.count({ where: { requestId } }), 1);
  assert.equal((await invoke({ requestId, version: version + 1 })).status, 409);
});
test('competing edits conflict, failed writes roll back the effect and the receipt', async () => {
  const version = (await get()).version;
  const results = await Promise.all([
    invoke({ requestId: randomUUID(), version }),
    invoke({ requestId: randomUUID(), version })
  ]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  const id = randomUUID();
  const r = await invoke({ version: version + 1, requestId: id, fail: true });
  assert.equal(r.status, 400);
  assert.equal((await get()).version, version + 1);
  assert.equal(await isolated.db.requestReceipt.count({ where: { requestId: id } }), 0);
});
test('multi-bucket budgets are atomic and rate errors contain a retry interval', async () => {
  const key = randomUUID();
  const rule = { key, seconds: 60, limit: 1 };
  await charge([rule]);
  const count = await isolated.db.rateSample.count();
  await assert.rejects(
    charge([{ ...rule, key: randomUUID() }, rule]),
    (e) => e.status === 429 && e.retryAfterSeconds > 0
  );
  assert.equal(await isolated.db.rateSample.count(), count);
});
test('no fallback to the old URL when configuration is missing, healthy after explicit restoration', async () => {
  await disconnectDatabase();
  const previous = process.env.ASTRA_DATABASE_URL;
  delete process.env.ASTRA_DATABASE_URL;
  try {
    const failed = await health();
    assert.equal(failed.status, 503);
    assert.deepEqual(await failed.json(), { ok: false });
  } finally {
    process.env.ASTRA_DATABASE_URL = previous;
  }
  assert.equal((await health()).status, 200);
});
