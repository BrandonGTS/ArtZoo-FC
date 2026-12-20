import { deliverNotices, type Delivery, type Tx } from '@artzoo/db/astra';
import type { NotificationType } from './scope';

export type EventNotice = Delivery & { type: NotificationType };
export function notifyAll(tx: Tx, events: EventNotice[]) {
  return deliverNotices(tx, events);
}

export function notify(tx: Tx, event: EventNotice) {
  return notifyAll(tx, [event]);
}
