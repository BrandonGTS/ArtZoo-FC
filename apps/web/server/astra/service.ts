import { createHmac } from 'node:crypto';
import { lock, lockAll, transaction, type Prisma, type Tx } from '@artzoo/db/astra';
import { AccountError, beijingDateKey } from '@artzoo/domain';
import { conflict, reject } from './contract';

export function secret(name = 'ASTRA_SIGNING_KEY') {
  const key = process.env[name];
  if (!key || !/^[0-9a-f]{64}$/i.test(key)) reject('SERVICE_UNAVAILABLE', '服务配置尚未就绪。', 503);
  return Buffer.from(key, 'hex');
}
export function fingerprint(key: string) {
  return createHmac('sha256', secret()).update(key).digest('hex');
}
export type Limit = { key: string; limit: number; seconds: number };
export async function charge(limits: Limit[]) {
  return transaction((tx) => chargeIn(tx, limits));
}

function rateWindows(limits: Limit[]) {
  return limits.map((rule) => ({ ...rule, bucket: fingerprint('quota:' + rule.key) }));
}

async function checkLimits(tx: Tx, windows: ReturnType<typeof rateWindows>, now = Date.now()) {
  for (const { bucket, seconds, limit } of windows) {
    const where = { bucket, createdAt: { gt: new Date(now - seconds * 1000) } };
    const count = await tx.rateSample.count({ where });
    if (count >= limit) {
      const first = await tx.rateSample.findFirst({
        where,
        orderBy: { createdAt: 'asc' },
        select: { createdAt: true }
      });
      const retry = Math.max(1, seconds - Math.floor((now - (first?.createdAt.getTime() ?? now)) / 1000));
      throw new AccountError('RATE_LIMITED', '操作过于频繁，请稍后重试。', 429, undefined, retry);
    }
  }
}

async function record(tx: Tx, windows: ReturnType<typeof rateWindows>, now: number) {
  await checkLimits(tx, windows, now);
  await tx.rateSample.createMany({
    data: windows.map(({ bucket }) => ({ bucket, createdAt: new Date(now) }))
  });
}

export async function chargeIn(tx: Tx, limits: Limit[]) {
  const windows = rateWindows(limits);
  await lockAll(
    tx,
    windows.map((item) => 'quota:' + item.bucket)
  );
  await record(tx, windows, Date.now());
}

// A waiter can acquire yesterday's lock after midnight. Reserve only under the
// correct Beijing day's lock, using the same instant for the bucket and record.
export async function chargeDailyIn(tx: Tx, key: string, limit: number) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const day = beijingDateKey(Date.now());
    const windows = rateWindows([{ key: key + ':' + day, limit, seconds: 86400 }]);
    await lock(tx, 'quota:' + windows[0]!.bucket);
    const now = Date.now();
    if (beijingDateKey(now) === day) return record(tx, windows, now);
  }
  reject('SERVICE_UNAVAILABLE', '暂时无法确认当日额度，请稍后重试。', 503);
}

function writeRules(source: string, account?: string) {
  const rules = [
    { key: 'write', limit: 10000, seconds: 900 },
    { key: 'write:source:' + source, limit: 300, seconds: 900 }
  ];
  if (account) rules.push({ key: 'write:account:' + account, limit: 60, seconds: 900 });
  return rules;
}

// Preflight only. Race winners are determined by chargeIn after a bounded, valid body.
export async function beginParsing(tx: Tx, source: string, account?: string, booking = false) {
  await checkLimits(tx, rateWindows(writeRules(source, booking ? undefined : account)));
  await chargeIn(tx, [{ key: 'parse:' + source + ':' + (account ?? 'anonymous'), limit: 300, seconds: 900 }]);
}

export function writeLimit(source: string, account?: string) {
  return charge(writeRules(source, account));
}
function stable(value: unknown, depth = 0): unknown {
  if (depth > 24) reject('VALIDATION_ERROR', '请求结构过于复杂。');
  if (Array.isArray(value)) return value.map((v) => stable(v, depth + 1));
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => [k, stable(v, depth + 1)])
    );
  return value;
}

export async function once(
  tx: Tx,
  scope: string,
  requestId: string,
  body: object,
  run: () => Promise<unknown>
) {
  await lock(tx, 'request:' + scope + ':' + requestId);
  const key = { scope_requestId: { scope, requestId } };
  const prior = await tx.requestReceipt.findUnique({ where: key });
  const signature = fingerprint('request:' + scope + ':' + JSON.stringify(stable(body)));
  if (prior && prior.expiresAt.getTime() > Date.now()) {
    if (prior.fingerprint !== signature) conflict('本次请求编号已用于不同的内容。');
    return prior.result;
  }
  if (prior) await tx.requestReceipt.delete({ where: key });
  const value = await run();
  if (value instanceof AccountError) return value;
  const result = JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
  await tx.requestReceipt.create({
    data: { scope, requestId, fingerprint: signature, result, expiresAt: new Date(Date.now() + 86_400_000) }
  });
  return value;
}
