import { configuredQq, type Tx } from '@artzoo/db/astra';
import { choice, integer, reject, signed, type Context, type Registry } from '../contract';
import { calendar } from '../activities/gate';

export function deskViewer(ctx: Context) {
  const actor = signed(ctx);
  const viewer = ctx.query.get('expectedViewer');
  if (viewer !== null && viewer !== actor.id) reject('SESSION_CHANGED', '账号已切换，请重新打开。', 409);
  return actor;
}

export function deskPage(ctx: Context, total: number) {
  deskViewer(ctx);
  const key = ctx.query.get('page') ?? '1';
  if (!/^[1-9][0-9]*$/.test(key)) reject('VALIDATION_ERROR', '页码无效。');
  const requested = integer(Number(key), 'page', 1, 1000000);
  const take = 4;
  const page = Math.max(1, Math.min(requested, Math.ceil(total / take)));
  return { page, range: { skip: (page - 1) * take, take } };
}

export function queueStatus(ctx: Context) {
  const state = choice(ctx.query.get('status') ?? 'pending', ['pending', 'processed'] as const, 'status');
  return state === 'processed';
}

async function tasks(tx: Tx, ctx: Context) {
  await calendar(tx, ctx);
  const actor = deskViewer(ctx);
  const appeals = await tx.appeal.count({
    where: {
      status: 'PENDING',
      applicantId: { not: actor.id },
      OR: [{ originalRecorderId: null }, { originalRecorderId: { not: actor.id } }]
    }
  });
  const letters = await tx.contact.count({ where: { processedAt: null } });
  if (actor.role !== 'SUPER_ADMIN') return { appeals, letters };
  const config = configuredQq();
  const qq = config
    ? await tx.qqDelivery.count({
        where: { state: 'UNKNOWN', listing: { group: { appHash: config.appHash } } }
      })
    : 0;
  return { appeals, letters, qq };
}

export const managementDesk: Registry = {
  'management/tasks': { access: 'admin', run: tasks }
};
