// 只替换驱动、适配器和生成客户端。实际健康入口与业务共用 Astra 的池。
import test from 'node:test';
import assert from 'node:assert/strict';
import { databasePoolOptions, probeDatabase } from '../../packages/db/src/pool-health.ts';
import {
  Prisma,
  PrismaClient,
  getDatabase,
  transaction,
  checkDatabase,
  disconnectDatabase
} from '../../packages/db/src/astra-client.ts';
import { GET, dynamic, runtime } from '../../apps/web/app/api/health/route.ts';
import * as stub from './support/pool-stubs.mjs';

const { state } = stub;
const url = 'postgresql://synthetic@127.0.0.1:5432/astra_pool';
const environment = {
  ARTZOO_DEPLOYMENT_ENV: 'local',
  ARTZOO_PROCESS_ROLE: 'web',
  ASTRA_DATABASE_URL: url,
  DATABASE_URL: 'postgresql://other@localhost/astra_other',
  PGHOST: 'synthetic.invalid',
  PGUSER: 'synthetic',
  PGDATABASE: 'synthetic',
  PGPASSWORD: 'synthetic-not-used',
  PG_POOL_MAX: '32',
  PG_STATEMENT_TIMEOUT_MS: '30'
};

test.beforeEach(() => {
  stub.resetPoolState();
  Object.assign(process.env, environment);
  delete process.env.ASTRA_POOL_MAX;
});

test.afterEach(async () => {
  await disconnectDatabase();
  for (const key of [...Object.keys(environment), 'ASTRA_POOL_MAX']) delete process.env[key];
});

test('role defaults, pool limit and PostgreSQL server timeout options', () => {
  const web = databasePoolOptions({});
  assert.equal(web.max, 10);
  assert.equal(web.application_name, 'artzoo-web');
  assert.equal(web.connectionTimeoutMillis, 3000);
  assert.equal(web.statement_timeout, 15000);
  assert.equal(web.lock_timeout, 10000);
  assert.equal(web.idle_in_transaction_session_timeout, 30000);
  const worker = databasePoolOptions({
    ARTZOO_PROCESS_ROLE: 'worker',
    PG_POOL_MAX: '5',
    PG_STATEMENT_TIMEOUT_MS: '17000'
  });
  assert.equal(worker.max, 5);
  assert.equal(worker.application_name, 'artzoo-worker');
  assert.equal(worker.statement_timeout, 17000);
  assert.equal(databasePoolOptions({ ARTZOO_PROCESS_ROLE: 'worker' }).max, 3);
  for (const PG_POOL_MAX of ['0', '-1', '51', '3.5', 'abc', ' 3', 'Infinity'])
    assert.equal(databasePoolOptions({ PG_POOL_MAX }).max, 10);
});

test('Astra web and worker pools use the dedicated URL, role, UTC and bounded settings', async () => {
  for (const [role, max, expected] of [
    ['web', undefined, 10],
    ['worker', undefined, 3],
    ['worker', '5', 5],
    ['web', '50', 50],
    ['worker', '51', 3],
    ['web', ' 3', 10]
  ]) {
    process.env.ARTZOO_PROCESS_ROLE = role;
    if (max === undefined) delete process.env.ASTRA_POOL_MAX;
    else process.env.ASTRA_POOL_MAX = max;
    const { pool } = getDatabase().options.adapter;
    const config = pool.options;
    assert.equal(config.max, expected);
    assert.equal(config.application_name, 'astra-' + role);
    assert.equal(config.connectionString, url);
    assert.equal(config.host, undefined);
    assert.equal(config.database, undefined);
    assert.equal(config.user, undefined);
    assert.equal(config.password, undefined);
    assert.equal(config.options, '-c timezone=UTC');
    assert.equal(config.connectionTimeoutMillis, 3000);
    assert.equal(config.statement_timeout, 15000);
    assert.equal(config.lock_timeout, 10000);
    assert.equal(config.idle_in_transaction_session_timeout, 30000);
    await config.onConnect({ query: async () => ({ rows: [{ timezone: 'UTC' }] }) });
    await assert.rejects(
      config.onConnect({ query: async () => ({ rows: [{ timezone: 'PST' }] }) }),
      /TIMEZONE_UNVERIFIED/
    );
    assert.doesNotThrow(() => pool.emit('error', new Error('idle connection')));
    await disconnectDatabase();
    assert.equal(pool.endCalls, 1);
  }
});

