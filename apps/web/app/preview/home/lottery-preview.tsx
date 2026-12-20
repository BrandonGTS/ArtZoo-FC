'use client';

import { ConfigProvider } from 'antd';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { accountRequest, errorDetail } from '../../../components/account/api';
import { beijingPickerTimestamp } from '../../../components/beijing-picker';
import { checkinChanged } from '../../../components/checkin/checkin-events';
import { useLotteryList, useLotteryResource } from '../../../components/lottery/lottery-browser';
import { useFeedbackMessage } from '../../../components/use-feedback-message';
import type { CheckinSummary } from '../../../server/checkin/contract';
import { usePreviewAccount } from '../profile/preview-account';
import SampleSession from '../lotteries/sample-session';
import { useAuthSession } from '../../../components/auth-session';
import LotteryDialog, { type TicketView } from '../lotteries/lottery-dialog';
import { lotteryTheme, usePreviewTickets } from '../lotteries/preview-tickets';
import Ticket from '../lotteries/ticket';
import { PendingTicket } from '../lotteries/ticket-history';
import ticket from '../lotteries/tickets.module.css';
import { useCardWheel } from './card-carousel';

export default function LotteryPreview({ empty, incoming }: { empty: boolean; incoming?: boolean }) {
  if (empty || incoming) return <EmptyTicket loading={incoming} />;
  return (
    <ConfigProvider theme={lotteryTheme} button={{ autoInsertSpace: false }}>
      <SampleSession>
        <FeaturedTicket />
      </SampleSession>
    </ConfigProvider>
  );
}

function FeaturedTicket() {
  const { session, error, loading, refresh } = useAuthSession();
  if (error) return <EmptyTicket retry={() => void refresh().catch(() => {})} />;
  if (loading) return <EmptyTicket loading />;
  return <TicketDeck key={session?.user?.id} owner={session?.user?.id} />;
}

