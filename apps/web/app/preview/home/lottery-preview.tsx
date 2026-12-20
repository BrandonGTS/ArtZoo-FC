'use client';

import { ConfigProvider } from 'antd';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { deckRow, startDeck, turnDeck } from '../lotteries/lottery-deck';
import { openDetail } from '../list-navigation';
import { usePreviewAccount } from '../profile/preview-account';
import { lotteryTheme, usePreviewTickets } from '../lotteries/preview-tickets';
import Ticket from '../lotteries/ticket';
import ticket from '../lotteries/tickets.module.css';
import { useCardWheel } from './card-carousel';
import home from './home-preview.module.css';

export default function LotteryPreview({ empty, incoming }: { empty?: boolean; incoming?: boolean }) {
  const { access } = usePreviewAccount();
  if (empty || incoming) return <EmptyTicket loading={incoming} />;
  return (
    <ConfigProvider theme={lotteryTheme} button={{ autoInsertSpace: false }}>
      <TicketDeck key={access.accountId} />
    </ConfigProvider>
  );
}

const homePage = (page?: number) => (page ? { category: 'home' as const, page } : undefined);

function TicketDeck() {
  const deck = useRef<HTMLDivElement>(null);
  const gesture = useRef({ x: 0, y: 0 });
  const [position, turn] = useState(startDeck);
  const [failed, fail] = useState(false);
  const { swapped, page, standby, turns } = position;
  const a = usePreviewTickets(homePage(swapped ? standby : page));
  const b = usePreviewTickets(homePage(swapped ? page : standby));
  const [list, adjacent] = swapped ? ([b, a] as const) : ([a, b] as const);
  const { data, notify } = list;
  const total = data?.total ?? 0;
  const reading = !!position.waiting && (list.loading || adjacent.loading);
  const landed =
    position.waiting && data && adjacent.data && !reading
      ? turnDeck(position, data, position.waiting, adjacent.data)
      : undefined;
  if (landed && !landed.waiting) turn(landed);
  else if (position.waiting && !reading && data) {
    fail(true);
    turn({ ...position, waiting: undefined });
  }
  useEffect(() => {
    if (failed) notify('error', '未能继续读取抽奖券，请重新翻券。');
  }, [failed, notify]);
  const stacked = total > 1;
  const layers = stacked ? [-1, 0, 1, 2].filter((depth) => depth < total) : [0];
  const { onWheel, coolDown, locked } = useCardWheel(flip);
  function flip(direction: number) {
    const root = deck.current;
    if (!root || !stacked || locked() || !data || list.busy || reading) return;
    if (root.querySelector('[data-depth="0"]')?.getAnimations().length) return;
    coolDown();
    if (root.contains(document.activeElement)) root.focus({ preventScroll: true });
    const next = turnDeck(position, data, direction, adjacent.loading ? undefined : adjacent.data);
    if (next.waiting && next.standby === standby && !adjacent.loading) {
      adjacent.refresh();
      if (adjacent.data) list.refresh();
    }
    fail(false);
    turn(next);
  }

  if (!total || !data)
    return (
      <EmptyTicket loading={list.loading} retry={list.error && !list.loading ? list.refresh : undefined} />
    );
  return (
    <div
      className={ticket.palette + ' ' + ticket.deck}
      ref={deck}
      data-ticket-stack={stacked || undefined}
      tabIndex={stacked ? 0 : undefined}
      role="group"
      aria-busy={reading}
      aria-label={stacked ? '抽奖券，可横滑、按住 Shift 滚动或按上下方向键翻券' : '抽奖券'}
      onTransitionEnd={({ target, propertyName }) => {
        if (propertyName === 'transform' && target instanceof HTMLElement && target.dataset.depth === '0')
          coolDown();
      }}
      onWheel={stacked ? onWheel : undefined}
      onKeyDown={(e) => {
        if (!stacked || !['ArrowUp', 'ArrowDown'].includes(e.key)) return;
        e.preventDefault();
        flip(e.key === 'ArrowUp' ? 1 : -1);
      }}
      onTouchStart={(e) => {
        gesture.current.x = e.touches[0]!.clientX;
        gesture.current.y = e.touches[0]!.clientY;
      }}
      onTouchEnd={(e) => {
        const { clientX, clientY } = e.changedTouches[0]!;
        const { x, y } = gesture.current;
        if (Math.abs(x - clientX) > Math.max(45, Math.abs(y - clientY))) flip(Math.sign(clientX - x));
      }}
    >
      {a.contextHolder}
      {b.contextHolder}
      {stacked && (
        <span className={home.visuallyHidden} role="status">
          {reading ? '正在读取抽奖券…' : deckRow(position, 0, data)?.title}
        </span>
      )}
      {layers.map((depth) => {
        const row = deckRow(position, depth, data, adjacent.data);
        if (!row) return null;
        return (
          <Ticket
            compact
            key={turns + depth + ':' + row.id}
            depth={depth}
            row={row}
            busy={list.busy}
            blocked={list.offline || list.loading || reading}
            join={() => void list.change(row.id, 'join')}
            open={() => openDetail('/lotteries/' + encodeURIComponent(row.id))}
            revealed={false}
            reveal={list.reveal}
          />
        );
      })}
    </div>
  );
}

function EmptyTicket({ loading, retry }: { loading?: boolean; retry?(): void }) {
  const status = retry ? '抽奖加载失败' : loading ? '正在加载抽奖…' : null;
  return (
    <article className={`${ticket.palette} ${ticket.ticket} ${ticket.homeTicket}`}>
      <div className={ticket.face}>
        <div className={ticket.brand}>
          <em>ArtZoo</em>
          <span />
          公会抽奖
        </div>
        <div className={ticket.homeText}>
          <h2 role={retry ? 'alert' : undefined}>{status ?? '暂无进行中的抽奖'}</h2>
        </div>
      </div>
      <div className={ticket.end}>
        <span aria-hidden="true" className={ticket.homeIcon} />
        {retry && <button onClick={retry}>重新加载</button>}
        {!status && <span className={ticket.homeLink}>历史抽奖 ↗</span>}
      </div>
      {!status && <Link href="/lotteries?category=completed" className={ticket.open} aria-label="历史抽奖" />}
    </article>
  );
}
