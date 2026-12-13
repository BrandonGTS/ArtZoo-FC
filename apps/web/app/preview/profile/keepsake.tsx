import { toBeijingParts } from '@artzoo/domain';
import { Stamps, TicketFace } from '../lotteries/ticket';
import ticket from '../lotteries/tickets.module.css';
import book from './ticket-book.module.css';

export type Keepsake = {
  id: string;
  title: string;
  prize: string;
  creator: string;
  drawnAt: string;
  imageUrl?: string;
  stamps?: number;
};

export function Print({ item, shine, miniature }: { item: Keepsake; shine?: boolean; miniature?: boolean }) {
  const { year, month, day } = toBeijingParts(item.drawnAt);
  const date = [year, month, day].map((part) => String(part).padStart(2, '0')).join('.');
  return (
    <article
      className={ticket.ticket + ' ' + book.print}
      data-kind={item.stamps ? 'MONTHLY' : 'ORDINARY'}
      data-miniature={miniature || undefined}
      data-shine={shine ? 'hover' : undefined}
    >
      <TicketFace
        compact
        example
        placeholder
        title={item.title}
        creator={item.creator}
        monthly={!!item.stamps}
        prizes={[{ name: item.prize, quantity: 1, imageUrl: item.imageUrl }]}
      >
        <div className={book.foot}>
          <time dateTime={item.drawnAt}>{date} 开奖</time>
          {item.stamps && <Stamps count={item.stamps} target={item.stamps} />}
        </div>
      </TicketFace>
      <div className={ticket.end}>
        <b className={book.seal}>中奖</b>
      </div>
    </article>
  );
}
