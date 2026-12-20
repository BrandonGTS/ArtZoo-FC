import {
  lock,
  type Activity,
  type Registration,
  type ScoreEvent,
  type Standing,
  type Tx
} from './astra-client.js';
import { calendarKey } from './astra-activities.js';
import { deliverNotices, type Delivery } from './astra-notices.js';

const hour = 3600000;
export const scoreWeek = 168 * hour;
export const scoredGame = (row: Activity) => row.kind !== 'offline' && !row.seriesId;
export const proceeding = (row: Activity, size: number) =>
  !row.canceledAt && scoredGame(row) && !!(row.checkedAt || row.continuedAt || size === row.capacity);

export function assessment(row: Activity, count: number, now: Date, withdrawal?: Registration | null) {
  if (!scoredGame(row)) return 0;
  const remaining = row.startsAt.getTime() - now.getTime();
  if (withdrawal) return !withdrawal.freeWithdrawal && remaining < 2 * hour ? 1 : 0;
  const unfilled =
    row.registrationClosesAt <= now && row.capacity !== null && count < row.capacity && !row.continuedAt;
  return !unfilled && remaining < 4 * hour ? 2 : 0;
}

const nominal = { WITHDRAW: 1, CANCEL: 2, ABSENT: 2, COMPLETE: -1 } as const;
export const scoreReasons = {
  WITHDRAW: '临近开始退出报名',
  CANCEL: '临近开始取消活动',
  ABSENT: '活动未到场',
  COMPLETE: '活动正常完成'
} as const;
type Reason = keyof typeof nominal;
type Entry = Pick<ScoreEvent, 'occurredAt' | 'delta' | 'revokedAt' | 'id' | 'registrationId'>;
type Balance = Pick<Standing, 'points' | 'nextDecayAt' | 'restrictedSince'>;
const empty = (): Balance => ({ points: 0, nextDecayAt: null, restrictedSince: null });

// Replay in effective time order. Even a completion that originally hit zero
// retains its nominal -1, so an earlier correction can change its effect.
export function replayScores(rows: readonly Entry[], now: Date) {
  const state = empty();
  let total = 0,
    revoked = 0,
    adjustment = 0,
    completed = 0;
  function advance(to: Date) {
    if (!state.nextDecayAt || state.nextDecayAt > to) return;
    const periods = 1 + Math.floor((to.getTime() - state.nextDecayAt.getTime()) / scoreWeek);
    const deducted = Math.min(periods, state.points - 2);
    state.points -= deducted;
    adjustment += deducted;
    if (state.points < 3) state.restrictedSince = state.nextDecayAt = null;
    else state.nextDecayAt = new Date(state.nextDecayAt.getTime() + deducted * scoreWeek);
  }
  for (const row of rows) {
    if (row.occurredAt > now) break;
    total += Math.max(0, row.delta);
    if (row.revokedAt && row.revokedAt <= now) {
      revoked += Math.max(0, row.delta);
      continue;
    }
    advance(row.occurredAt);
    if (row.delta < 0) completed++;
    state.points = Math.max(0, state.points + row.delta);
    if (state.points < 3) state.restrictedSince = state.nextDecayAt = null;
    else if (!state.restrictedSince) {
      state.restrictedSince = row.occurredAt;
      state.nextDecayAt = new Date(row.occurredAt.getTime() + scoreWeek);
    }
  }
  advance(now);
  return { ...state, total, revoked, adjustment, completed };
}
export const ledgerFields = {
  id: true,
  registrationId: true,
  occurredAt: true,
  delta: true,
  revokedAt: true
} as const;
export const ledgerOrder = [{ occurredAt: 'asc' as const }, { seq: 'asc' as const }];
export function ledger(tx: Tx, accountId: string) {
  return tx.scoreEvent.findMany({ where: { accountId }, select: ledgerFields, orderBy: ledgerOrder });
}
export async function scoreSummary(tx: Tx, accountId: string, now: Date) {
  const { nextDecayAt, restrictedSince, ...data } = replayScores(await ledger(tx, accountId), now);
  return {
    ...data,
    restricted: data.points >= 3,
    ...(nextDecayAt && restrictedSince
      ? {
          restrictedSince,
          nextDecayAt,
          releaseAt: new Date(nextDecayAt.getTime() + (data.points - 3) * scoreWeek)
        }
      : {})
  };
}

