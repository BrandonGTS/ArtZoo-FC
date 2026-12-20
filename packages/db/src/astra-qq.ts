import { createHmac, randomInt } from 'node:crypto';
import { lock, transaction, type Activity, type Prisma, type Tx } from './astra-client.js';

// Lock order: authenticated account, activity calendar (when applicable),
// then QQ settings/deliveries. Never obtain a new account lock afterwards.
export const qqKey = 'qq-groups';
const minute = 60000;

export type QqConfig = { mode: 'mock' | 'official'; appId: string; botId: string; appHash: string };
export function configuredQq(): QqConfig | null {
  const mode = process.env.ASTRA_QQ_MODE;
  const local = process.env.ARTZOO_DEPLOYMENT_ENV === 'local';
  const appId = process.env.ASTRA_QQ_APP_ID ?? '',
    botId = process.env.ASTRA_QQ_BOT_ID ?? '';
  const key = process.env.ASTRA_SIGNING_KEY ?? '';
  const valid = /^[A-Za-z0-9_-]{1,128}$/;
  if (
    (mode !== 'mock' && mode !== 'official') ||
    (mode === 'mock') !== local ||
    !valid.test(appId) ||
    !valid.test(botId) ||
    !/^[0-9a-f]{64}$/.test(process.env.ASTRA_QQ_BRIDGE_KEY ?? '') ||
    !/^[0-9a-f]{64}$/i.test(key)
  )
    return null;
  const appHash = createHmac('sha256', Buffer.from(key, 'hex'))
    .update(['qq-app', mode, appId, botId].join(':'))
    .digest('hex');
  return { mode, appId, botId, appHash };
}

const voided = (finishedAt: Date) => ({ state: 'VOID', finishedAt, leaseUntil: null, clientId: null });
const uncertain = (finishedAt: Date) => ({ state: 'UNKNOWN', finishedAt, leaseUntil: null });

// In-flight sends might already have reached the group. They must never be
// made claimable again, even if an administrator immediately reopens the group.
export async function retireQq(tx: Tx, where: { groupId: string } | { activityId: string }, now: Date) {
  await tx.qqDelivery.updateMany({
    where: { ...where, state: { in: ['PENDING', 'CLAIMED'] } },
    data: voided(now)
  });
}

// A synchronized description revision invalidates the old version of every
// affected period. REFRESH replaces reminders without sending duplicate changes.
type Kind = 'PUBLISHED' | 'CHANGED' | 'CANCELED' | 'REFRESH';
function windows(row: Activity, kind: Kind, now: Date) {
  const start = row.startsAt.getTime();
  const stale = now.getTime() + 10 * minute;
  const result: { kind: string; dueAt: Date; expiresAt: Date }[] = [];
  if (kind === 'CANCELED') return [{ kind, dueAt: now, expiresAt: new Date(stale) }];
  if (kind !== 'REFRESH' && now.getTime() < start)
    result.push({ kind, dueAt: now, expiresAt: new Date(Math.min(start, stale)) });
  if (row.periodNumber !== null && row.periodNumber !== 1) return result;
  for (const lead of [120, 60]) {
    const due = start - lead * minute;
    if (due >= now.getTime())
      result.push({
        kind: 'REMIND_' + lead,
        dueAt: new Date(due),
        expiresAt: new Date(due + minute)
      });
  }
  return result;
}

async function reserveCode(tx: Tx, groupId: string) {
  // All allocations hold qqKey. Never recycle the reference of a past schedule.
  for (let attempt = 0; attempt < 32; attempt++) {
    const code = randomInt(10000000, 100000000).toString();
    if (
      !(await tx.qqListing.findUnique({ where: { groupId_code: { groupId, code } }, select: { id: true } }))
    )
      return code;
  }
  throw new Error('QQ_REFERENCE_UNAVAILABLE');
}

// Called only inside the activity transaction, before the recipient locks.
export async function scheduleQq(tx: Tx, row: Activity, kind: Kind, now: Date) {
  if (kind === 'PUBLISHED' && row.periodNumber !== null && row.periodNumber !== 1) return;
  const config = configuredQq();
  if (!config && kind === 'PUBLISHED') return;
  await lock(tx, qqKey);
  if (kind !== 'PUBLISHED') await retireQq(tx, { activityId: row.id }, now);
  if (!config) return;
  const tasks = windows(row, kind, now);
  if (!tasks.length) return;
  const groups = await tx.qqGroup.findMany({
    where: { appHash: config.appHash, enabled: true, notify: true },
    select: { id: true, generation: true }
  });
  if (!groups.length) return;
  const listings: Prisma.QqListingCreateManyInput[] = [];
  const notices: Prisma.QqDeliveryCreateManyInput[] = [];
  for (const { id: groupId, generation } of groups) {
    const scope = { groupId, generation, activityId: row.id, scheduleVersion: row.scheduleVersion };
    listings.push({ ...scope, code: await reserveCode(tx, groupId) });
    notices.push(...tasks.map((task) => ({ ...scope, ...task })));
  }
  await tx.qqListing.createMany({ data: listings });
  await tx.qqDelivery.createMany({ data: notices });
}

// A lost pre-send lease can be reclaimed. A lost post-begin lease cannot.
export async function recoverQq(tx: Tx, now: Date, groupId?: string) {
  const leaseUntil = { lte: now };
  const scope = groupId ? { groupId } : {};
  const stale = await tx.qqDelivery.updateMany({
    where: {
      ...scope,
      OR: [
        { state: { in: ['PENDING', 'CLAIMED'] }, expiresAt: { lte: now } },
        { state: 'CLAIMED', leaseUntil, fence: { gte: 3 } }
      ]
    },
    data: voided(now)
  });
  const pending = await tx.qqDelivery.updateMany({
    where: { ...scope, state: 'CLAIMED', leaseUntil },
    data: { state: 'PENDING', clientId: null, leaseUntil: null }
  });
  const lost = await tx.qqDelivery.updateMany({
    where: { ...scope, state: 'DISPATCHING', leaseUntil },
    data: uncertain(now)
  });
  return stale.count + pending.count + lost.count;
}

export async function maintainQq(now: Date) {
  return transaction(async (tx) => {
    await lock(tx, qqKey);
    const count = await recoverQq(tx, now);
    const expired = await tx.qqNonce.deleteMany({ where: { expiresAt: { lte: now } } });
    return count + expired.count;
  });
}