test('Astra generated client, adapter, singleton and transaction budgets are wired together', async () => {
  assert.equal(Prisma, stub.Prisma);
  assert.equal(PrismaClient, stub.PrismaClient);
  const first = getDatabase();
  const limits = { isolationLevel: 'ReadCommitted', maxWait: 5000, timeout: 15000 };
  assert.ok(first instanceof stub.PrismaClient);
  assert.ok(first.options.adapter instanceof stub.PrismaPg);
  assert.deepEqual(first.options.transactionOptions, limits);
  const value = await transaction(async (tx) => {
    assert.equal(tx, first.transactionPort);
    return 17;
  });
  assert.equal(value, 17);
  assert.deepEqual(first.lastTransaction, limits);
  assert.equal(state.clients, 1);
  assert.equal(state.pools.length, 1);
});

test('100 probes and Prisma share exactly one pool without disconnecting it', async () => {
  const first = getDatabase();
  for (let i = 0; i < 100; i++) await checkDatabase();
  assert.equal(state.pools.length, 1);
  assert.equal(state.clients, 1);
  assert.equal(getDatabase(), first);
  const [pool] = state.pools;
  assert.equal(first.options.adapter.pool, pool);
  assert.equal(first.options.adapter.options.disposeExternalPool, true);
  assert.equal(pool.totalCount, 1);
  assert.equal(pool.endCalls, 0);
  assert.equal(state.disconnects, 0);
  assert.deepEqual(pool.probes, Array(100).fill(['astra']));
  assert.deepEqual(pool.releases, Array(100).fill(false));
});

test('probe uses transaction-local remaining server budget and releases healthy connection', async () => {
  const calls = [],
    releases = [];
  const client = {
    query: async (text, values) => {
      calls.push([text, values]);
      return { rows: text === 'SELECT 1::int AS ok' ? [{ ok: 1 }] : [] };
    },
    release: (destroy) => releases.push(destroy)
  };
  await probeDatabase({ connect: async () => client });
  assert.deepEqual(
    calls.map((x) => x[0]),
    ['BEGIN', "SELECT set_config('statement_timeout', $1, true)", 'SELECT 1::int AS ok', 'COMMIT']
  );
  assert.ok(Number(calls[1][1][0]) > 0 && Number(calls[1][1][0]) <= 3000);
  assert.deepEqual(releases, [false]);
});

test('probe acquisition deadline destroys a late-acquired connection and sends no query', async () => {
  let acquire;
  const releases = [],
    calls = [];
  const pending = probeDatabase(
    {
      connect: () =>
        new Promise((resolve) => {
          acquire = resolve;
        })
    },
    20
  );
  await assert.rejects(pending, /timed out/);
  acquire({ query: async (text) => calls.push(text), release: (destroy) => releases.push(destroy) });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(releases, [true]);
  assert.deepEqual(calls, []);
});

test('probe query deadline destroys held connection and never returns it to pool', async () => {
  let fail;
  const releases = [],
    calls = [];
  const client = {
    query: (text) => {
      calls.push(text);
      if (text === 'SELECT 1::int AS ok')
        return new Promise((_resolve, reject) => {
          fail = reject;
        });
      return Promise.resolve({ rows: [] });
    },
    release: (destroy) => {
      releases.push(destroy);
      fail?.(new Error('closed'));
    }
  };
  await assert.rejects(probeDatabase({ connect: async () => client }, 20), /timed out/);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(releases, [true]);
  assert.ok(!calls.includes('COMMIT'));
});

