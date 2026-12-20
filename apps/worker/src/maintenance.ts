import type { getDatabase } from '@artzoo/db/astra';

type Database = ReturnType<typeof getDatabase>;
const steps = [
  'receipts',
  'rateSamples',
  'sessions',
  'codes',
  'contacts',
  'media',
  'activity',
  'settlements',
  'decay',
  'lottery',
  'lotteryNotices',
  'qq'
] as const;
type Step = (typeof steps)[number];

export type Job = (context: {
  db: Database;
  now: Date;
  clock?: () => Date;
  signal: AbortSignal;
  each<T extends { id: string }>(items: readonly T[], work: (item: T) => Promise<unknown>): Promise<void>;
}) => Promise<void>;

export type Tasks = Partial<Record<Step, Job>>;
const batchSize = 100;
const day = 24 * 60 * 60 * 1000;

// An expiry can be extended or another worker can delete a row after selection.
// A zero-row delete is a harmless race. Never remove an entry using its id alone.
export const requestCleanup: Tasks = {
  async receipts({ db, now, each }) {
    const expiresAt = { lte: now };
    const rows = await db.requestReceipt.findMany({
      where: { expiresAt },
      select: { id: true },
      orderBy: [{ expiresAt: 'asc' }, { id: 'asc' }],
      take: batchSize
    });
    await each(rows, ({ id }) => db.requestReceipt.deleteMany({ where: { id, expiresAt } }));
  },
  async rateSamples({ db, now, each }) {
    const createdAt = { lt: new Date(now.getTime() - day) };
    const rows = await db.rateSample.findMany({
      where: { createdAt },
      select: { id: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: batchSize
    });
    await each(rows, ({ id }) => db.rateSample.deleteMany({ where: { id, createdAt } }));
  }
};

const beforeRetention = (now: Date) => ({ lt: new Date(now.getTime() - 7 * day) });
// A broken early draw must not hide later draws when the backlog fills a batch.
// The cursor is just a scheduling hint. Recovery always uses committed rows.
function drawJob(notices: boolean): Job {
  const after = new WeakMap<Database, string>();
  return async ({ db, now, each }) => {
    const { dueLotteries, pendingDrawNotices, drawLottery, deliverLottery } =
      await import('@artzoo/db/astra');
    const cursor = after.get(db);
    const rows = await db.lottery.findMany({
      where: notices ? pendingDrawNotices : dueLotteries(now),
      select: { id: true },
      orderBy: [{ drawAt: 'asc' }, { id: 'asc' }],
      take: batchSize,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {})
    });
    if (rows.length === batchSize) after.set(db, rows[batchSize - 1]!.id);
    else after.delete(db);
    await each(rows, ({ id }) =>
      notices
        ? db.$transaction((tx) => deliverLottery(tx, id, now))
        : db.$transaction((tx) => drawLottery(tx, id, now))
    );
  };
}
export const maintenance: Tasks = {
  async qq({ now }) {
    const { maintainQq } = await import('@artzoo/db/astra');
    await maintainQq(now);
  },
  lottery: drawJob(false),
  lotteryNotices: drawJob(true),
  ...requestCleanup,
  async activity({ db, each, now }) {
    const { checkStart, dueActivities } = await import('@artzoo/db/astra');
    const rows = await db.activity.findMany({
      where: dueActivities(now),
      select: { id: true },
      orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
      take: batchSize
    });
    await each(rows, ({ id }) => db.$transaction((tx) => checkStart(tx, id, now)));
  },
  async settlements({ db, each, now, clock }) {
    const { dueSettlements, settleActivity } = await import('@artzoo/db/astra');
    const rows = await db.activity.findMany({
      where: dueSettlements(now),
      select: { id: true },
      orderBy: [{ endsAt: 'asc' }, { id: 'asc' }],
      take: batchSize
    });
    await each(rows, ({ id }) => db.$transaction((tx) => settleActivity(tx, id, now, clock)));
  },
  async decay({ db, each, now, clock }) {
    const { decayAccount } = await import('@artzoo/db/astra');
    const rows = await db.standing.findMany({
      where: { nextDecayAt: { lte: now } },
      select: { accountId: true },
      orderBy: [{ nextDecayAt: 'asc' }, { accountId: 'asc' }],
      take: batchSize
    });
    await each(
      rows.map(({ accountId }) => ({ id: accountId })),
      ({ id }) => db.$transaction((tx) => decayAccount(tx, id, now, clock))
    );
  },
  async media({ each, now }) {
    const { reclaimable, reclaim } = await import('@artzoo/media/astra/reclaim');
    await each(await reclaimable(now), ({ id }) => reclaim(id, now));
  },
  async contacts({ db, now, each }) {
    const processedAt = { lte: new Date(now.getTime() - 90 * day) };
    const rows = await db.contact.findMany({
      where: { processedAt },
      select: { id: true },
      orderBy: [{ processedAt: 'asc' }, { id: 'asc' }],
      take: batchSize
    });
    await each(rows, ({ id }) => db.contact.deleteMany({ where: { id, processedAt } }));
  },
  async sessions({ db, now, each }) {
    const cutoff = beforeRetention(now);
    const where = { OR: [{ expiresAt: cutoff }, { revokedAt: cutoff }] };
    const rows = await db.session.findMany({
      where,
      select: { tokenHash: true },
      orderBy: [{ expiresAt: 'asc' }, { tokenHash: 'asc' }],
      take: batchSize
    });
    // The opaque digest never enters a job diagnostic.
    await each(
      rows.map(({ tokenHash }) => ({ id: '', tokenHash })),
      ({ tokenHash }) => db.session.deleteMany({ where: { ...where, tokenHash } })
    );
  },
  async codes({ db, now, each }) {
    const cutoff = beforeRetention(now);
    const where = { OR: [{ expiresAt: cutoff }, { consumedAt: cutoff }] };
    const rows = await db.smsCode.findMany({
      where,
      select: { id: true },
      orderBy: [{ expiresAt: 'asc' }, { id: 'asc' }],
      take: batchSize
    });
    await each(rows, ({ id }) => db.smsCode.deleteMany({ where: { ...where, id } }));
  }
};

