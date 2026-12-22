import type { Prisma } from '@artzoo/db';

// Required only by the historical offline owner command.
type Tx = Prisma.TransactionClient;
export async function lock(tx: Tx, key: string): Promise<void> {
  // Transaction-scoped PostgreSQL lock also covers keys whose row does not exist yet.
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))::text`;
}
