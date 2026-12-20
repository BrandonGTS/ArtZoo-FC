import { Pool } from 'pg';
import { databasePoolOptions, probeDatabase } from './pool-health.js';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/prisma/client.js';
export { PrismaClient } from './generated/prisma/client.js';
export { Prisma } from './generated/prisma/client.js';
export type { Account, AccountSession, Invitation, VerificationCode } from './generated/prisma/client.js';

export function databaseConfigured(): boolean {
  return Boolean(
    process.env.PGHOST && process.env.PGUSER && process.env.PGDATABASE && process.env.PGPASSWORD
  );
}
const globalDatabase = globalThis as unknown as {
  artzooDatabase?: PrismaClient;
  artzooPool?: Pool;
  artzooDisconnecting?: Promise<void>;
};
function getPool(): Pool {
  if (globalDatabase.artzooDisconnecting) throw new Error('Database is disconnecting');
  if (!databaseConfigured()) throw new Error('Database configuration is required');
  if (!globalDatabase.artzooPool) {
    const pool = new Pool(databasePoolOptions(process.env));
    // A disconnected idle connection must not terminate the process. Requests and
    // health checks still surface failures through their own error boundaries.
    pool.on('error', () => undefined);
    globalDatabase.artzooPool = pool;
  }
  return globalDatabase.artzooPool;
}
export function getDatabase(): PrismaClient {
  if (globalDatabase.artzooDisconnecting) throw new Error('Database is disconnecting');
  return (globalDatabase.artzooDatabase ??= new PrismaClient({
    // Keep direct Prisma disconnect compatible; explicit shutdown also covers probe-only startup.
    adapter: new PrismaPg(getPool(), { disposeExternalPool: true })
  }));
}
/** Close only existing resources. The pool can exist before Prisma ever starts,
 * so $disconnect alone cannot release a failed startup probe's idle handles. */
export function disconnectDatabase(): Promise<void> {
  if (globalDatabase.artzooDisconnecting) return globalDatabase.artzooDisconnecting;
  const client = globalDatabase.artzooDatabase,
    pool = globalDatabase.artzooPool;
  if (!client && !pool) return Promise.resolve();
  delete globalDatabase.artzooDatabase;
  delete globalDatabase.artzooPool;
  const closing = (async () => {
    try {
      await client?.$disconnect();
    } finally {
      if (pool && !pool.ending && !pool.ended) await pool.end();
    }
  })().finally(() => {
    if (globalDatabase.artzooDisconnecting === closing) delete globalDatabase.artzooDisconnecting;
  });
  globalDatabase.artzooDisconnecting = closing;
  return closing;
}

export async function checkDatabase(): Promise<void> {
  // This is the same pool used by the singleton Prisma client, never a new pool.
  await probeDatabase(getPool());
}

// Historical offline maintenance entry point only. Web, worker and new tools use @artzoo/db/astra.
export { lockMediaReregistration, readMediaReregistrationPage } from './media-reregistration.js';
export { lockEmptyMediaBaselineTarget, assertEmptyMediaBaselineTarget } from './media-baseline.js';
export {
  initializeMediaBudgetBaseline,
  type MediaBudgetTx,
  type MediaBudgetReceipt
} from './media-budget.js';
export { verifiedBoundAllocation, type MediaBoundAllocationTicket } from './media-stock-components.js';
export type { OfficialUnusedBatch } from './official-media-contract.js';
export { verifiedOfficialUnusedBatch } from './official-media-retirement.js';
export type { DailyOrphanBatch, DailyPhotoComponent } from './media-orphan-contract.js';
export { verifiedDailyOrphanBatch } from './media-orphan-maintenance.js';
export type { WishOrphanBatch } from './media-wish-orphan-contract.js';
export { verifiedWishOrphanBatch } from './media-wish-orphan.js';
export type { LotteryOrphanBatch } from './media-lottery-orphan-contract.js';
export { verifiedLotteryOrphanBatch } from './media-lottery-orphan.js';
export type { KnowledgeOrphanBatch } from './media-knowledge-orphan-contract.js';
export { verifiedKnowledgeOrphanBatch } from './media-knowledge-orphan.js';
export type { AlbumCommentOrphanBatch } from './media-album-comment-orphan-contract.js';
export { verifiedAlbumCommentOrphanBatch } from './media-album-comment-orphan.js';
