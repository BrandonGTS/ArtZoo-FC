import { lockAll, type Tx } from '@artzoo/db/astra';
import type { NotificationType } from './scope';

export type EventNotice = {
  recipientId: string;
  eventKey: string;
  type: NotificationType;
  source: string;
  actorId?: string;
  subjectId?: string;
  replyId?: string;
  createdAt?: Date;
};

// Producers pass stable event keys and references only. Delivery belongs to the
// business transaction. Lock all recipients together for multi-recipient events.
export async function notifyAll(tx: Tx, events: EventNotice[]): Promise<void> {
  const other = events.filter((item) => item.recipientId !== item.actorId);
  if (!other.length) return;
  const ids = [...new Set(other.map((item) => item.recipientId))];
  await lockAll(
    tx,
    ids.map((key) => 'inbox:' + key)
  );
  const recipients = await tx.account.findMany({
    where: { id: { in: ids }, disabledAt: null },
    select: { id: true }
  });
  const active = new Set(recipients.map((item) => item.id));
  const data = other.filter((item) => active.has(item.recipientId));
  if (data.length) await tx.notification.createMany({ data, skipDuplicates: true });
}

export function notify(tx: Tx, event: EventNotice) {
  return notifyAll(tx, [event]);
}