type FailureStep = Step | 'database' | 'disconnect' | 'worker';
const names = new Set([
  'Error',
  'TypeError',
  'RangeError',
  'AggregateError',
  'DatabaseError',
  'PrismaClientKnownRequestError',
  'PrismaClientUnknownRequestError',
  'PrismaClientInitializationError',
  'PrismaClientValidationError'
]);
const knownCode = /^(?:P\d{4}|[0-9][A-Z0-9]{4}|XX\d{3}|ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND)$/;
const uuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;

export function failure(step: FailureStep, reason: unknown, id?: string) {
  const error = reason instanceof Error ? reason : undefined;
  const code = error && 'code' in error ? error.code : undefined;
  return {
    step,
    id: id && uuid.test(id) ? id : undefined,
    name: error && names.has(error.name) ? error.name : 'Error',
    code: typeof code === 'string' && knownCode.test(code) ? code : undefined
  };
}

export function report(event: ReturnType<typeof failure>) {
  console.error(JSON.stringify(event));
}

export async function runMaintenance(
  db: Database,
  signal: AbortSignal,
  time: Date | (() => Date) = () => new Date(),
  tasks: Tasks = maintenance,
  onFailure = report
) {
  // Keep one scan cutoff. Score writers sample the live clock after waiting
  // for the calendar. An explicit date still pins the clock in deterministic runs.
  const clock = typeof time === 'function' ? time : () => time;
  const now = clock();
  const failed = new Set<Step>();
  for (const step of steps) {
    if (signal.aborted) break;
    const job = tasks[step];
    if (!job) continue;
    try {
      await job({
        db,
        now,
        clock,
        signal,
        async each(items, work) {
          for (const item of items) {
            if (signal.aborted) break;
            try {
              await work(item);
            } catch (reason) {
              failed.add(step);
              onFailure(failure(step, reason, item.id));
            }
          }
        }
      });
    } catch (reason) {
      failed.add(step);
      onFailure(failure(step, reason));
    }
  }
  return [...failed];
}
