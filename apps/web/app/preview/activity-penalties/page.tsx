'use client';

import { toBeijingParts } from '@artzoo/domain';
import { ConfigProvider } from 'antd';
import Image from 'next/image';
import { useSearchParams } from 'next/navigation';
import { useId, useState, useLayoutEffect, useRef } from 'react';
import { CollectionTabs } from '../../../components/collection-controls';
import { useFeedbackMessage } from '../../../components/use-feedback-message';
import ActivityDetailDialog from '../activities/activity-detail-dialog';
import { lotteryTheme } from '../lotteries/preview-tickets';
import { formatPreviewDateTime } from '../preview-format';
import PreviewHeader from '../preview-header';
import MenuIcon from '../profile/menu-icon';
import { usePreviewActivityPlanning } from '../activities/preview-activity-planning';
import { usePreviewAccount, type InboxShortcut } from '../profile/preview-account';
import { usePreviewIdentity } from '../profile/preview-identity';
import {
  categories,
  filterRecords,
  penalties,
  previewScenario,
  submitAppeal,
  type RecordItem,
  type Standing
} from './penalties';
import AppealDialog from './appeal-dialog';
import album from '../album/album-preview.module.css';
import home from '../home/home-preview.module.css';
import members from '../members/members.module.css';
import messages from '../messages/messages.module.css';
import shared from '../my-activities/my-activities.module.css';
import profile from '../profile/profile-content.module.css';
import s from './penalties.module.css';

const announcement = '部队合照请提前到海雾村的部队小屋集合。';

export default function ActivityPenaltiesPage() {
  const { viewer, logged } = usePreviewIdentity();
  const scenario = previewScenario(useSearchParams().get('state'));
  return (
    <ConfigProvider theme={lotteryTheme} button={{ autoInsertSpace: false }}>
      <div className={[home.pageContent, lotteryTheme.cssVar.key, shared.page].join(' ')}>
        {logged ? (
          <PenaltyList key={viewer + scenario} scenario={scenario} />
        ) : (
          <div>
            <PreviewHeader announcement={announcement} />
            <p>请先登录后再查看处罚与申诉。</p>
          </div>
        )}
      </div>
    </ConfigProvider>
  );
}

function Summary({ points, restricted }: Standing) {
  return (
    <div className={s.summary} data-guide="points" data-restricted={restricted || undefined}>
      <div>
        <MenuIcon name={restricted ? 'restricted' : 'shield'} />
        当前点数 <b>{points}</b> 点
      </div>
      <strong>{restricted ? '游戏活动受限' : '报名与发起正常'}</strong>
      <span>
        {restricted
          ? '暂时无法报名或发起游戏活动，线下活动不受影响。'
          : '累计 3 点将限制游戏活动的报名和发起。'}
      </span>
    </div>
  );
}

function RecordRow({ item, onView }: { item: RecordItem; onView(): void }) {
  const titleId = useId();
  const { activity, points, appeal, status } = item;
  const { month, day } = toBeijingParts(item.createdAt);
  const revoked = appeal?.status === 'APPROVED';
  const until = formatPreviewDateTime(item.deadline).label;
  const notice = item.canAppeal
    ? '申诉截止 ' + until
    : appeal
      ? revoked && appeal.decidedAt
        ? formatPreviewDateTime(appeal.decidedAt).label + ' 撤销记点'
        : formatPreviewDateTime(appeal.createdAt).label + ' 提交申诉'
      : '申诉已于 ' + until + ' 截止';
  return (
    <article className={[profile.event, shared.row, s.record].join(' ')}>
      <time className={profile.date} dateTime={item.createdAt.toISOString()}>
        <span>{month}月</span>
        <b>{String(day).padStart(2, '0')}</b>
      </time>
      {activity.artwork && (
        <Image
          unoptimized
          loading="eager"
          className={profile.art}
          width={240}
          height={155}
          src={activity.artwork}
          alt=""
        />
      )}
      <div className={profile.info}>
        <div className={profile.title}>
          <h3 id={titleId}>{activity.title}</h3>
          <span className={s.badge} data-revoked={revoked || undefined}>
            {revoked ? '原记 ' : '+'}
            {points} 点
          </span>
        </div>
        <p>{item.description}</p>
        <div className={s.time}>
          <MenuIcon name={revoked ? 'resolved' : 'clock'} />
          {notice}
        </div>
      </div>
      <ActivityDetailDialog activity={activity} triggerClassName={s.open} />
      <div className={s.action}>
        <button
          type="button"
          aria-haspopup="dialog"
          aria-describedby={titleId}
          data-guide={item.canAppeal ? 'appeal' : undefined}
          data-status={appeal?.status}
          className={!appeal && item.canAppeal ? s.primary : s.link}
          onClick={onView}
        >
          {status}
        </button>
      </div>
    </article>
  );
}