test('probe SQL failure and invalid response destroy transaction connection', async () => {
  for (const failure of [true, false]) {
    const releases = [];
    const client = {
      query: async (text) => {
        if (text === 'SELECT 1::int AS ok' && failure) throw new Error('query failed');
        return { rows: [] };
      },
      release: (destroy) => releases.push(destroy)
    };
    await assert.rejects(probeDatabase({ connect: async () => client }));
    assert.deepEqual(releases, [true]);
  }
});

async function publicProbe(ok) {
  const response = await GET();
  assert.equal(response.status, ok ? 200 : 503);
  assert.deepEqual(await response.json(), { ok });
  assert.equal(response.headers.get('cache-control'), 'no-store');
}

test('health refuses absent, legacy and unsafe URLs without creating a pool or leaking details', async () => {
  assert.equal(runtime, 'nodejs');
  assert.equal(dynamic, 'force-dynamic');
  for (const invalid of [
    undefined,
    '',
    'not a URL',
    'postgresql://synthetic@localhost/postgres',
    'postgresql://localhost/astra_pool',
    'https://synthetic@localhost/astra_pool',
    'postgresql://synthetic@remote.invalid/astra_pool',
    url + '?host=other.invalid',
    url + '#internal'
  ]) {
    if (invalid === undefined) delete process.env.ASTRA_DATABASE_URL;
    else process.env.ASTRA_DATABASE_URL = invalid;
    assert.throws(() => getDatabase(), { message: 'ASTRA_DATABASE_UNCONFIGURED' });
    await publicProbe(false);
  }
  assert.equal(state.clients, 0);
  assert.equal(state.pools.length, 0);
});

test('the public Astra marker probe destroys a stalled query exactly three seconds after acquisition starts', async (t) => {
  const { pool } = getDatabase().options.adapter;
  const calls = [],
    releases = [];
  let acquire,
    finish,
    elapsed = 0;
  const acquiring = new Promise((resolve) => {
    acquire = resolve;
  });
  const stalled = new Promise((resolve) => {
    finish = resolve;
  });
  t.mock.method(pool, 'connect', () => acquiring);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(performance, 'now', () => elapsed);
  const response = GET();
  elapsed = 2100;
  t.mock.timers.tick(2100);
  acquire({
    async query(text, values) {
      calls.push([text, values]);
      if (text.includes('"AstraSystem"')) return stalled;
      return { rows: [] };
    },
    release(destroy) {
      releases.push(destroy);
      finish({ rows: [{ ok: 1 }] });
    }
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, [
    ['BEGIN', undefined],
    ["SELECT set_config('statement_timeout', $1, true)", ['900']],
    ['SELECT 1::int AS ok FROM "AstraSystem" WHERE "marker" = $1 AND "version" >= 1', ['astra']]
  ]);
  elapsed = 2999;
  t.mock.timers.tick(899);
  assert.deepEqual(releases, []);
  elapsed = 3000;
  t.mock.timers.tick(1);
  assert.deepEqual(releases, [true]);
  const result = await response;
  assert.equal(result.status, 503);
  assert.deepEqual(await result.json(), { ok: false });
  assert.equal(result.headers.get('cache-control'), 'no-store');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.length, 3);
  assert.deepEqual(releases, [true]);
});

test('public health checks the actual marker and hides failures, recovers and reuses the pool', async () => {
  await publicProbe(true);
  const [pool] = state.pools;
  state.queryFailure = true;
  await publicProbe(false);
  state.queryFailure = false;
  state.schemaVersion = 0;
  await assert.rejects(checkDatabase(), { message: 'ASTRA_SCHEMA_UNAVAILABLE' });
  await publicProbe(false);
  state.schemaVersion = 2;
  await publicProbe(true);
  assert.equal(state.clients, 0);
  assert.equal(state.pools.length, 1);
  assert.deepEqual(pool.probes, Array(5).fill(['astra']));
  assert.deepEqual(pool.releases, [false, true, true, true, false]);
  assert.equal(getDatabase().options.adapter.pool, pool);
});