const path = (page: number) => `/api/lotteries?page=${page}&category=ongoing`;
function TicketDeck({ owner }: { owner?: string }) {
  const [detail, setDetail] = useState<{ id: string; view: TicketView }>();
  const { access } = usePreviewAccount();
  const [results, setResults] = useState<Record<string, string | undefined>>({});
  const result = results[access.accountId];
  const show = (id?: string) => setResults((prev) => ({ ...prev, [access.accountId]: id }));
  const deck = useRef<HTMLDivElement>(null);
  const gesture = useRef({ x: 0, y: 0 });
  type Page = ReturnType<typeof useLotteryList>['data'];
  const [{ page, index, turns }, turn] = useState({ page: 1, index: 0, turns: 0 });
  // Keep the moving tickets mounted while the next API page refreshes.
  const [buffer, keep] = useState<Page[]>([]);
  const list = usePreviewTickets(path(page), true);
  const { examples, draw, reload, busy, change, contextHolder } = list;
  const cached = buffer.find((item) => item?.page === page) ?? null;
  const data = list.data ?? (list.loading ? cached : null);
  const open = owner ? (data?.items ?? []) : examples.filter((row) => row.state === 'OPEN');
  const total = data?.total ?? open.length;
  const size = data?.pageSize ?? open.length;
  const offset = Math.min(index, open.length - 1);
  const position = ((data?.page ?? 1) - 1) * size + offset;
  const failed = owner && list.error;
  const stacked = total > 1 && !result && !failed;
  const wrap = (n: number) => (position + n + total) % total;
  const pageOf = (n: number) => Math.floor(wrap(n) / size) + 1;
  const edge = open.length - offset;
  const adjacent = pageOf(edge <= 2 ? edge : offset === 0 ? -1 : 0);
  const preload = total > size && adjacent !== page ? path(adjacent) : null;
  const near = useLotteryList(preload, false, list.revision);
  const order = (items: typeof open) =>
    items.slice().sort((a, b) => Number(b.kind === 'MONTHLY') - Number(a.kind === 'MONTHLY'));
  const rows = order(open);
  const pages = [near.data, ...buffer];
  const layers = stacked ? [-1, 0, 1, 2].filter((depth) => depth < total) : [0];

  const { onWheel, coolDown, locked } = useCardWheel(flip);
  function flip(direction: number) {
    const root = deck.current;
    if (!root || !stacked || detail || locked()) return;
    if (root.querySelector('[data-depth="0"]')?.getAnimations().length) return;
    coolDown();
    if (root.contains(document.activeElement)) root.focus({ preventScroll: true });
    const next = pageOf(direction);
    if (next !== page) keep([data, near.data]);
    turn({ page: next, index: wrap(direction) % size, turns: turns + direction });
  }
  const example = (id: string) => (owner ? undefined : examples.find((item) => item.id === id));

  if (result && !owner && !example(result)) show(undefined);
  function scratch(id: string) {
    setDetail(undefined);
    show(id);
  }

  return (
    <div
      className={ticket.palette + ' ' + ticket.deck}
      ref={deck}
      data-ticket-stack={stacked || list.loading || undefined}
      tabIndex={stacked ? 0 : undefined}
      role="group"
      aria-label={stacked ? '抽奖券，可横滑、按住 Shift 滚动或按上下方向键翻券' : '抽奖券'}
      onTransitionEnd={({ target, propertyName }) => {
        if (propertyName === 'transform' && target instanceof HTMLElement && target.dataset.depth === '0')
          coolDown();
      }}
      onWheel={stacked && !detail ? onWheel : undefined}
      onKeyDown={(e) => {
        if (!stacked || detail || !['ArrowUp', 'ArrowDown'].includes(e.key)) return;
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
      {contextHolder}
      {result && (
        <button className={ticket.back} onClick={() => show(undefined)}>
          返回抽奖券
        </button>
      )}
      {result ? (
        <PendingTicket
          compact
          id={result}
          key={access.accountId + result}
          owner={owner}
          example={example(result)}
          seen={list.seen.get(result)}
          open={(view) => setDetail({ id: result, view })}
          reveal={(time) => list.reveal(result, time)}
        />
      ) : open.length && !failed ? (
        layers.map((depth) => {
          const source = pageOf(depth);
          const other = pages.find((item) => item?.page === source);
          const items = !owner || source === data?.page ? rows : other && order(other.items);
          const row = items?.[wrap(depth) % size];
          if (!row) return null;
          return (
            <Ticket
              compact
              key={turns + depth + ':' + row.id}
              depth={depth}
              row={row}
              owner={owner}
              busy={busy.includes(row.id)}
              checkin={
                !depth && owner && row.month && row.minDays ? (
                  <Checkin owner={owner} month={row.month} target={row.minDays} />
                ) : null
              }
              join={() => void change(row.id, 'join')}
              open={(view) => setDetail({ id: row.id, view })}
              drawn={() => {
                if (draw(row.id)) scratch(row.id);
              }}
              revealed={false}
              reveal={(time) => list.reveal(row.id, time)}
            />
          );
        })
      ) : (
        <EmptyTicket loading={list.loading} retry={failed ? () => reload((n) => n + 1) : undefined} />
      )}
      {detail && (owner || example(detail.id)) && (
        <div data-pause-page-wheel>
          <LotteryDialog
            key={detail.id}
            id={detail.id}
            view={detail.view}
            example={example(detail.id)}
            busy={busy.includes(detail.id)}
            change={(action) => change(detail.id, action)}
            scratch={() => scratch(detail.id)}
            close={() => setDetail(undefined)}
            removed={() => {
              setDetail(undefined);
              show(undefined);
              if (owner) reload((n) => n + 1);
              else list.remove(detail.id);
            }}
          />
        </div>
      )}
    </div>
  );
}

function Checkin({ owner, month, target }: { owner: string; month: string; target: number }) {
  const [revision, refresh] = useState(0);
  const { data, error } = useLotteryResource<CheckinSummary>('/api/me/check-in', false, revision);
  const { notify, contextHolder } = useFeedbackMessage();
  const [busy, setBusy] = useState(false);
  const [signed, setSigned] = useState<string>();
  useEffect(() => {
    if (!data) return;
    const midnight = beijingPickerTimestamp(data.today + 'T00:00:00') + 86400000;
    const delay = Math.max(0, midnight - Date.parse(data.serverNow)) + 100;
    const timer = window.setTimeout(() => refresh((n) => n + 1), delay);
    return () => window.clearTimeout(timer);
  }, [data]);

  const retry = () => refresh((n) => n + 1);
  if (error) return <button onClick={retry}>重试签到查询</button>;
  if (!data) return <strong>查询中…</strong>;
  if (data.month !== month) return <strong>{Number(month.slice(5))} 月签到</strong>;
  const done = data.checkedInToday || signed === data.today;
  async function sign() {
    if (busy || done) return;
    setBusy(true);
    try {
      const result = await accountRequest<CheckinSummary>('/api/me/check-in', { method: 'POST', body: {} });
      setSigned(result.today);
      checkinChanged(owner, result.month);
    } catch (failure) {
      notify('error', errorDetail(failure).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {contextHolder}
      <button className={ticket.tear} disabled={busy || done} onClick={sign}>
        <strong>{`${data.count} / ${target}`}</strong>
        {done ? '今日已签到' : busy ? '签到中…' : '点击签到'}
      </button>
    </>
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
      {!status && (
        <Link href="/preview/lotteries?category=completed" className={ticket.open} aria-label="历史抽奖" />
      )}
    </article>
  );
}
