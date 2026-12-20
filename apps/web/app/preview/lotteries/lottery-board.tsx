'use client';

import { closeLayer, openLayer, replaceListParam } from '../list-navigation';
import { useListState } from '../list-history';
import { usePreviewAccount } from '../profile/preview-account';
import { useSearchParams } from 'next/navigation';
import { ConfigProvider } from 'antd';
import { Suspense, useEffect, useState } from 'react';
import SampleSession from '../lotteries/sample-session';
import { useAuthSession } from '../../../components/auth-session';
import { CollectionSearch, CollectionTabs, ListPagination } from '../../../components/collection-controls';
import { useLotteryResource } from '../../../components/lottery/lottery-browser';
import CreateLotteryDialog from './create-lottery-dialog';
import LotteryDialog, { type TicketView } from './lottery-dialog';
import { lotteryTheme, usePreviewTickets } from './preview-tickets';
import album from '../album/album-preview.module.css';
import daily from '../daily/daily-preview.module.css';
import home from '../home/home-preview.module.css';
import { EmptyList } from '../page-state';
import PreviewHeader from '../preview-header';
import { publishedSample } from './sample-tickets';
import Ticket from './ticket';
import { HistoryRow, PendingTicket } from './ticket-history';
import { localPage, participated } from './ticket-state';
import styles from './tickets.module.css';

function closeCreator() {
  closeLayer('create');
}

export default function LotteryBoard({ announcement }: { announcement: string }) {
  return (
    <SampleSession>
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
    </SampleSession>
  );
}

function MemberTickets() {
  const { session } = useAuthSession();
  return <Catalog key={session?.user?.id ?? 'guest'} />;
}

function Catalog() {
  const { logged, access } = usePreviewAccount();
  const { session, loading, error, refresh } = useAuthSession();
  const actor = session?.user;
  const params = useSearchParams();
  const creating = params.get('create') === '1';
  const canCreate = actor
    ? actor.membership === 'MEMBER' || actor.adminRole !== 'NONE'
    : access.canCreateLottery;

  const [category, setCategory] = useListState(
    'category',
    params.get('category') === 'completed' ? 'completed' : 'ongoing'
  );
  const [query, setQuery] = useListState('query', '');
  const [search, setSearch] = useListState('search', '');
  const [page, setPage] = useListState('page', 1);
  const [detail, setDetail] = useState<{ id: string; view: TicketView }>();
  const [pinned, setPinned] = useState<string[]>([]);
  const [target, setTarget] = useState<string>();
  const ongoing = category === 'ongoing';
  const personal = !!actor || logged;
  const scratching = category === 'pending';
  if (!personal && scratching) {
    setCategory('ongoing');
    setPinned([]);
    setTarget(undefined);
    setPage(1);
    setDetail(undefined);
  }
  const path = `/api/lotteries?page=${page}&category=${category}&search=${encodeURIComponent(search)}`;
  const tickets = usePreviewTickets(scratching ? null : path, ongoing);
  const { data, error: listError, loading: fetching, revision, reload, examples, draw } = tickets;
  const { busy, change, notify, contextHolder, seen } = tickets;
  useEffect(() => {
    if (creating && !canCreate && new URL(location.href).searchParams.has('create')) {
      notify('warning', logged ? '只有正式成员和管理员能发起抽奖。' : '请先登录后再发起抽奖。');
      closeCreator();
    }
    if (!loading && !creating && params.has('category')) replaceListParam('category', null);
  }, [loading, creating, canCreate, params, logged, notify]);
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

  function filter(value: string) {
    setTarget(undefined);
    setSearch(value.trim());
    setPage(1);
  }

  function uncover(id: string, time: number) {
    tickets.reveal(id, time);
    setPinned((ids) => [...ids, id]);
  }

  function goScratch(id: string) {
    if (!personal) return;
    setDetail(undefined);
    setSearch('');
    setQuery('');
    setPinned([]);
    setCategory('pending');
    setPage(1);
    setTarget(id);
    if (actor) reload((n) => n + 1);
  }

  function previewDraw(ticket: (typeof examples)[number]) {
    if (!access.canEnterLottery(ticket.audience)) return;
    if (draw(ticket.id)) goScratch(ticket.id);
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
            ].filter(({ key }) => personal || key !== 'pending')}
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
          <button className={styles.create} onClick={() => openLayer('create', '1')}>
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
              key={access.accountId + id}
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
        <EmptyList
          clear={
            search
              ? () => {
                  setQuery('');
                  filter('');
                }
              : undefined
          }
        >
          {search
            ? '没有找到匹配的抽奖。'
            : scratching
              ? '暂无待揭晓的抽奖券。'
              : ongoing
                ? '暂无进行中的抽奖。'
                : '暂无历史抽奖。'}
        </EmptyList>
      )}
      {current && !problem && (
        <div className={styles.pagination}>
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
        </div>
      )}
      {creating && canCreate && session && !error && (
        <div data-pause-page-wheel>
          <CreateLotteryDialog
            key={access.accountId}
            close={closeCreator}
            published={(sample) => {
              closeCreator();
              setSearch('');
              setQuery('');
              setCategory('ongoing');
              setTarget(undefined);
              setPinned([]);
              setPage(1);
              if (sample) tickets.publish(publishedSample(sample));
              else reload((value) => value + 1);
              notify('success', sample ? '示例抽奖已添加，刷新后恢复' : '抽奖已发布');
            }}
          />
        </div>
      )}
      {detail && (actor || examples.some((item) => item.id === detail.id)) && (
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
                tickets.remove(detail.id);
                notify('success', '已从本页移除示例抽奖');
              } else reload((n) => n + 1);
            }}
          />
        </div>
      )}
    </>
  );
}