test('URL changes cannot silently reuse a live pool or create another one before shutdown', async () => {
  const first = getDatabase();
  process.env.ASTRA_DATABASE_URL = 'postgres://synthetic@[::1]/astra_next?sslmode=disable';
  assert.throws(() => getDatabase(), { message: 'ASTRA_DATABASE_CHANGED' });
  await assert.rejects(checkDatabase(), { message: 'ASTRA_DATABASE_CHANGED' });
  await publicProbe(false);
  assert.equal(state.pools.length, 1);
  assert.deepEqual(state.pools[0].probes, []);
  await disconnectDatabase();
  const second = getDatabase();
  assert.notEqual(first, second);
  assert.equal(state.pools.length, 2);
  assert.equal(state.pools[1].options.connectionString, process.env.ASTRA_DATABASE_URL);
});

test('shutdown closes initialized Prisma and pool once; concurrent calls share completion', async () => {
  const pool = getDatabase().options.adapter.pool,
    clients = state.clients;
  let finish;
  state.disconnectWait = new Promise((resolve) => {
    finish = resolve;
  });
  state.adapterInitialized = true;
  const first = disconnectDatabase(),
    second = disconnectDatabase();
  try {
    assert.equal(first, second);
    assert.throws(() => getDatabase(), { message: 'ASTRA_DATABASE_CHANGED' });
    await assert.rejects(checkDatabase(), { message: 'ASTRA_DATABASE_CHANGED' });
    await publicProbe(false);
  } finally {
    finish();
    await first;
  }
  state.disconnectWait = null;
  state.adapterInitialized = false;
  assert.equal(pool.endCalls, 1);
  assert.equal(pool.ended, true);
  assert.equal(state.disconnects, 1);
  await disconnectDatabase();
  assert.equal(pool.endCalls, 1);
  assert.equal(state.clients, clients);
});

test('shutdown after probe-only startup closes pool without creating Prisma', async () => {
  const clients = state.clients;
  await checkDatabase();
  const pool = state.pools.at(-1);
  await disconnectDatabase();
  assert.equal(state.clients, clients);
  assert.equal(pool.endCalls, 1);
  assert.equal(pool.ended, true);
});

test('failed first probe still closes pool without creating a client', async () => {
  state.connectFailure = true;
  const clients = state.clients;
  await assert.rejects(checkDatabase(), /synthetic connection failure/);
  const pool = state.pools.at(-1);
  await publicProbe(false);
  state.connectFailure = false;
  await disconnectDatabase();
  assert.equal(state.clients, clients);
  assert.equal(pool.endCalls, 1);
});

test('Prisma disconnect failure still ends pool and clears singleton references', async () => {
  const first = getDatabase(),
    pool = state.pools.at(-1);
  state.disconnectFailure = true;
  await assert.rejects(disconnectDatabase(), /synthetic disconnect failure/);
  state.disconnectFailure = false;
  assert.equal(pool.endCalls, 1);
  const second = getDatabase();
  assert.notEqual(second, first);
  assert.notEqual(state.pools.at(-1), pool);
  await disconnectDatabase();
  const created = state.pools.length;
  await disconnectDatabase();
  assert.equal(state.pools.length, created);
});

test('pool close failure clears the singleton and never replays the failed shutdown', async () => {
  await checkDatabase();
  const [failed] = state.pools;
  state.endFailure = true;
  await assert.rejects(disconnectDatabase(), /synthetic pool failure/);
  state.endFailure = false;
  await disconnectDatabase();
  assert.equal(failed.endCalls, 1);
  assert.equal(state.clients, 0);
  await checkDatabase();
  assert.equal(state.pools.length, 2);
  assert.notEqual(state.pools[1], failed);
});
