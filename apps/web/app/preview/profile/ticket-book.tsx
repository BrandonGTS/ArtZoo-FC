import type { LotteryView } from '@artzoo/domain';
import { useRef, useState, type KeyboardEvent, type PointerEvent, type TouchEvent } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import PaperModal from '../../../components/ui/paper-modal';
import { art, Icon, usePreviewAccount } from './preview-account';
import { usePreviewTickets } from '../lotteries/preview-tickets';
import { Print, type Keepsake } from './keepsake';
import TicketDisplay, { slots } from './ticket-display';
import { formatPreviewDateTime } from '../preview-format';
import ticket from '../lotteries/tickets.module.css';
import { useCardWheel } from '../home/card-carousel';
import home from '../home/home-preview.module.css';
import s from './profile.module.css';
import book from './ticket-book.module.css';

const theme = home.previewDialog + ' ' + ticket.palette;

export function winningKeepsake(row: LotteryView, seen: ReadonlyMap<string, number>): Keepsake | undefined {
  if (row.state !== 'DRAWN' || !row.result || !row.mine.prize || !seen.has(row.id)) return;
  return {
    id: row.id,
    title: row.title,
    prize: row.mine.prize,
    creator: row.creator.displayName || '成员',
    drawnAt: row.result.drawnAt,
    stamps: row.minDays ?? undefined,
    imageUrl: row.prizes.find((prize) => prize.name === row.mine.prize)?.imageUrl
  };
}

export function PrizeNotice({ item, close }: { item: Keepsake; close(): void }) {
  return <Gallery items={[item]} close={close} />;
}

function Gallery({ items, manage, close }: { items: Keepsake[]; manage?(): void; close?(): void }) {
  const [hovered, hover] = useState<number>();
  const [index, setIndex] = useState(0);
  const [view, setView] = useState(!!close);
  const [detailShine, setDetailShine] = useState(false);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const current = items[index]!;
  const multiple = items.length > 1;
  const flip = (step: number) => setIndex((i) => (i + step + items.length) % items.length);
  const { onWheel } = useCardWheel(flip);
  function onKeyDown(e: KeyboardEvent) {
    if (!multiple || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    flip(e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : -1);
  }
  const detailGesture = {
    onPointerEnter(e: PointerEvent) {
      if (e.pointerType === 'mouse') setDetailShine(true);
    },
    onPointerLeave() {
      setDetailShine(false);
    },
    onTouchStart(e: TouchEvent) {
      const point = e.touches[0]!;
      touch.current = e.touches.length === 1 ? { x: point.clientX, y: point.clientY } : null;
    },
    onTouchEnd(e: TouchEvent) {
      const origin = touch.current;
      touch.current = null;
      if (!multiple || !origin) return;
      const point = e.changedTouches[0]!;
      const dx = origin.x - point.clientX;
      if (Math.abs(dx) > Math.max(40, Math.abs(origin.y - point.clientY))) flip(Math.sign(dx));
    }
  };
  let gallery;
  if (!close) {
    gallery = (
      <div className={book.gallery} role="group" aria-label="中奖纪念券">
        {slots.map((label, position) => {
          const item = items[position];
          return (
            <div className={book.position} key={label}>
              {item ? (
                <>
                  <Print item={item} miniature shine={hovered === position && !view} />
                  <button
                    type="button"
                    className={book.zoom}
                    aria-label={'放大查看' + item.title}
                    aria-haspopup="dialog"
                    onPointerEnter={(e) => {
                      if (e.pointerType === 'mouse') hover(position);
                    }}
                    onPointerLeave={() => hover(undefined)}
                    onClick={() => {
                      setIndex(position);
                      setView(true);
                    }}
                  />
                </>
              ) : manage ? (
                <button
                  type="button"
                  className={book.vacant}
                  aria-label={`展示位 ${position + 1}，添加纪念券`}
                  aria-haspopup="dialog"
                  onClick={manage}
                >
                  <span aria-hidden="true">＋</span>
                </button>
              ) : (
                <div className={book.vacant} aria-hidden="true">
                  <svg
                    width="32"
                    height="24"
                    viewBox="0 0 32 24"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    fill="none"
                  >
                    <path d="M4 3h24a2 2 0 0 1 2 2v4a3 3 0 0 0 0 6v4a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-4a3 3 0 0 0 0-6V5a2 2 0 0 1 2-2Z" />
                    <path d="M22 3v18" strokeDasharray="3 2" />
                  </svg>
                </div>
              )}
            </div>
          );
        })}
      </div>
    );
  }
  return (
    <>
      {gallery}
      <PaperModal
        open={view}
        destroyOnHidden
        title="纪念券详情"
        width={680}
        footer={null}
        onCancel={close ?? (() => setView(false))}
        className={theme}
        wrapProps={{ onKeyDown }}
      >
        <div className={book.detail}>
          <div
            data-wheel-cards={multiple || undefined}
            onWheel={multiple ? onWheel : undefined}
            {...detailGesture}
          >
            <Print key={current.id} item={current} shine={detailShine && view} />
          </div>
          <p className={book.caption}>
            {current.creator} 发起 · {formatPreviewDateTime(current.drawnAt).label} 开奖
          </p>
          {multiple && (
            <span className={home.visuallyHidden} role="status">
              {current.title}
            </span>
          )}
        </div>
      </PaperModal>
    </>
  );
}

export default function TicketBook({
  visitor,
  memberId,
  displayed = []
}: {
  visitor: boolean;
  empty?: string;
  memberId: string;
  displayed?: Keepsake[];
}) {
  const { access } = usePreviewAccount();
  const { rows, seen, contextHolder, unavailable } = usePreviewTickets();
  const [editing, edit] = useState(false);
  const mine = !visitor && access.signed && memberId === access.accountId;
  const collection: Keepsake[] = mine ? rows.flatMap((row) => winningKeepsake(row, seen) ?? []) : [];
  const visible = displayed.slice(0, slots.length);
  const close = () => edit(false);
  return (
    <section className={ticket.palette + ' ' + s.book}>
      {contextHolder}
      <div className={s.heading}>
        <h2>纪念票册</h2>
        {mine && visible.length > 0 && (
          <button onClick={() => edit(true)}>
            <Icon name="manage" />
            管理展示
          </button>
        )}
      </div>
      {visible.length ? (
        <Gallery
          items={visible}
          manage={mine ? () => edit(true) : undefined}
          key={visible.map((row) => row.id).join(',')}
        />
      ) : (
        <div className={s.empty}>
          <Image unoptimized width={228} height={148} src={art + 'album.webp'} alt="" />
          <h3>
            {!mine
              ? '这里还没有展示的纪念券'
              : !collection.length
                ? '等待你的第一份幸运'
                : '还没有展示中奖券'}
          </h3>
          {mine &&
            (!collection.length ? (
              <Link href="/lotteries">去看看抽奖</Link>
            ) : (
              <>
                <p>只有你选中的券会出现在主页上</p>
                <button onClick={() => edit(true)}>选择展示</button>
              </>
            ))}
        </div>
      )}
      {mine && editing && (
        <TicketDisplay
          collection={collection}
          selected={visible.map((row) => row.id)}
          save={() => {
            unavailable();
            return false;
          }}
          close={close}
        />
      )}
    </section>
  );
}
