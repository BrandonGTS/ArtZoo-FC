import { calendarKey, checkStart, enrolled } from './astra-activities.js';
import { lock, type Tx, type Prisma } from './astra-client.js';
import { type Delivery, deliverNotices } from './astra-notices.js';
import { addScore, scoredGame } from './astra-score.js';

export function dueSettlements(now: Date): Prisma.ActivityWhereInput {
  return {
    seriesId: null,
    kind: { not: 'offline' },
    canceledAt: null,
    settledAt: null,
    endsAt: { lte: now }
  };
}

// Ordered with checkStart, host changes and disabling an account. A delayed
// worker records both the scheduled end and the time the job actually ran.
export async function settleActivity(tx: Tx, id: string, cutoff: Date, clock?: () => Date) {
  await lock(tx, calendarKey);
  // Replaying through a stale scan time would omit penalties committed while waiting.
  const now = clock?.() ?? cutoff;
  await checkStart(tx, id, now);
  const row = await tx.activity.findUnique({ where: { id } });
  if (!row || !row.checkedAt || row.settledAt || row.canceledAt || !scoredGame(row) || row.endsAt > now)
    return;
  const active = await tx.registration.findMany({
    where: enrolled(id),
    select: { id: true, accountId: true, attendance: true },
    orderBy: { id: 'asc' }
  });
  const pending: Delivery[] = [];
  const missing = active.filter((r) => !r.attendance);
  if (missing.length)
    await tx.attendance.createMany({
      data: missing.map((r) => ({
        registrationId: r.id,
        status: 'ABSENT',
        source: 'AUTO',
        recordedAt: now,
        settledAt: now
      }))
    });
  await tx.attendance.updateMany({
    where: { registrationId: { in: active.map((r) => r.id) }, settledAt: null },
    data: { settledAt: now }
  });
  for (const record of active) {
    if (record.attendance?.settledAt || record.attendance?.status === 'ABSENT') continue;
    await addScore(
      tx,
      {
        activityId: id,
        accountId: record.accountId,
        registrationId: record.id,
        occurredAt: row.endsAt,
        kind: record.attendance ? 'COMPLETE' : 'ABSENT',
        eventKey: 'end:' + record.id
      },
      now,
      pending
    );
  }
  await tx.activity.update({ where: { id }, data: { settledAt: now } });
  await deliverNotices(tx, pending);
}
