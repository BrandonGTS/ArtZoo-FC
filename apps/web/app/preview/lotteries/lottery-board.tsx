'use client';

import { useSearchParams } from 'next/navigation';
import { ConfigProvider } from 'antd';
import { Suspense, useEffect, useRef, useState } from 'react';
import { AuthSessionProvider, useAuthSession } from '../../../components/auth-session';
import { accountRequest, errorDetail } from '../../../components/account/api';
import { CollectionSearch, CollectionTabs, ListPagination } from '../../../components/collection-controls';
import { useLotteryList, useLotteryResource } from '../../../components/lottery/lottery-browser';
import CreateLotteryDialog from './create-lottery-dialog';
import LotteryDialog, { type TicketView } from './lottery-dialog';
import { artzooTheme } from '../../../components/providers';
import { useFeedbackMessage } from '../../../components/use-feedback-message';
import album from '../album/album-preview.module.css';
import daily from '../daily/daily-preview.module.css';
import home from '../home/home-preview.module.css';
import PreviewHeader from '../preview-header';
import { drawSample, enterSample, publishedSample, samples } from './sample-tickets';
import Ticket from './ticket';
import { HistoryRow, PendingTicket } from './ticket-history';
import {
  localPage,
  nextAttempt,
  participated,
  readReveals,
  type Attempt,
  type LotteryAction
} from './ticket-state';
import styles from './tickets.module.css';

// Expose the same AntD tokens on the ticket grids and the portal dialogs.
const lotteryTheme = { ...artzooTheme, cssVar: { key: styles.palette } };

export default function LotteryBoard({ announcement }: { announcement: string }) {
  return (
    <AuthSessionProvider>
      <ConfigProvider theme={lotteryTheme} button={{ autoInsertSpace: false }}>
        <PreviewHeader announcement={announcement}>
          <div className={home.hero}>
            <h1 className={home.visuallyHidden}>抽奖</h1>
            <div className={home.title} lang="en" aria-hidden="true">
              Guild <em>Lottery</em>
            </div>
          </div>
        </PreviewHeader>
        <Suspense>
          <MemberTickets />
        </Suspense>
      </ConfigProvider>
    </AuthSessionProvider>
  );
}

function MemberTickets() {
  const { session } = useAuthSession();
  return <Catalog key={session?.user?.id ?? 'guest'} />;
}

