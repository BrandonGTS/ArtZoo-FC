'use client';

import { useListTransition } from '../use-list-transition';
import { useAstra } from '../client';
import { mediaVariant } from '../media-client';
import { useOffline } from '../use-offline';
import { openDetail } from '../list-navigation';
import { ListVisit, useListState } from '../list-history';
import { ConfigProvider } from 'antd';
import Image from 'next/image';
import PreviewImage from '../preview-image';
import Link from 'next/link';
import { useContext, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { CollectionFilters, ListPagination } from '../../../components/collection-controls';
import DailyToolbarIcon from '../../../components/daily/daily-toolbar-icon';
import HomeCardSurface from '../../../components/home-card-surface';
import { JOBS } from '../../../components/members/job-catalog';
import { lotteryTheme } from '../lotteries/preview-tickets';
import { EmptyList, ErrorState, LoadingState } from '../page-state';
import PreviewHeader from '../preview-header';
import { usePreviewAccount } from '../profile/preview-account';
import album from '../album/album-preview.module.css';
import daily from '../daily/daily-preview.module.css';
import home from '../home/home-preview.module.css';
import { allMembers, changeFilter, pageRequest, rememberCard, restoreCard, type MemberPage } from './browse';
import { categories, type DirectoryMember } from './directory';
import s from './members.module.css';

const visibleJobs = 6;
function screenFor(element: HTMLElement) {
  return element.closest<HTMLElement>('[data-preview-page]');
}

function MemberCard({ person, visit }: { person: DirectoryMember; visit(): void }) {
  const serverId = useId();
  const href = '/profile/' + encodeURIComponent(person.id);
  const jobs = JOBS.filter((job) => person.jobs.includes(job.name));
  const moreJobs = jobs.slice(visibleJobs);
  return (
    <HomeCardSurface motionProfile="feed">
      <Link
        className={s.card}
        href={href}
        prefetch={false}
        aria-label={person.name + '的个人主页'}
        aria-describedby={serverId}
        data-home-card-link={person.id}
        onNavigate={(event) => {
          event.preventDefault();
          visit();
          openDetail(href);
        }}
      >
        <div className={s.banner}>
          <PreviewImage
            loading="eager"
            fill
            alt=""
            src={mediaVariant(person.cover, 'thumbnail')}
            style={{ objectPosition: (person.coverX ?? 50) + '% ' + (person.coverY ?? 50) + '%' }}
          />
        </div>
        <PreviewImage
          avatarSize={124}
          className={s.avatar}
          loading="eager"
          alt=""
          src={mediaVariant(person.avatar, 'thumbnail')}
        />
        <div className={s.name}>
          <h2 title={person.name}>{person.name}</h2>
          <span data-friend={person.membership === '其他亲友' || undefined}>{person.membership}</span>
        </div>
        <div id={serverId} className={s.server}>
          <DailyToolbarIcon kind="server" />
          {person.location.join(' · ')}
        </div>
        <p title={person.bio}>
          <span>{person.bio}</span>
        </p>
        <div className={s.jobs}>
          {jobs.slice(0, visibleJobs).map((job) => (
            <Image
              key={job.name}
              src={job.icon}
              title={job.name}
              alt={job.name}
              unoptimized
              width={32}
              height={32}
            />
          ))}
          {moreJobs.length > 0 && (
            <span title={moreJobs.map((job) => job.name).join('、')}>+{moreJobs.length}</span>
          )}
        </div>
      </Link>
    </HomeCardSurface>
  );
}

export default function MembersPage() {
  const { accountId, logged } = usePreviewAccount();
  const offline = useOffline();
  const visit = useContext(ListVisit);
  const root = useRef<HTMLDivElement>(null);
  const [filter, setFilter] = useListState('memberFilters', allMembers);
  const { query, membership, page } = filter;
  const [applied, apply] = useState(query.trim());
  const [paging, keepPages] = useState<number>();
  const path = pageRequest(filter, applied);
  const request = useAstra<MemberPage>(logged && !offline ? path : null, accountId);
  const { error, loading, refresh } = request;
  const { display, beforeSwitch, holding } = useListTransition(
    { data: request.data, filtered: Boolean(query.trim()) || membership !== allMembers.membership },
    !!request.data,
    !request.data && loading && !error,
    accountId
  );
  const { data, filtered } = display;

  useEffect(() => {
    if (path) return;
    const timer = window.setTimeout(() => apply(query.trim()), 220);
    return () => window.clearTimeout(timer);
  }, [path, query]);

  useLayoutEffect(() => {
    const el = root.current;
    if (!visit || !el || !data || loading) return;
    const screen = screenFor(el);
    if (screen) restoreCard(visit.fields, el, screen);
  }, [visit, data, loading]);

  function search(value: string, immediate = false) {
    keepPages(0);
    setFilter(changeFilter(filter, { query: value }));
    if (immediate || !value.trim()) apply(value.trim());
  }

  // Keep the controls mounted while typing and paging, including keyboard focus.
  if (logged && (offline || (!loading && error))) return <ErrorState reset={refresh} />;
  if (logged && loading && paging === undefined) return <LoadingState />;

  return (
    <div ref={root}>
      <ConfigProvider theme={lotteryTheme} button={{ autoInsertSpace: false }}>
        <div className={[home.pageContent, s.page, lotteryTheme.cssVar.key].join(' ')}>
          <PreviewHeader />
          {!logged ? (
            <p>请先登录后再查看成员名册。</p>
          ) : (
            <>
              <div className={s.toolbar}>
                <div className={s.heading}>
                  <h1 tabIndex={-1}>成员名册</h1>
                  <span role="status">{data && '共 ' + data.total + ' 人'}</span>
                </div>
                <CollectionFilters
                  tabs={categories}
                  activeKey={membership}
                  onTabChange={(key) => {
                    beforeSwitch();
                    keepPages(0);
                    setFilter(changeFilter(filter, { membership: key }));
                    apply(query.trim());
                  }}
                  query={query}
                  maxLength={80}
                  onQueryChange={search}
                  onSearch={(value) => search(value, true)}
                  onClear={() => search('', true)}
                  placeholder="搜索成员昵称"
                  searchLabel="搜索成员昵称"
                  className={[album.categories, daily.searchField, s.filters].join(' ')}
                />
              </div>
              {!data ? (
                <EmptyList>正在加载成员名册…</EmptyList>
              ) : data.people.length ? (
                <div
                  className={s.grid}
                  inert={holding}
                  aria-busy={holding}
                  role="region"
                  aria-label="成员列表"
                >
                  {data.people.map((person) => (
                    <MemberCard
                      person={person}
                      key={person.id}
                      visit={() => {
                        const screen = root.current && screenFor(root.current);
                        if (visit && screen) {
                          rememberCard(visit.fields, screen, person.id);
                          visit.fields.set('memberFilters', { ...filter, page: data.current });
                        }
                      }}
                    />
                  ))}
                </div>
              ) : (
                <EmptyList
                  inert={holding}
                  clear={
                    filtered
                      ? () => {
                          keepPages(0);
                          setFilter(allMembers);
                          apply('');
                        }
                      : undefined
                  }
                >
                  {filtered ? '没有找到符合条件的成员' : '名册里还没有成员'}
                </EmptyList>
              )}
              <ListPagination
                numbered
                label="成员分页"
                loading={!data || loading}
                page={data?.current ?? page}
                totalPages={data?.totalPages ?? paging ?? 0}
                getScrollContainer={screenFor}
                onPageChange={(next) => {
                  keepPages(data?.totalPages);
                  setFilter({ ...filter, page: next });
                }}
              />
            </>
          )}
        </div>
      </ConfigProvider>
    </div>
  );
}