function PenaltyList({ scenario }: { scenario: ReturnType<typeof previewScenario> }) {
  const {
    appeals: [submissions, update]
  } = usePreviewAccount();
  const { contextHolder, notify } = useFeedbackMessage();
  const [category, select] = useState('全部');
  const [selected, view] = useState<RecordItem | 'rules' | 'attendance'>();
  const dismiss = useRef<() => void>(null);
  const { activities } = usePreviewActivityPlanning();
  const visit = activities.find((a) => a.id === 'preview-attendance-correction');
  const standing = penalties(scenario, submissions);
  const rows = filterRecords(standing.items, category);
  // Local links leave the shared inbox's messages, pagination and read counts unchanged.
  const shortcuts: InboxShortcut[] = [];
  const result = standing.items.find((item) => item.appeal?.decidedAt);
  if (result)
    shortcuts.push({
      name: result.activity.title,
      text: '申诉结果',
      avatar: result.activity.artwork,
      summary: result.status + ' · 查看记录',
      open: () => view(result)
    });
  if (visit)
    shortcuts.push({
      name: visit.title,
      text: '到场记录',
      icon: 'calendar',
      summary: '查看我的到场结果',
      open: () => view('attendance')
    });
  const scroll = useRef<HTMLDivElement>(null);
  const positions = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollTop = positions.current.get(category) ?? 0;
  }, [category]);
  useLayoutEffect(() => {
    if (selected) dismiss.current?.();
  }, [selected]);
  function filter(key: string) {
    dismiss.current?.();
    positions.current.set(category, scroll.current?.scrollTop ?? 0);
    select(key);
  }
  function submit(item: RecordItem, reason: string) {
    update((current) => submitAppeal(current, item, reason));
    dismiss.current = notify('success', '申诉已提交，可在「已申诉」中查看');
    if (category === '可申诉') scroll.current?.focus({ preventScroll: true });
  }

  return (
    <>
      {contextHolder}
      <div className={members.page}>
        <PreviewHeader announcement={announcement} shortcuts={shortcuts} />
        <div className={members.toolbar + ' ' + shared.bar}>
          <div className={members.heading}>
            <h1>处罚与申诉</h1>
            <span role="status" className={s.count}>
              共 {rows.length} 条
            </span>
          </div>
          <CollectionTabs
            variant="secondary"
            className={album.categories + ' ' + members.filters}
            tabs={categories}
            activeKey={category}
            onTabChange={filter}
          />
          <button className={s.rules} type="button" aria-haspopup="dialog" onClick={() => view('rules')}>
            <MenuIcon name="rules" />
            记点规则
          </button>
        </div>
      </div>
      <div
        className={shared.list + ' ' + home.previewScrollbar}
        ref={scroll}
        role="region"
        aria-label="我的处罚记录"
        tabIndex={-1}
      >
        <div className={[profile.content, messages.sheet, shared.sheet, s.sheet].join(' ')}>
          <Summary {...standing} />
          {rows.length ? (
            rows.map((item) => <RecordRow key={item.id} item={item} onView={() => view(item)} />)
          ) : (
            <div className={[members.empty, shared.empty].join(' ')} role="status">
              <MenuIcon name="resolved" />
              <p>
                {!standing.items.length
                  ? '暂无处罚记录'
                  : category === '可申诉'
                    ? '暂无可申诉的记录'
                    : '暂无申诉记录'}
              </p>
              {standing.items.length > 0 && (
                <button type="button" onClick={() => filter(category === '可申诉' ? '已申诉' : '全部')}>
                  {category === '可申诉' ? '查看已申诉' : '查看全部记录'}
                </button>
              )}
            </div>
          )}
        </div>
      </div>
      {selected === 'attendance'
        ? visit && <ActivityDetailDialog activity={visit} openedFromNotice={() => view(undefined)} />
        : selected && (
            <AppealDialog
              selected={selected}
              standing={standing}
              onSubmit={submit}
              onClose={() => view(undefined)}
            />
          )}
    </>
  );
}
