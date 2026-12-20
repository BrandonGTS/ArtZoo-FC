import type { Tx } from '@artzoo/db/astra';
import type { Context } from './contract';
import { reject } from './contract';

// Keep admission closed until the independent database is ready.
export async function readIdentity(tx: Tx, ctx: Context, exclusive = false) {
  const marker = await tx.astraSystem.findUnique({ where: { marker: 'astra' } });
  if (!marker || marker.version < 1) reject('SERVICE_UNAVAILABLE', '服务暂时不可用。', 503);
  ctx.actor = null;
  if (exclusive && ctx.credential) ctx.interruption = 'expired';
}
