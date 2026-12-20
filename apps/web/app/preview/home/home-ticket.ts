import { isMemberId } from '@artzoo/domain';
import { startDeck, type Deck } from '../lotteries/lottery-deck';
import { homeIndex, type Spot } from './home-position';

type TicketList = { page: number; items: { id: string }[] };
export type TicketSpot = Spot & { page: number };

export function resumeDeck(spot?: TicketSpot): Deck {
  if (!spot) return startDeck;
  return { ...startDeck, page: spot.page, index: spot.index };
}

export function frontTicket(data: TicketList | undefined, spot?: TicketSpot): TicketSpot | undefined {
  if (!data?.items.length) return spot;
  const index = homeIndex(
    data.items.map((row) => row.id),
    spot
  );
  const id = data.items[index]!.id;
  if (spot?.id === id && spot.page === data.page && spot.index === index) return spot;
  return { id, page: data.page, index };
}

// Only the active reader follows a ticket. The standby reader must fetch its real page so
// crossing a page boundary never re-requests the same front ticket.
export function homeTicketLocator(spot?: TicketSpot) {
  let current = spot?.id;
  return {
    pin(id: string) {
      current = id;
    },
    clear() {
      current = undefined;
    },
    path(path: string) {
      if (!current || !isMemberId(current) || !path.startsWith('lotteries/page?')) return path;
      const params = new URLSearchParams(path.split('?')[1]);
      if (params.get('category') !== 'home') return path;
      params.set('target', current);
      return 'lotteries/page?' + params;
    }
  };
}
