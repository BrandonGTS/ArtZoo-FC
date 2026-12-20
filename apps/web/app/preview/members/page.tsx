'use client';

import { openLayer, closeLayer } from '../list-navigation';
import { useListState } from '../list-history';
import { ConfigProvider } from 'antd';
import Image from 'next/image';
import PreviewImage from '../preview-image';
import Link from 'next/link';
import { useLayoutEffect, useRef } from 'react';
import { CollectionFilters, ListPagination } from '../../../components/collection-controls';
import DailyToolbarIcon from '../../../components/daily/daily-toolbar-icon';
import HomeCardSurface from '../../../components/home-card-surface';
import { JOBS } from '../../../components/members/job-catalog';
import { lotteryTheme } from '../lotteries/preview-tickets';
import { EmptyList, MissingState } from '../page-state';
import PreviewHeader from '../preview-header';
import Profile from '../profile/profile';
import { usePreviewAccount } from '../profile/preview-account';
import { usePreviewIdentity } from '../profile/preview-identity';
import album from '../album/album-preview.module.css';
import daily from '../daily/daily-preview.module.css';
import home from '../home/home-preview.module.css';
import { categories, directoryPage, type DirectoryMember } from './directory';
import s from './members.module.css';

const href = '/preview/members';
const visibleJobs = 6;
function screenFor(element: HTMLElement) {
  return element.closest<HTMLElement>('[data-preview-page]');
}

function MemberCard({ person, visit }: { person: DirectoryMember; visit(): void }) {
  const jobs = JOBS.filter((job) => person.jobs.includes(job.name));
  const moreJobs = jobs.slice(visibleJobs);
  return (
    <HomeCardSurface motionProfile="feed">
      <Link
        className={s.card}
        href={href + '?view=' + person.id}
        prefetch={false}
        aria-label={person.name + '的个人主页'}
        data-home-card-link={person.id}
        onNavigate={(event) => {
          event.preventDefault();
          visit();
          openLayer('view', person.id);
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
  const { directory: members, logged } = usePreviewAccount();
  const { directoryView: id } = usePreviewIdentity();
  const [category, select] = useListState('category', '全部成员');
  const [query, search] = useListState('query', '');
  const [page, go] = useListState('page', 1);
  const root = useRef<HTMLDivElement>(null);
  const [origin, remember] = useListState<{ id: string; scroll: number } | null>('origin', null);
  const previous = useRef(id);
  const selected = members.find((item) => item.id === id);
  const { people, current, totalPages, total } = directoryPage(members, category, query, page);

  // Keep the directory mounted while reading a card, including browser Back / Forward.
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const screen = screenFor(el);
    if (!screen) return;
    const returning = previous.current && !id;
    previous.current = id;
    if (id) {
      screen.scrollTop = 0;
      el.querySelector<HTMLButtonElement>('button[data-directory-back]')?.focus({ preventScroll: true });
    } else if (returning && origin) {
      screen.scrollTop = origin.scroll;
      el.querySelector<HTMLElement>('[data-home-card-link="' + origin.id + '"]')?.focus({
        preventScroll: true
      });
    }
  }, [id, origin]);
  function back() {
    closeLayer('view');
  }
  function filter(value: string) {
    search(value);
    go(1);
  }

  if (logged && id !== null && !selected) return <MissingState target="成员主页" back={back} />;

  return (
    <div ref={root}>
      {logged && selected ? (
        <Profile key={selected.id} memberId={selected.id} back={back} />
      ) : (
        <ConfigProvider theme={lotteryTheme} button={{ autoInsertSpace: false }}>
          <div className={[home.pageContent, s.page, lotteryTheme.cssVar.key].join(' ')}>
            <PreviewHeader announcement="部队相册欢迎投稿，带上你旅途中最喜欢的一帧。" />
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
                        visit={() => {
                          const screen = root.current && screenFor(root.current);
                          remember({ id: person.id, scroll: screen?.scrollTop ?? 0 });
                        }}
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
      )}
    </div>
  );
}
