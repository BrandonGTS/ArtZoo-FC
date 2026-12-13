'use client';

import { beijingDateKey } from '@artzoo/domain';
import { ConfigProvider } from 'antd';
import dynamic from 'next/dynamic';
import { useState, useLayoutEffect, useRef } from 'react';
import { CollectionTabs, ListPagination } from '../../../components/collection-controls';
import type { PreviewActivity } from '../activities/activities-preview-data';
import { usePreviewActivityPlanning } from '../activities/preview-activity-planning';
import { usePersonalActivities } from '../activities/preview-activity-registrations';
import { activityStatusLabels } from '../activities/preview-activity-status-tag';
import { lotteryTheme } from '../lotteries/preview-tickets';
import PreviewHeader from '../preview-header';
import MenuIcon from '../profile/menu-icon';
import PersonalActivityRow from '../profile/personal-activity-row';
import { usePreviewAccount } from '../profile/preview-account';
import { categories, personalActivityPage } from './activity-list';
import album from '../album/album-preview.module.css';
import home from '../home/home-preview.module.css';
import members from '../members/members.module.css';
import messages from '../messages/messages.module.css';
import profile from '../profile/profile-content.module.css';
import s from './my-activities.module.css';

const announcement = '部队合照请提前到海雾村的部队小屋集合。';
const EditActivity = dynamic(() => import('../activities/create-activity-dialog'));

export default function MyActivitiesPage() {
  const { logged } = usePreviewAccount();
  return (
    <ConfigProvider theme={lotteryTheme} button={{ autoInsertSpace: false }}>
      <div className={[home.pageContent, lotteryTheme.cssVar.key, s.page].join(' ')}>
        {logged ? (
          <MyActivities />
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
  const [category, select] = useState('全部');
  const [history, setHistory] = useState(false);
  const [requested, go] = useState(1);
  const [openId, setOpenId] = useState<string>();
  const [editing, edit] = useState<PreviewActivity>();
  const { saveActivities } = usePreviewActivityPlanning();
  const items = usePersonalActivities(openId, history);
  const { rows, total, totalPages, page } = personalActivityPage(items, category, history, requested, openId);
  const scroll = useRef<HTMLDivElement>(null);
  const positions = useRef(new Map<string, { top: number; page: number }>());
  const view = category + history;
  const period = history ? '历史' : '当前';
  const all = category === '全部';
  useLayoutEffect(() => {
    const list = scroll.current;
    if (!list) return;
    list.scrollTop = positions.current.get(view)?.top ?? 0;
  }, [view]);

  function filter(next: string, past: boolean) {
    if (category === next && history === past) return;
    positions.current.set(view, { top: scroll.current?.scrollTop ?? 0, page });
    select(next);
    setHistory(past);
    go(positions.current.get(next + past)?.page ?? 1);
  }

  return (
    <>
      <div className={members.page}>
        <PreviewHeader announcement={announcement} />
        <div className={members.toolbar + ' ' + s.bar}>
          <div className={members.heading}>
            <h1>我的活动</h1>
            <span role="status">共 {total} 场</span>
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
      >
        {rows.length ? (
          <div className={[profile.content, messages.sheet, s.sheet].join(' ')}>
            {rows.map((item) => {
              const { activity, registration, status } = item;
              return (
                <PersonalActivityRow
                  key={activity.id}
                  item={item}
                  className={s.row}
                  setOpenId={setOpenId}
                  past={history}
                  onEdit={edit}
                >
                  <div className={s.status} data-canceled={activity.canceled || undefined}>
                    <strong>{activityStatusLabels[status]}</strong>
                    {!history && registration?.scene === 'GAME' && (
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
            <p>暂无{all ? period : category}活动</p>
            <button type="button" onClick={() => filter('全部', all ? !history : history)}>
              查看{all ? (history ? '当前' : '历史') : '全部'}活动
            </button>
          </div>
        )}
        <ListPagination
          numbered
          label="我的活动分页"
          getScrollContainer={() => scroll.current}
          page={page}
          totalPages={totalPages}
          onPageChange={go}
        />
      </div>
      {editing && (
        <EditActivity
          open
          day={beijingDateKey(editing.startsAt)}
          editing={editing}
          calendarCard={null}
          referenceHasActivities
          onClose={() => edit(undefined)}
          onPublish={(updates) => {
            saveActivities(updates);
            edit(undefined);
          }}
        />
      )}
    </>
  );
}
