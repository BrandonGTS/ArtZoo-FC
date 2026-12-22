'use client';

import { useListTransition } from '../use-list-transition';
import { useListScroll, useListState } from '../list-history';
import { ConfigProvider } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { CollectionTabs, ListPagination } from '../../../components/collection-controls';
import { usePersonalActivities } from './use-personal-activities';
import PersonalDetail, { PersonalState } from './personal-detail';
import { activityStatusLabels } from '../activities/preview-activity-status-tag';
import { lotteryTheme } from '../lotteries/preview-tickets';
import PreviewHeader from '../preview-header';
import MenuIcon from '../profile/menu-icon';
import PersonalActivityRow from '../profile/personal-activity-row';
import { usePreviewAccount } from '../profile/preview-account';
import { categories } from './activity-list';
import album from '../album/album-preview.module.css';
import home from '../home/home-preview.module.css';
import members from '../members/members.module.css';
import messages from '../messages/messages.module.css';
import profile from '../profile/profile-content.module.css';
import s from './my-activities.module.css';

const announcement = '暂无公告';

export default function MyActivitiesPage() {
  const { access } = usePreviewAccount();
  return (
    <ConfigProvider theme={lotteryTheme} button={{ autoInsertSpace: false }}>
      <div className={[home.pageContent, lotteryTheme.cssVar.key, s.page].join(' ')}>
        {access.signed ? (
          <MyActivities key={access.accountId} />
        ) : (
          <div>
            <PreviewHeader announcement={announcement} />
            <p>请先登录后再查看我的活动。</p>
          </div>
        )}
      </div>
    </ConfigProvider>
  );
}

function MyActivities() {
  const [category, select] = useListState('category', '全部');
  const [history, setHistory] = useListState('history', false);
  const [requested, go] = useListState('requested', 1);
  const scroll = useRef<HTMLDivElement>(null);
  const {
    list: current,
    loading,
    error,
    refresh,
    open,
    close,
    selectedId
  } = usePersonalActivities(scroll, 'mine', history, category, requested);
  const { display, holding, beforeSwitch } = useListTransition(
    { list: current, category, history },
    !!current,
    !current && loading && !error
  );
  const { list } = display;
  const [paging, keepPages] = useState(0);
  const page = list?.page ?? requested;
  const totalPages = list?.totalPages ?? (loading ? paging : 0);
  useEffect(() => {
    if (!holding && !selectedId && page !== requested) go(page);
  }, [holding, selectedId, page, requested, go]);
  const [pages] = useListState('pages', () => new Map<string, number>());
  const view = category + history;
  const period = display.history ? '历史' : '当前';
  const all = display.category === '全部';
  useListScroll(scroll, list ? display.category + display.history : 'pending');

  function filter(next: string, past: boolean) {
    if (category === next && history === past) return;
    if (!holding) pages.set(view, page);
    beforeSwitch();
    keepPages(0);
    select(next);
    setHistory(past);
    go(pages.get(next + past) ?? 1);
  }

  return (
    <>
      <div className={members.page}>
        <PreviewHeader announcement={announcement} />
        <div className={members.toolbar + ' ' + s.bar}>
          <div className={members.heading}>
            <h1>我的活动</h1>
            <span role="status">{list && <>共 {list.total} 场</>}</span>
          </div>
          <CollectionTabs
            variant="secondary"
            className={album.categories + ' ' + members.filters}
            tabs={categories}
            activeKey={category}
            onTabChange={(key) => filter(key, history)}
          />
          <div className={s.period} role="group" aria-label="活动时间">
            <button
              type="button"
              aria-label="当前活动"
              aria-pressed={!history}
              onClick={() => filter(category, false)}
            >
              <MenuIcon name="activities" />
              当前
            </button>
            <button
              type="button"
              aria-label="历史活动"
              aria-pressed={history}
              onClick={() => filter(category, true)}
            >
              <MenuIcon name="history" />
              历史
            </button>
          </div>
        </div>
      </div>
      <div
        className={s.list + ' ' + home.previewScrollbar}
        ref={scroll}
        role="region"
        aria-label="我的活动列表"
        inert={holding}
        aria-busy={holding}
      >
        {!list ? (
          <div className={[members.empty, messages.sheet, s.empty].join(' ')}>
            <PersonalState loading={loading} error={error} refresh={refresh} />
          </div>
        ) : list.rows.length ? (
          <div className={[profile.content, messages.sheet, s.sheet].join(' ')}>
            {list.rows.map((item) => {
              const { activity, registration, status } = item;
              return (
                <PersonalActivityRow
                  key={activity.id}
                  item={item}
                  open={open}
                  className={s.row}
                  past={display.history}
                >
                  <div className={s.status} data-canceled={activity.canceled || undefined}>
                    <strong>{activityStatusLabels[status]}</strong>
                    {!display.history && registration?.scene === 'GAME' && (
                      <span>
                        席位 {registration.seatNumber}
                        {registration.job && ' · ' + registration.job}
                      </span>
                    )}
                  </div>
                </PersonalActivityRow>
              );
            })}
          </div>
        ) : (
          <div className={[members.empty, messages.sheet, s.empty].join(' ')} role="status">
            <MenuIcon name="activities" />
            <p tabIndex={-1} data-activity-fallback="">
              暂无{all ? period : display.category}活动
            </p>
            {!all && (
              <button type="button" onClick={() => filter('全部', history)}>
                查看全部活动
              </button>
            )}
          </div>
        )}
        <ListPagination
          numbered
          label="我的活动分页"
          getScrollContainer={() => scroll.current}
          page={page}
          totalPages={totalPages}
          loading={loading}
          onPageChange={(next) => {
            keepPages(totalPages);
            go(next);
          }}
        />
      </div>
      {selectedId && <PersonalDetail key={selectedId} id={selectedId} close={close} />}
    </>
  );
}