function Catalog() {
  const { session, loading, error, refresh, openLogin } = useAuthSession();
  const actor = session?.user;
  const creating = useSearchParams().get('create') === '1';
  const canCreate = !actor || actor.membership === 'MEMBER' || actor.adminRole !== 'NONE';

  function closeCreator() {
    window.history.replaceState(null, '', '/preview/lotteries');
  }
  const [category, setCategory] = useState('ongoing');
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [revision, reload] = useState(0);

  const [examples, setExamples] = useState(samples);
  const [detail, setDetail] = useState<{ id: string; view: TicketView }>();
  const [seen, setSeen] = useState(() => readReveals(actor?.id));
  const [pinned, setPinned] = useState<string[]>([]);
  const [target, setTarget] = useState<string>();
  const [busy, setBusy] = useState<string[]>([]);
  const pending = useRef(new Map<string, Attempt>());
  const { notify, contextHolder } = useFeedbackMessage();
  const ongoing = category === 'ongoing';
  const scratching = category === 'pending';
  const path = `/api/lotteries?page=${page}&category=${category}&search=${encodeURIComponent(search)}`;
  const {
    data,
    error: listError,
    loading: fetching
  } = useLotteryList(scratching ? null : path, false, revision);
  const draws = useLotteryResource<{ id: string; title: string }[]>(
    '/api/lotteries?view=my-draws',
    false,
    revision
  );
  const entries = actor ? (draws.data ?? []) : examples.filter(participated);
  const count = entries.filter((row) => !seen.has(row.id)).length;
  // Keep the just-scratched cards in place until the user leaves this view.
  const queue = entries.filter((row) => !seen.has(row.id) || pinned.includes(row.id));
  const waiting = localPage(queue, search, page, target);
  const list = actor
    ? data
    : localPage(
        examples.filter((row) => (row.state === 'OPEN') === ongoing),
        search,
        page
      );
  const current = scratching ? waiting : list;

  // Re-read around the scheduled time. Only the server can declare the draw complete.
  useEffect(() => {
    if (!ongoing || !data?.items.length) return;
    const remaining = Math.min(
      ...data.items.map((row) => Date.parse(row.drawAt) - Date.parse(row.serverNow))
    );
    const timer = setTimeout(
      () => reload((value) => value + 1),
      remaining > 0 ? Math.min(remaining, 86400000) : 10000
    );
    return () => clearTimeout(timer);
  }, [data, ongoing, revision]);

  async function change(id: string, action: LotteryAction) {
    if (!actor) {
      setExamples((items) =>
        items.map((row) => {
          if (row.id !== id) return row;
          if (action === 'join') return enterSample(row);
          return { ...row, mine: { ...row.mine, state: 'WITHDRAWN' as const, joinedAt: null } };
        })
      );
      return true;
    }
    if (busy.includes(id)) return false;
    const command = id + '/' + action;
    const attempt = nextAttempt(action, pending.current.get(id));
    pending.current.set(id, attempt);
    setBusy((ids) => [...ids, id]);
    try {
      await accountRequest('/api/lotteries/' + command, {
        method: 'POST',
        body: { idempotencyKey: attempt.key }
      });
      pending.current.delete(id);
      if (action !== 'join') notify('success', action === 'cancel' ? '抽奖已取消' : '已退出抽奖');
      return true;
    } catch (failure) {
      notify('error', errorDetail(failure).message);
      return false;
    } finally {
      setBusy((ids) => ids.filter((item) => item !== id));
      reload((value) => value + 1);
    }
  }

  function filter(value: string) {
    setTarget(undefined);
    setSearch(value.trim());
    setPage(1);
  }

  function uncover(id: string, time: number) {
    setSeen((previous) => new Map(previous).set(id, time));
    setPinned((ids) => [...ids, id]);
    if (actor) {
      try {
        localStorage.setItem('artzoo:revealed:' + actor.id + ':' + id, String(time));
      } catch {
        // Keep reveals in memory if storage is unavailable.
      }
    }
  }

  function goScratch(id: string) {
    setDetail(undefined);
    setSearch('');
    setQuery('');
    setPinned([]);
    setCategory('pending');
    setPage(1);
    setTarget(id);
    if (actor) reload((n) => n + 1);
  }

  function previewDraw(ticket: (typeof samples)[number]) {
    setExamples((items) => [drawSample(ticket), ...items.filter((item) => item.id !== ticket.id)]);
    goScratch(ticket.id);
  }

  const problem = actor ? (scratching ? draws.error : listError) : error;
  function ticketProps(id: string) {
    return {
      owner: actor?.id,
      seen: seen.get(id),
      open: (view: TicketView) => setDetail({ id, view }),
      reveal: (time: number) => uncover(id, time)
    };
  }
  return (
    <>
      {contextHolder}
      <div className={styles.tools + ' ' + styles.palette}>
        <div className={home.subtitle + ' ' + styles.categories}>
          <CollectionTabs
            variant="secondary"
            className={album.categories}
            tabs={[
              { key: 'ongoing', label: '进行中' },
              {
                key: 'pending',
                label: <>待揭晓{count > 0 && <span className={styles.badge}>{count}</span>}</>
              },
              { key: 'completed', label: '历史抽奖' }
            ]}
            activeKey={category}
            onTabChange={(value) => {
              setCategory(value);
              if (actor && value === 'pending') reload((n) => n + 1);
              setPinned([]);
              setTarget(undefined);
              setPage(1);
            }}
          />
        </div>
        <CollectionSearch
          className={daily.searchField}
          query={query}
          onQueryChange={setQuery}
          onSearch={filter}
          onClear={() => {
            setQuery('');
            filter('');
          }}
          maxLength={80}
          searchLabel="搜索抽奖标题"
          placeholder="搜索抽奖"
        />
        {canCreate && (
          <button
            className={styles.create}
            onClick={() => window.history.pushState(null, '', '/preview/lotteries?create=1')}
          >
            ＋ 发起抽奖
          </button>
        )}
      </div>
      {problem ? (
        <p role="alert">
          {problem}{' '}
          <button onClick={() => (actor ? reload((value) => value + 1) : void refresh().catch(() => {}))}>
            重试
          </button>
        </p>
      ) : (loading && !session) || (actor && (scratching ? draws.loading : fetching)) ? (
        <p role="status">正在加载抽奖券…</p>
      ) : scratching && waiting.items.length ? (
        <div className={styles.grid + ' ' + styles.palette}>
          {waiting.items.map(({ id }) => (
            <PendingTicket
              key={id}
              id={id}
              focus={id === target}
              example={actor ? undefined : examples.find((row) => row.id === id)}
              {...ticketProps(id)}
            />
          ))}
        </div>
      ) : !scratching && list?.items.length ? (
        ongoing ? (
          <div className={styles.grid + ' ' + styles.palette}>
            {list.items.map((row) => (
              <Ticket
                key={row.id}
                row={row}
                owner={actor?.id}
                busy={busy.includes(row.id)}
                join={() => void change(row.id, 'join')}
                open={(view) => setDetail({ id: row.id, view })}
                drawn={() => previewDraw(row)}
                revealed={false}
                reveal={(time) => uncover(row.id, time)}
              />
            ))}
          </div>
        ) : (
          <ul className={styles.history + ' ' + styles.palette}>
            {list.items.map((row) => (
              <HistoryRow key={row.id} row={row} scratch={() => goScratch(row.id)} {...ticketProps(row.id)} />
            ))}
          </ul>
        )
      ) : (
        <p role="status" className={styles.empty}>
          {search
            ? '没有找到匹配的抽奖。'
            : scratching
              ? '暂无待揭晓的抽奖券。'
              : ongoing
                ? '暂无进行中的抽奖。'
                : '暂无历史抽奖。'}
        </p>
      )}
      {current && !problem && (
        <ListPagination
          numbered
          getScrollContainer={(nav) => nav.closest<HTMLElement>('[data-preview-page="lotteries"]')}
          page={current.page}
          totalPages={Math.ceil(current.total / current.pageSize)}
          onPageChange={(next) => {
            setPage(next);
            setTarget(undefined);
          }}
          label="抽奖分页"
        />
      )}
      {!actor && session && (
        <p className={styles.demo}>
          示例抽奖 · <button onClick={() => openLogin(null)}>登录查看公会抽奖</button>
        </p>
      )}
      {creating && session && !error && (
        <div data-pause-page-wheel>
          <CreateLotteryDialog
            close={closeCreator}
            published={(sample) => {
              closeCreator();
              setSearch('');
              setQuery('');
              setCategory('ongoing');
              setTarget(undefined);
              setPinned([]);
              setPage(1);
              if (sample) setExamples((rows) => [publishedSample(sample), ...rows]);
              else reload((value) => value + 1);
              notify('success', sample ? '示例抽奖已添加，刷新后恢复' : '抽奖已发布');
            }}
          />
        </div>
      )}
      {detail && (
        <div data-pause-page-wheel>
          <LotteryDialog
            key={detail.id}
            id={detail.id}
            view={detail.view}
            example={actor ? undefined : examples.find((row) => row.id === detail.id)}
            busy={busy.includes(detail.id)}
            change={(action) => change(detail.id, action)}
            scratch={() => (scratching ? setDetail(undefined) : goScratch(detail.id))}
            close={() => setDetail(undefined)}
            removed={() => {
              setDetail(undefined);
              if (current && current.page > 1 && current.items.length === 1) setPage(current.page - 1);
              if (!actor) {
                setExamples((items) => items.filter((row) => row.id !== detail.id));
                notify('success', '已从本页移除示例抽奖');
              } else reload((n) => n + 1);
            }}
          />
        </div>
      )}
    </>
  );
}
