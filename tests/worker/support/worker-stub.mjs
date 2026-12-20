import '../../_shared/loader.mjs';
import '../../_shared/no-network.mjs';
import { registerHooks } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';

const scenario = process.env.ASTRA_TEST_SCENARIO;
const note = (test) => console.log(JSON.stringify({ test }));
const fault = () => Object.assign(new Error('private message'), { code: 'P2024' });
let rounds = 0;
let active = false;

// The child process has no live database or network. Only its own sleep is accelerated.
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === '@artzoo/db/astra' || specifier === '@artzoo/media/astra/reclaim')
      return { url: import.meta.url, shortCircuit: true };
    if (specifier.startsWith('@artzoo/')) throw new Error('Unexpected legacy dependency');
    if (
      specifier === 'node:timers/promises' &&
      (scenario === 'repeat' || scenario === 'recover') &&
      /\/worker\/(?:src|dist)\/index\.(?:ts|js)$/.test(context.parentURL)
    )
      return { url: import.meta.url, shortCircuit: true };
    return next(specifier, context);
  }
});

export async function setTimeout(ms, value, { signal }) {
  if (ms !== 30000 || active || signal.aborted) throw new Error('Invalid worker pause');
  note('pause');
  if (rounds === 2) process.kill(process.pid, 'SIGTERM');
  await delay(15);
}

export async function checkDatabase() {
  if (active || process.env.ARTZOO_PROCESS_ROLE !== 'worker') throw new Error('Invalid worker probe');
  note('probe');
  rounds++;
  if (scenario === 'database' || (scenario === 'recover' && rounds === 1)) throw fault();
}

function table(step, id) {
  return {
    async findMany() {
      note(step);
      if (scenario === step) throw fault();
      return [step === 'sessions' ? { tokenHash: 'secret' } : { id }];
    },
    async deleteMany() {
      note(step + '-delete');
      if (scenario === step + '-item') throw fault();
      active = true;
      if (scenario === 'signal' && step === 'receipts') {
        process.kill(process.pid, 'SIGTERM');
        await delay(30);
        note('committed');
      }
      if (scenario === 'idle' && step === 'rateSamples') {
        globalThis.setTimeout(() => process.kill(process.pid, 'SIGINT'), 10);
      }
      if (scenario === 'repeat') await delay(10);
      active = false;
      return { count: 1 };
    }
  };
}

export function getDatabase() {
  return {
    requestReceipt: table('receipts', '00000000-0000-4000-8000-000000000001'),
    rateSample: table('rateSamples', '00000000-0000-4000-8000-000000000002'),
    session: table('sessions', '00000000-0000-4000-8000-000000000003'),
    smsCode: table('codes', '00000000-0000-4000-8000-000000000004'),
    contact: table('contacts', '00000000-0000-4000-8000-000000000006'),
    activity: {
      findMany: ({ where }) =>
        where.settledAt === null
          ? table('settlements', '00000000-0000-4000-8000-000000000008').findMany()
          : table('activity', '00000000-0000-4000-8000-000000000007').findMany()
    },
    lottery: {
      findMany: ({ where }) =>
        where.state === 'OPEN'
          ? table('lottery', '00000000-0000-4000-8000-00000000000a').findMany()
          : table('lotteryNotices', '00000000-0000-4000-8000-00000000000b').findMany()
    },
    standing: {
      async findMany({ where }) {
        if (!(where.nextDecayAt.lte instanceof Date)) throw new Error('Invalid cutoff');
        await table('decay').findMany();
        return [{ accountId: '00000000-0000-4000-8000-000000000009' }];
      }
    },
    $transaction: (work) => work({ stub: true })
  };
}

export async function maintainQq(now) {
  if (!(now instanceof Date)) throw new Error('Invalid cutoff');
  note('qq');
  if (scenario === 'qq') throw fault();
  return 0;
}
export async function disconnectDatabase() {
  if (active || scenario === 'disconnect') throw fault();
  await delay(10);
  note('disconnected');
}

export async function reclaimable() {
  return table('media', '00000000-0000-4000-8000-000000000005').findMany();
}
export async function reclaim() {
  return table('media').deleteMany();
}

export function dueActivities(now) {
  if (!(now instanceof Date)) throw new Error('Missing business clock');
  return { canceledAt: null };
}

export async function checkStart(tx, id, now) {
  if (!tx.stub || !(now instanceof Date) || id !== '00000000-0000-4000-8000-000000000007')
    throw new Error('Invalid activity check');
  note('activity-check');
  if (scenario === 'activity-item') throw fault();
}

export function dueSettlements(now) {
  if (!(now instanceof Date)) throw new Error('Invalid settlement time');
  return { settledAt: null };
}
export async function settleActivity(tx, id, now) {
  if (!tx.stub || !(now instanceof Date) || id !== '00000000-0000-4000-8000-000000000008')
    throw new Error('Invalid settlement');
  note('settlements-check');
  if (scenario === 'settlements-item') throw fault();
}
export async function decayAccount(tx, id, now) {
  if (!tx.stub || !(now instanceof Date) || id !== '00000000-0000-4000-8000-000000000009')
    throw new Error('Invalid decay');
  note('decay-check');
  if (scenario === 'decay-item') throw fault();
}

export function dueLotteries(now) {
  if (!(now instanceof Date)) throw new Error('Missing draw clock');
  return { state: 'OPEN' };
}
export const pendingDrawNotices = { state: 'DRAWN' };
function operation(step, suffix) {
  return async (tx, id, now) => {
    if (!tx.stub || !(now instanceof Date) || !id.endsWith(suffix)) throw new Error('Invalid draw job');
    note(step + '-check');
    if (scenario === step + '-item') throw fault();
  };
}
export const drawLottery = operation('lottery', 'a');
export const deliverLottery = operation('lotteryNotices', 'b');
