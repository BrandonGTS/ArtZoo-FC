import { createContext, useContext, type ReactNode } from 'react';
import type { Delivery } from './inbox';

export const Received = createContext<Delivery[]>([]);

// The activity and ticket providers append only their current account's notifications.
export function Deliveries({
  items,
  accountId,
  children
}: {
  items: Delivery[];
  accountId: string;
  children: ReactNode;
}) {
  const existing = useContext(Received);
  const incoming = items.filter((item) => item.to === accountId);
  return (
    <Received.Provider value={incoming.length ? [...incoming, ...existing] : existing}>
      {children}
    </Received.Provider>
  );
}
