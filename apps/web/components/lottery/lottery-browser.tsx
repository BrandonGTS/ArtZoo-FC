'use client';
import { useEffect, useState } from 'react';
import { Button } from 'antd';
import { CollectionFilters, ListPagination } from '../collection-controls';
import { useFeatureHref } from '../feature-route-context';
import { useAuthSession } from '../auth-session';
import { useControlledApiRead } from '../shared/use-api-resource';
import { subscribeCheckinChanges } from '../checkin/checkin-events';
import { ActivityHeading } from '../activities/activity-ui';
import type { LotteryView } from '../../server/lottery/contract';
import { LoadState } from './lottery-ui';
import LotteryCard, { participationLabel } from './lottery-card';

type LotteryList = { items: LotteryView[]; total: number; page: number; pageSize: number };
export default function LotteryBrowser() {
  const { session } = useAuthSession(),
    actor = session?.user;
  const canCreate = actor?.membership === 'MEMBER' || Boolean(actor && actor.adminRole !== 'NONE');
  return (
    <OwnedLotteryBrowser
      key={[actor?.id, actor?.membership, actor?.adminRole].join(':')}
      canCreate={canCreate}
    />
  );
}
export function useLotteryList(path: string | null, userInitiated: boolean, refreshVersion = 0) {
  return useLotteryResource<LotteryList>(path, userInitiated, refreshVersion);
}

export function useLotteryResource<T>(path: string | null, userInitiated: boolean, refreshVersion = 0) {
  const { session, loading: sessionLoading, error: sessionError } = useAuthSession(),
    owner = session?.user?.id ?? null;
  const { snapshot, error, open } = useControlledApiRead<T>(path ?? '', owner);
  useEffect(() => {
    if (!owner || !path) return;
    let request = open(userInitiated);
    let timer: ReturnType<typeof setTimeout> | null = null;
    void request.read();
    const refresh = () => {
      if (document.visibilityState !== 'visible') return;
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        request.dispose();
        request = open(false);
        void request.read();
      }, 50);
    };
    const unsubscribe = subscribeCheckinChanges(owner, refresh);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      request.dispose();
      if (timer !== null) clearTimeout(timer);
      unsubscribe();
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [owner, path, open, userInitiated, refreshVersion]);
  return {
    data: snapshot?.data ?? null,
    error: owner ? error : sessionError || (sessionLoading ? null : '请登录后查看抽奖。'),
    loading: sessionLoading || (!!owner && !!path && !snapshot && !error)
  };
}
function OwnedLotteryBrowser({ canCreate }: { canCreate: boolean }) {
  const featureHref = useFeatureHref();
  const [page, setPage] = useState(1),
    [category, setCategory] = useState('ongoing'),
    [userInitiated, setUserInitiated] = useState(false),
    [query, setQuery] = useState(''),
    [search, setSearch] = useState('');
  const submitSearch = (value: string) => {
    setUserInitiated(true);
    setSearch(value.trim());
    setPage(1);
  };
  const resource = useLotteryList(
    `/api/lotteries?page=${page}&category=${category}&search=${encodeURIComponent(search)}`,
    userInitiated
  );
  return (
    <main className="home-content lottery-content lottery-browser-content" id="main-content">
      <ActivityHeading title="抽奖">
        {canCreate ? (
          <Button type="primary" href={featureHref('/lotteries/new')}>
            发起抽奖
          </Button>
        ) : null}
      </ActivityHeading>
      <CollectionFilters
        query={query}
        onQueryChange={setQuery}
        onSearch={submitSearch}
        onClear={() => {
          setQuery('');
          submitSearch('');
        }}
        searchLabel="搜索抽奖标题"
        placeholder="搜索抽奖标题"
        maxLength={80}
        tabs={[
          { key: 'ongoing', label: '进行中' },
          { key: 'completed', label: '已完成' }
        ]}
        activeKey={category}
        onTabChange={(key) => {
          setUserInitiated(true);
          setCategory(key);
          setPage(1);
        }}
      />
      <LoadState loading={resource.loading} error={resource.error} />
      {!resource.loading && !resource.error && !resource.data?.items.length ? (
        <p>暂无{category === 'ongoing' ? '进行中' : '已完成'}的抽奖。</p>
      ) : null}
      <div className="lottery-grid">
        {resource.data?.items.map((row) => (
          <LotteryCard key={row.id} row={{ ...row, participation: participationLabel(row) }} />
        ))}
      </div>
      {resource.data ? (
        <ListPagination
          page={resource.data.page}
          totalPages={Math.ceil(resource.data.total / resource.data.pageSize)}
          loading={resource.loading}
          onPageChange={(value) => {
            setUserInitiated(true);
            setPage(value);
          }}
          label="抽奖分页"
        />
      ) : null}
    </main>
  );
}
