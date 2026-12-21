'use client';

import { closeDetail, openDetail, replaceListParam } from '../list-navigation';
import { useListTransition } from '../use-list-transition';
import { useListState } from '../list-history';
import { usePreviewAccount } from '../profile/preview-account';
import { usePathname, useSearchParams } from 'next/navigation';
import { Button, ConfigProvider } from 'antd';
import { startTransition, Suspense, useEffect, useState } from 'react';
import { isMemberId } from '@artzoo/domain';
import { useHydrated } from '../../../components/account/use-hydrated';
import PaperModal from '../../../components/ui/paper-modal';
import { profileDialog } from '../profile/profile-dialog';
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
import { openPendingList } from './draw-ui';
import { ticketPins } from './reveal-client';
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
  const hydrated = useHydrated();
  const [pending, setPending] = useListState('pending', params.get('category') === 'pending');
  const scratching = access.signed && pending && !completed;
  const category = completed ? 'completed' : scratching ? 'pending' : 'ongoing';
  const [query, setQuery] = useListState('query', '');
  const [search, setSearch] = useListState('search', '');
  const [page, setPage] = useListState('page', 1);
  const [view, setView] = useState<{ id: string; mode: TicketView }>();
  const [target, setTarget] = useState<string | undefined>(id);
  const [pins] = useState(ticketPins);
  useEffect(() => {
    if (!scratching) pins.clear();
  }, [pins, scratching]);
  const list = usePreviewTickets({ category, q: search, page, target }, scratching ? pins : undefined);
  const selected = usePreviewTickets(id ? { id } : undefined);
  const { change, contextHolder } = list;
  const { display, holding, beforeSwitch } = useListTransition(
    { data: list.data, category },
    !!list.data,
    !list.data && list.loading && !list.error && !id && !list.offline,
    access.accountId,
    // The public list and the viewer's ticket status are read in sequence.
    340
  );
  const { data, category: visible } = display;
  const rows = data?.items ?? [];
  const count = data?.pending ?? 0;
  const detail = selected.rows[0];
  const close = () =>
    closeDetail(
      completed || (detail && detail.state !== 'OPEN') ? '/lotteries?category=completed' : '/lotteries'
    );
  if (id && (!isMemberId(id) || selected.code === 'NOT_FOUND'))
    return <MissingState target="抽奖" back={close} />;

  function filter(value: string) {
    pins.clear();
    if (scratching && !target && value.trim() === search && page === 1) list.refresh();
    setTarget(undefined);
    setSearch(value.trim());
    setPage(1);
  }

  function goScratch(id: string) {
    if (!access.signed) return;
    pins.clear();
    pins.pin(id);
    openPendingList();
    setSearch('');
    setQuery('');
    setPending(true);
    setPage(1);
    setTarget(id);
  }

  function openTicket(id: string) {
    return (mode: TicketView) => {
      setView({ id, mode });
      openDetail('/lotteries/' + encodeURIComponent(id) + (completed ? '?category=completed' : ''));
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
            onTabChange={(value) =>
              startTransition(() => {
                beforeSwitch();
                pins.clear();
                replaceListParam('category', value === 'completed' ? 'completed' : null);
                setPending(value === 'pending');
                setTarget(undefined);
                setPage(1);
              })
            }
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
      {list.error ? (
        <EmptyList>
          <span role="alert">{list.error}</span>{' '}
          <Button disabled={list.loading} onClick={list.refresh}>
            重试
          </Button>
        </EmptyList>
      ) : !data ? (
        <EmptyList>正在读取抽奖…</EmptyList>
      ) : visible === 'pending' && rows.length ? (
        <div inert={holding} aria-busy={holding} className={styles.grid + ' ' + styles.palette}>
          {rows.map((row) => (
            <PendingTicket
              key={row.id}
              row={row}
              pin={pins.pin}
              focus={row.id === target}
              open={openTicket(row.id)}
            />
          ))}
        </div>
      ) : rows.length ? (
        visible === 'ongoing' ? (
          <div inert={holding} aria-busy={holding} className={styles.grid + ' ' + styles.palette}>
            {rows.map((row) => (
              <Ticket
                key={row.id}
                row={row}
                busy={list.busy}
                blocked={list.offline || (!holding && list.loading)}
                join={() => void change(row.id, 'join')}
                open={openTicket(row.id)}
                revealed={false}
              />
            ))}
          </div>
        ) : (
          <ul inert={holding} aria-busy={holding} className={styles.history + ' ' + styles.palette}>
            {rows.map((row) => (
              <HistoryRow
                key={row.id}
                row={row}
                scratch={() => goScratch(row.id)}
                open={openTicket(row.id)}
              />
            ))}
          </ul>
        )
      ) : (
        <EmptyList
          inert={holding}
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
            : visible === 'pending'
              ? '暂无待揭晓的抽奖券。'
              : visible === 'ongoing'
                ? '暂无进行中的抽奖。'
                : '暂无历史抽奖。'}
        </EmptyList>
      )}
      {data && data.total > 0 && (
        <div className={styles.pagination} inert={holding} aria-busy={holding}>
          <ListPagination
            numbered
            getScrollContainer={(nav) => nav.closest<HTMLElement>('[data-preview-page="lotteries"]')}
            page={data.page}
            totalPages={data.totalPages}
            onPageChange={(next) => {
              setPage(next);
              setTarget(undefined);
            }}
            label="抽奖分页"
          />
        </div>
      )}
      {creating && access.canCreateLottery && hydrated && (
        <div data-pause-page-wheel>
          <CreateLotteryDialog close={close} />
        </div>
      )}
      {id && (
        <TicketRoute
          selected={selected}
          close={close}
          view={view?.id === id ? view.mode : 'detail'}
          scratch={() => (scratching ? close() : goScratch(id))}
        />
      )}
    </>
  );
}

export function HomeTicket({ id }: { id: string }) {
  const selected = usePreviewTickets({ id });
  return (
    <ConfigProvider theme={lotteryTheme} button={{ autoInsertSpace: false }}>
      <TicketRoute
        selected={selected}
        view="detail"
        close={() => closeDetail('/')}
        scratch={() => history.replaceState({}, '', '/lotteries?category=pending')}
      />
    </ConfigProvider>
  );
}

function TicketRoute({
  selected,
  view,
  scratch,
  close
}: {
  selected: ReturnType<typeof usePreviewTickets>;
  view: TicketView;
  scratch(): void;
  close(): void;
}) {
  const hydrated = useHydrated();
  const detail = selected.rows[0];
  return (
    <>
      {selected.contextHolder}
      {!detail && hydrated && (
        <PaperModal {...profileDialog} open title="抽奖详情" onCancel={close} footer={null}>
          {selected.error ? (
            <p role="alert">
              {selected.error} {selected.draft.reason && '处理原因已保留，请重试后重新确认。'}
              <Button disabled={selected.loading} onClick={selected.refresh}>
                重试
              </Button>
            </p>
          ) : (
            <p role="status">正在读取抽奖详情…</p>
          )}
        </PaperModal>
      )}
      {detail && (
        <div data-pause-page-wheel>
          <LotteryDialog
            key={detail.id}
            row={detail}
            view={view}
            busy={selected.busy}
            draft={selected.draft}
            refreshing={selected.loading}
            moderate={(reason) => selected.change(detail.id, 'moderate', reason)}
            change={(action) => selected.change(detail.id, action)}
            scratch={scratch}
            close={close}
          />
        </div>
      )}
    </>
  );
}
