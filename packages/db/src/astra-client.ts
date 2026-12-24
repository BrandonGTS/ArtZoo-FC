import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from './generated/astra/client.js';
import { databasePoolOptions, probeDatabase } from './pool-health.js';
import { astraUrl } from './astra-url.js';

export * from './generated/astra/client.js';
export type Tx = Prisma.TransactionClient;
type Store = { client?: PrismaClient; pool: Pool; url: string; closing?: Promise<void> };
const root = globalThis as typeof globalThis & { astraPool?: Store };

function getStore(): Store {
  const url = astraUrl();
  const current = root.astraPool;
  if (current) {
    if (current.closing || current.url !== url) throw new Error('ASTRA_DATABASE_CHANGED');
    return current;
  }
  const config = databasePoolOptions({
    ARTZOO_PROCESS_ROLE: process.env.ARTZOO_PROCESS_ROLE,
    PG_POOL_MAX: process.env.ASTRA_POOL_MAX
  });
  const pool = new Pool({
    ...config,
    connectionString: url,
    application_name: process.env.ARTZOO_PROCESS_ROLE === 'worker' ? 'astra-worker' : 'astra-web'
  });
  pool.on('error', () => undefined);
  const store = { pool, url };
  root.astraPool = store;
  return store;
}

export function getDatabase(): PrismaClient {
  const store = getStore();
  return (store.client ??= new PrismaClient({
    adapter: new PrismaPg(store.pool, { disposeExternalPool: true }),
    transactionOptions: { isolationLevel: 'ReadCommitted', maxWait: 5000, timeout: 15000 }
  }));
}

export function disconnectDatabase(): Promise<void> {
  const store = root.astraPool;
  if (!store) return Promise.resolve();
  return (store.closing ??= (async () => {
    try {
      await store.client?.$disconnect();
    } finally {
      try {
        if (!store.pool.ending && !store.pool.ended) await store.pool.end();
      } finally {
        if (root.astraPool === store) delete root.astraPool;
      }
    }
  })());
}

export async function checkDatabase(): Promise<void> {
  await probeDatabase(getStore().pool, 3000, true);
}

export function transaction<T>(work: (tx: Tx) => Promise<T>) {
  return getDatabase().$transaction(work, { maxWait: 5000, timeout: 15000, isolationLevel: 'ReadCommitted' });
}
export async function lock(tx: Tx, key: string) {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'astra:' + key}, 0))::text`;
}
export async function lockShared(tx: Tx, key: string) {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock_shared(hashtextextended(${'astra:' + key}, 0))::text`;
}
export async function lockAll(tx: Tx, keys: readonly string[]) {
  for (const key of [...new Set(keys)].sort()) await lock(tx, key);
}

// Only the deployment tools service gets this marker. No public route can opt in.
export function isOfflineTool(env: NodeJS.ProcessEnv = process.env) {
  if (
    env.ARTZOO_DEPLOYMENT_ENV !== 'production' ||
    env.ASTRA_MAINTENANCE !== 'offline' ||
    env.ARTZOO_PROCESS_ROLE ||
    env.SSH_CLIENT ||
    env.SSH_CONNECTION ||
    env.SSH_TTY ||
    env.ASTRA_MEDIA_ROOT !== '/app/storage/astra'
  )
    return false;
  const db = URL.parse(env.ASTRA_DATABASE_URL ?? '');
  return (
    db?.protocol === 'postgresql:' &&
    db.username === 'artzoo' &&
    db.host === 'postgres:5432' &&
    db.pathname === '/astra_artzoo' &&
    !db.search &&
    !db.hash
  );
}
