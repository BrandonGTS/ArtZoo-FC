'use client';

import { ConfigProvider } from 'antd';
import Image from 'next/image';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useLayoutEffect, useRef, useState } from 'react';
import { CollectionFilters, ListPagination } from '../../../components/collection-controls';
import DailyToolbarIcon from '../../../components/daily/daily-toolbar-icon';
import HomeCardSurface from '../../../components/home-card-surface';
import { JOBS } from '../../../components/members/job-catalog';
import { lotteryTheme } from '../lotteries/preview-tickets';
import PreviewHeader from '../preview-header';
import Profile from '../profile/profile';
import { usePreviewAccount } from '../profile/preview-account';
import { usePreviewIdentity } from '../profile/preview-identity';
import album from '../album/album-preview.module.css';
import daily from '../daily/daily-preview.module.css';
import home from '../home/home-preview.module.css';
import { categories, directoryPage, directorySamples, type DirectoryMember } from './directory';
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
          window.history.pushState({ fromDirectory: true }, '', href + '?view=' + person.id);
        }}
      >
        <div className={s.banner}>
          <Image unoptimized loading="eager" fill alt="" src={person.cover} />
        </div>
        <Image
          className={s.avatar}
          loading="eager"
          unoptimized
          width={124}
          height={124}
          alt=""
          src={person.avatar}
        />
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
  const { owner, guest, logged } = usePreviewAccount();
  const { member } = usePreviewIdentity();
  const [category, select] = useState('全部成员');
  const [query, search] = useState('');
  const [page, go] = useState(1);
  const root = useRef<HTMLDivElement>(null);
  const previous = useRef<{ id: string; scroll: number }>(null);
  const id = useSearchParams().get('view');
  const members = [{ id: 'owner', ...owner }, { id: 'guest', ...guest }, ...directorySamples];
  const selected = members.find((item) => item.id === id);
  const { people, current, totalPages, total } = directoryPage(members, category, query, page);

  // Keep the directory mounted while reading a card, including browser Back / Forward.
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const screen = screenFor(el);
    if (!screen) return;
    if (id) {
      screen.scrollTop = 0;
      el.querySelector<HTMLButtonElement>('button[data-directory-back]')?.focus({ preventScroll: true });
    } else if (previous.current) {
      screen.scrollTop = previous.current.scroll;
      el.querySelector<HTMLElement>('[data-home-card-link="' + previous.current.id + '"]')?.focus({
        preventScroll: true
      });
    }
  }, [id]);
  function back() {
    if (window.history.state?.fromDirectory) window.history.back();
    else window.history.replaceState(null, '', href);
  }
  function filter(value: string) {
    search(value);
    go(1);
  }

  return (
    <div ref={root}>
      {logged && selected ? (
        <Profile
          key={selected.id}
          back={back}
          visitor={selected.id !== member}
          sample={directorySamples.find((item) => item.id === id)}
        />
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
                          previous.current = { id: person.id, scroll: screen?.scrollTop ?? 0 };
                        }}
                      />
                    ))}
                  </div>
                ) : (
                  <div className={s.empty}>
                    <p>没有找到符合条件的成员</p>
                    <button
                      type="button"
                      onClick={() => {
                        select('全部成员');
                        filter('');
                      }}
                    >
                      查看全部成员
                    </button>
                  </div>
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
