'use client';

import { openDetail } from '../list-navigation';
import { ListVisit, useListState } from '../list-history';
import { ConfigProvider } from 'antd';
import Image from 'next/image';
import PreviewImage from '../preview-image';
import Link from 'next/link';
import { useContext, useLayoutEffect, useRef } from 'react';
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
import { categories, directoryPage, type DirectoryMember } from './directory';
import s from './members.module.css';

const visibleJobs = 6;
function screenFor(element: HTMLElement) {
  return element.closest<HTMLElement>('[data-preview-page]');
}

function MemberCard({ person, visit }: { person: DirectoryMember; visit(): void }) {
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
        data-home-card-link={person.id}
        onNavigate={(event) => {
          event.preventDefault();
          visit();
          openDetail(href);
        }}
      >
        <div className={s.banner}>
          <PreviewImage loading="eager" fill alt="" src={person.cover} />
        </div>
        <PreviewImage avatarSize={124} className={s.avatar} loading="eager" alt="" src={person.avatar} />
        <div className={s.name}>
          <h2 title={person.name}>{person.name}</h2>
          <span data-friend={person.membership === '其他亲友' || undefined}>{person.membership}</span>
        </div>
        <div className={s.server}>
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
  const { directory: members, directoryState, logged } = usePreviewAccount();
  const visit = useContext(ListVisit);
  const [category, select] = useListState('category', '全部成员');
  const [query, search] = useListState('query', '');
  const [page, go] = useListState('page', 1);
  const root = useRef<HTMLDivElement>(null);
  const { people, current, totalPages, total } = directoryPage(members, category, query, page);

  // The list visit restores the filters and scroll position when returning from a profile.
  useLayoutEffect(() => {
    const origin = visit?.fields.get('memberCard');
    const el = root.current;
    if (!el || !origin) return;
    const card = Array.from(el.querySelectorAll<HTMLElement>('[data-home-card-link]')).find(
      (link) => link.dataset.homeCardLink === origin
    );
    if (!card) return;
    visit?.fields.delete('memberCard');
    card.focus({ preventScroll: true });
  }, [visit, directoryState.data]);
  function filter(value: string) {
    search(value);
    go(1);
  }

  if (logged && !directoryState.data && directoryState.loading) return <LoadingState />;
  if (logged && directoryState.error) return <ErrorState reset={directoryState.refresh} />;

  return (
    <div ref={root}>
      <ConfigProvider theme={lotteryTheme} button={{ autoInsertSpace: false }}>
        <div className={[home.pageContent, s.page, lotteryTheme.cssVar.key].join(' ')}>
          <PreviewHeader announcement="暂无公告" />
          {!logged ? (
            <p>请先登录后再查看成员名册。</p>
          ) : (
            <>
              <div className={s.toolbar}>
                <div className={s.heading}>
                  <h1>成员名册</h1>
                  <span role="status">共 {total} 人</span>
                </div>
                <CollectionFilters
                  tabs={categories}
                  activeKey={category}
                  onTabChange={(key) => {
                    select(key);
                    go(1);
                  }}
                  query={query}
                  onQueryChange={filter}
                  onSearch={filter}
                  onClear={() => filter('')}
                  placeholder="搜索成员昵称"
                  searchLabel="搜索成员昵称"
                  className={[album.categories, daily.searchField, s.filters].join(' ')}
                />
              </div>
              {people.length ? (
                <div className={s.grid} role="region" aria-label="成员列表">
                  {people.map((person) => (
                    <MemberCard
                      person={person}
                      key={person.id}
                      visit={() => visit?.fields.set('memberCard', person.id)}
                    />
                  ))}
                </div>
              ) : (
                <EmptyList
                  clear={
                    members.length
                      ? () => {
                          select('全部成员');
                          filter('');
                        }
                      : undefined
                  }
                >
                  {members.length ? '没有找到符合条件的成员' : '名册里还没有成员'}
                </EmptyList>
              )}
              <ListPagination
                numbered
                label="成员分页"
                page={current}
                totalPages={totalPages}
                getScrollContainer={screenFor}
                onPageChange={go}
              />
            </>
          )}
        </div>
      </ConfigProvider>
    </div>
  );
}
