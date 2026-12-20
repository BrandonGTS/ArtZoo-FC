'use client';

import { closeDetail, openDetail, replaceListParam } from '../list-navigation';
import { useListState } from '../list-history';
import { usePreviewAccount } from '../profile/preview-account';
import { usePathname, useSearchParams } from 'next/navigation';
import { ConfigProvider } from 'antd';
import { Suspense, useState } from 'react';
import { CollectionSearch, CollectionTabs, ListPagination } from '../../../components/collection-controls';
import CreateLotteryDialog from './create-lottery-dialog';
import LotteryDialog, { type TicketView } from './lottery-dialog';
import { lotteryTheme, usePreviewTickets } from './preview-tickets';
import album from '../album/album-preview.module.css';
import daily from '../daily/daily-preview.module.css';
import home from '../home/home-preview.module.css';
import { EmptyList, MissingState } from '../page-state';
import PreviewHeader from '../preview-header';
import Ticket from './ticket';
import { HistoryRow, PendingTicket } from './ticket-history';
import { localPage, participated } from './ticket-state';
import styles from './tickets.module.css';

export default function LotteryBoard({ announcement }: { announcement: string }) {
  const { access } = usePreviewAccount();
  return (
    <ConfigProvider theme={lotteryTheme} button={{ autoInsertSpace: false }}>
      <Suspense>
        <Catalog announcement={announcement} key={access.accountId} />
      </Suspense>
    </ConfigProvider>
  );
}

function Catalog({ announcement }: { announcement: string }) {
  const { access } = usePreviewAccount();
  const params = useSearchParams();
  const path = usePathname();
  const segment = /^\/lotteries\/([^/]+)$/.exec(path)?.[1];
  const creating = segment === 'new';
  const id = creating ? undefined : segment;
  const completed = params.get('category') === 'completed';
  const close = () => closeDetail(completed ? '/lotteries?category=completed' : '/lotteries');
  const [pending, setPending] = useListState('pending', false);
  const scratching = access.signed && pending && !completed;
  const category = completed ? 'completed' : scratching ? 'pending' : 'ongoing';
  const ongoing = category === 'ongoing';
  const [query, setQuery] = useListState('query', '');
  const [search, setSearch] = useListState('search', '');
  const [page, setPage] = useListState('page', 1);
  const [view, setView] = useState<TicketView>('detail');
  const [pinned, setPinned] = useState<string[]>([]);
  const [target, setTarget] = useState<string>();
  const { rows, change, contextHolder, seen, reveal, unavailable } = usePreviewTickets();
  const entries = access.signed ? rows.filter(participated) : [];
  const count = entries.filter((row) => !seen.has(row.id)).length;
  // Keep the just-scratched cards in place until the user leaves this view.
  const queue = entries.filter((row) => !seen.has(row.id) || pinned.includes(row.id));
  const waiting = localPage(queue, search, page, target);
  const list = localPage(
    rows.filter((row) => (row.state === 'OPEN') === ongoing),
    search,
    page
  );
  const current = scratching ? waiting : list;
  const detail = id ? rows.find((row) => row.id === id) : undefined;
  if (id && !detail) return <MissingState target="抽奖" back={close} />;

  function filter(value: string) {
    setTarget(undefined);
    setSearch(value.trim());
    setPage(1);
  }

  function goScratch(id: string) {
    if (!access.signed) return;
    if (detail) close();
    else replaceListParam('category', null);
    setSearch('');
    setQuery('');
    setPinned([]);
    setPending(true);
    setPage(1);
    setTarget(id);
  }

  function ticketProps(id: string) {
    return {
      seen: seen.get(id),
      open(view: TicketView) {
        setView(view);
        openDetail('/lotteries/' + encodeURIComponent(id) + (completed ? '?category=completed' : ''));
      },
      reveal() {
        setPinned((ids) => (ids.includes(id) ? ids : [...ids, id]));
        reveal();
      }
    };
  }
  return (
    <>
      <PreviewHeader announcement={announcement}>
        <div className={home.hero}>
          <h1 className={home.visuallyHidden}>抽奖</h1>
          <div className={home.title} lang="en" aria-hidden="true">
            Guild <em>Lottery</em>
          </div>
        </div>
      </PreviewHeader>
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
            ].filter(({ key }) => access.signed || key !== 'pending')}
            activeKey={category}
            onTabChange={(value) => {
              replaceListParam('category', value === 'completed' ? 'completed' : null);
              setPending(value === 'pending');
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
        {access.canCreateLottery && (
          <button className={styles.create} onClick={() => openDetail('/lotteries/new')}>
            ＋ 发起抽奖
          </button>
        )}
      </div>
      {scratching && waiting.items.length ? (
        <div className={styles.grid + ' ' + styles.palette}>
          {waiting.items.map((row) => (
            <PendingTicket key={row.id} row={row} focus={row.id === target} {...ticketProps(row.id)} />
          ))}
        </div>
      ) : !scratching && list?.items.length ? (
        ongoing ? (
          <div className={styles.grid + ' ' + styles.palette}>
            {list.items.map((row) => (
              <Ticket
                key={row.id}
                row={row}
                join={() => void change(row.id, 'join')}
                open={ticketProps(row.id).open}
                revealed={false}
                reveal={reveal}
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
      {current.total > 0 && (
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
      {creating && (
        <div data-pause-page-wheel>
          <CreateLotteryDialog close={close} />
        </div>
      )}
      {detail && (
        <div data-pause-page-wheel>
          <LotteryDialog
            key={detail.id}
            row={detail}
            view={participated(detail) && !seen.has(detail.id) ? 'sealed' : view}
            busy={false}
            moderate={unavailable}
            change={(action) => change(detail.id, action)}
            scratch={() => (scratching ? close() : goScratch(detail.id))}
            close={close}
          />
        </div>
      )}
    </>
  );
}
