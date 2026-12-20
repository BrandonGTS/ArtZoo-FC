import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from './generated/astra/client.js';
import { databasePoolOptions } from './pool-health.js';
import { astraUrl } from './astra-url.js';

export * from './generated/astra/client.js';
export type Tx = Prisma.TransactionClient;
type Store = { client: PrismaClient; pool: Pool; url: string; closing?: Promise<void> };
const root = globalThis as typeof globalThis & { astraPool?: Store };

export function getDatabase(): PrismaClient {
  const url = astraUrl();
  const current = root.astraPool;
  if (current) {
    if (current.closing || current.url !== url) throw new Error('ASTRA_DATABASE_CHANGED');
    return current.client;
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
  const client = new PrismaClient({
    adapter: new PrismaPg(pool, { disposeExternalPool: true }),
    transactionOptions: { isolationLevel: 'ReadCommitted', maxWait: 5000, timeout: 15000 }
  });
  root.astraPool = { client, pool, url };
  return client;
}

export function disconnectDatabase(): Promise<void> {
  const store = root.astraPool;
  if (!store) return Promise.resolve();
  return (store.closing ??= (async () => {
    try {
      await store.client.$disconnect();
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
  const row = await getDatabase().astraSystem.findUnique({ where: { marker: 'astra' } });
  if (!row || row.version < 1) throw new Error('ASTRA_SCHEMA_UNAVAILABLE');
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