async function snapshot(
  tx: Tx,
  accountId: string,
  prior: Standing | null,
  next: Balance,
  now: Date,
  reason: string,
  effectiveAt: Date,
  pending: Delivery[],
  sourceId?: string
) {
  const before = prior?.points ?? 0;
  const version = (prior?.version ?? 0) + 1;
  const data = {
    points: next.points,
    restrictedSince: next.restrictedSince,
    nextDecayAt: next.nextDecayAt,
    version
  };
  const saved = await tx.standing.upsert({
    where: { accountId },
    create: { accountId, ...data },
    update: data
  });
  const change = await tx.scoreChange.create({
    data: {
      accountId,
      version,
      before,
      after: next.points,
      reason,
      effectiveAt,
      recordedAt: now,
      sourceId
    }
  });
  if (before !== next.points || reason === scoreReasons.ABSENT)
    pending.push({
      recipientId: accountId,
      eventKey: 'score:' + change.id,
      source: 'score-change',
      type: '系统',
      subjectId: change.id,
      createdAt: now
    });
  return saved;
}

// All mutations hold the same calendar lock as registration, including the
// worker. A read projects due periods even between two worker ticks.
async function advanceStored(tx: Tx, accountId: string, now: Date, pending: Delivery[]) {
  let current = await tx.standing.findUnique({ where: { accountId } });
  while (current?.nextDecayAt && current.nextDecayAt <= now) {
    const due = current.nextDecayAt;
    const points = current.points - 1;
    current = await snapshot(
      tx,
      accountId,
      current,
      {
        points,
        restrictedSince: points >= 3 ? current.restrictedSince : null,
        nextDecayAt: points >= 3 ? new Date(due.getTime() + scoreWeek) : null
      },
      now,
      '限制期满七天自然减点',
      due,
      pending
    );
  }
  return current;
}

export async function decayAccount(tx: Tx, accountId: string, cutoff: Date, clock?: () => Date) {
  await lock(tx, calendarKey);
  const pending: Delivery[] = [];
  await advanceStored(tx, accountId, clock?.() ?? cutoff, pending);
  await deliverNotices(tx, pending);
}
export type NewScore = {
  kind: Reason;
  accountId: string;
  activityId: string;
  registrationId?: string;
  eventKey: string;
  occurredAt: Date;
};

export function eventData(entry: NewScore, now: Date) {
  return { ...entry, delta: nominal[entry.kind], recordedAt: now };
}

export async function recalculate(
  tx: Tx,
  accountId: string,
  now: Date,
  pending: Delivery[],
  reason: string,
  sourceId: string,
  effectiveAt = now
) {
  const current = await advanceStored(tx, accountId, now, pending);
  const next = replayScores(await ledger(tx, accountId), now);
  await snapshot(tx, accountId, current, next, now, reason, effectiveAt, pending, sourceId);
}

export async function addScore(tx: Tx, entry: NewScore, now: Date, pending: Delivery[]) {
  const event = await tx.scoreEvent.create({ data: eventData(entry, now) });
  await recalculate(tx, entry.accountId, now, pending, scoreReasons[entry.kind], event.id, entry.occurredAt);
  return event;
}

export async function revokeMark(tx: Tx, registrationId: string, now: Date) {
  return tx.scoreEvent.updateMany({
    where: { registrationId, revokedAt: null, kind: { in: ['ABSENT', 'COMPLETE'] } },
    data: { revokedAt: now, version: { increment: 1 } }
  });
}
