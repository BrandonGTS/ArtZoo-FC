import type { TicketPage } from './lottery-client';

type Data = Pick<TicketPage, 'items' | 'page' | 'total' | 'pageSize'>;
export type Deck = {
  page: number;
  standby?: number;
  swapped: boolean;
  index: number;
  turns: number;
  waiting?: number;
};
export const startDeck: Deck = { page: 1, swapped: false, index: 0, turns: 0 };

// The two pages keep the front ticket mounted until the adjacent page is ready.
// The page can shrink when a host cancels a draw or a moderator removes it.
function place(data: Data, index: number, depth: number) {
  const first = (data.page - 1) * data.pageSize;
  const current = first + Math.min(index, data.items.length - 1);
  const absolute = (((current + depth) % data.total) + data.total) % data.total;
  return { page: Math.floor(absolute / data.pageSize) + 1, index: absolute % data.pageSize };
}

function compatible(data: Data, other: Data | undefined) {
  return other && data.total === other.total && data.pageSize === other.pageSize;
}

export function turnDeck(deck: Deck, data: Data, direction: number, other?: Data): Deck {
  if (data.total < 2 || !data.items.length) return startDeck;
  const { page, index } = place(data, deck.index, direction);
  const moving = page !== data.page;
  if (moving && (!compatible(data, other) || other?.page !== page || !other.items[index])) {
    return { ...deck, standby: page, waiting: direction };
  }
  const source = moving ? other! : data;
  const ahead = place(source, index, direction * 2);
  const standby = moving ? data.page : ahead.page !== page ? ahead.page : deck.standby;
  return {
    page,
    index,
    standby,
    swapped: moving ? !deck.swapped : deck.swapped,
    turns: deck.turns + direction
  };
}

export function deckRow(deck: Deck, depth: number, data: Data, other?: Data) {
  if (!data.total) return;
  const { page, index } = place(data, deck.index, depth);
  if (page === data.page) return data.items[index];
  if (compatible(data, other) && other?.page === page) return other.items[index];
}
