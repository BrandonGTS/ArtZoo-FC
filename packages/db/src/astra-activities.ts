import { lock, type Activity, type Tx } from './astra-client.js';
import { deliverNotices, type Delivery } from './astra-notices.js';

export const calendarKey = 'activity-calendar';
export const activeCount = { _count: { select: { registrations: { where: { endedAt: null } } } } } as const;
export const enrolled = (activityId: string) => ({ activityId, endedAt: null });

export function activityNotice(
  row: Activity,
  source: string,
  recipientId: string,
  createdAt: Date,
  actorId?: string
): Delivery {
  return {
    source,
    recipientId,
    actorId,
    createdAt,
    subjectId: row.id,
    eventKey: [source, row.id, row.scheduleVersion, row.rosterVersion].join(':'),
    type: recipientId === row.creatorId ? '我的招募' : '我的报名'
  };
}

// The caller holds the calendar lock, then delivers all pending notices in one
// sorted recipient pass. Larger changes (series or disabling an account) use
// the same transition, so an interrupted transaction cannot leave live seats.
export async function cancelActivity(
  tx: Tx,
  row: Activity,
  now: Date,
  cause: 'HOST' | 'AUTOMATIC' | 'DISABLED' | 'SERIES',
  pending: Delivery[],
  actorId?: string
) {
  const where = enrolled(row.id);
  const registrations = await tx.registration.findMany({ where, select: { accountId: true } });
  const updated = await tx.activity.update({
    where: { id: row.id, canceledAt: null },
    data: {
      canceledAt: now,
      cancelCause: cause,
      checkedAt: now,
      scheduleVersion: { increment: 1 },
      rosterVersion: { increment: 1 }
    }
  });
  await tx.registration.updateMany({
    where,
    data: { exit: 'CANCELED', endedAt: now, version: { increment: 1 } }
  });
  const recipients = new Set(registrations.map((r) => r.accountId));
  const automatic = cause === 'AUTOMATIC';
  if (automatic) recipients.add(row.creatorId);
  for (const key of recipients)
    pending.push(
      activityNotice(updated, automatic ? 'activity-auto' : 'activity-canceled', key, now, actorId)
    );
  return updated;
}

export async function checkStart(tx: Tx, id: string, now: Date) {
  await lock(tx, calendarKey);
  const row = await tx.activity.findUnique({ where: { id }, include: activeCount });
  if (!row || row.startsAt > now || row.checkedAt || row.canceledAt) return;
  if (
    row.kind !== 'offline' &&
    !row.continuedAt &&
    row.capacity !== null &&
    row._count.registrations < row.capacity
  ) {
    const pending: Delivery[] = [];
    await cancelActivity(tx, row, now, 'AUTOMATIC', pending);
    await deliverNotices(tx, pending);
  } else {
    await tx.activity.update({ where: { id }, data: { checkedAt: now } });
  }
}
