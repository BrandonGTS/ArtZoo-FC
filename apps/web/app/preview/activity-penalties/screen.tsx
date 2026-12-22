'use client';

import { useListTransition } from '../use-list-transition';
import { useListScroll, useListState } from '../list-history';
import { toBeijingParts } from '@artzoo/domain';
import { ConfigProvider } from 'antd';
import Image from 'next/image';
import { useId, useState, useRef } from 'react';
import { CollectionTabs, ListPagination } from '../../../components/collection-controls';
import { useFeedbackMessage } from '../../../components/use-feedback-message';
import ActivityDetailDialog from '../activities/activity-detail-dialog';
import { lotteryTheme } from '../lotteries/preview-tickets';
import { formatPreviewDateTime } from '../preview-format';
import PreviewHeader from '../preview-header';
import MenuIcon from '../profile/menu-icon';
import { usePreviewAccount } from '../profile/preview-account';
import { categories, filterRecords, type RecordItem, type Standing } from './penalties';
import AppealDialog from './appeal-dialog';
import ReviewDialog from '../management/review-dialog';
import { openDetail } from '../list-navigation';
import { readRecords, readReviews } from './score-client';
import { useScoreData } from './use-score-data';
import { attendanceLabels, earlierRound, reviewOutcome, type Review } from './reviews';
import album from '../album/album-preview.module.css';
import home from '../home/home-preview.module.css';
import members from '../members/members.module.css';
import messages from '../messages/messages.module.css';
import shared from '../my-activities/my-activities.module.css';
import profile from '../profile/profile-content.module.css';
import s from './penalties.module.css';

const announcement = '暂无公告';

export default function ActivityPenaltiesPage() {
  const { access } = usePreviewAccount();
  return (
    <ConfigProvider theme={lotteryTheme} button={{ autoInsertSpace: false }}>
      <div className={[home.pageContent, lotteryTheme.cssVar.key, shared.page].join(' ')}>
        {access.signed ? (
          <PenaltyList key={access.accountId} />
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

function Summary({ points, restricted, releaseAt }: Standing) {
  return (
    <div className={s.summary} data-guide="points" data-restricted={restricted || undefined}>
      <div>
        <MenuIcon name={restricted ? 'restricted' : 'shield'} />
        当前点数 <b>{points}</b> 点
      </div>
      <strong>{restricted ? '游戏活动受限' : '报名与发起正常'}</strong>
      <span>
        {restricted
          ? '暂时无法报名或发起游戏活动，线下活动不受影响。' +
            (releaseAt ? '预计 ' + formatPreviewDateTime(releaseAt).label + ' 解除。' : '')
          : '累计 3 点将限制游戏活动的报名和发起。'}
      </span>
    </div>
  );
}

function RecordRow({ item, onView }: { item: RecordItem | Review; onView(): void }) {
  const titleId = useId();
  const receipt = 'record' in item;
  const record = receipt ? item.record : item;
  const activity = record.activity;
  const appeal = item.appeal;
  const createdAt = receipt ? item.appeal.createdAt : item.createdAt;
  const { month, day } = toBeijingParts(createdAt);
  const revoked = receipt ? appeal?.status === 'APPROVED' : 'revoked' in record && record.revoked;
  const description =
    'seat' in record
      ? '席位 ' +
        record.seat +
        ' · ' +
        attendanceLabels[record.from] +
        ' → ' +
        attendanceLabels[record.requested]
      : record.description;
  const canAppeal = !receipt && item.canAppeal;
  const status = receipt
    ? reviewOutcome(item)
    : item.kind === 'ABSENT' && canAppeal
      ? '申请更正'
      : item.status;
  const notice = receipt
    ? formatPreviewDateTime(item.appeal.decidedAt ?? createdAt).label +
      (item.appeal.decidedAt ? ' 处理' : ' 提交')
    : canAppeal
      ? '申诉截止 ' + formatPreviewDateTime(item.deadline).label
      : appeal
        ? formatPreviewDateTime(appeal.decidedAt ?? appeal.createdAt).label +
          (appeal.decidedAt ? ' 处理' : ' 提交申诉')
        : revoked
          ? '已冲销'
          : '申诉截止 ' + formatPreviewDateTime(item.deadline).label;
  return (
    <article className={[profile.event, shared.row, s.record].join(' ')}>
      <time className={profile.date} dateTime={createdAt}>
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
            {'seat' in record ? '到场申诉' : (revoked ? '原记 ' : '+') + record.points + ' 点'}
          </span>
        </div>
        <p>{description}</p>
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
          data-guide={canAppeal ? 'appeal' : undefined}
          data-status={appeal?.status}
          className={!appeal && canAppeal ? s.primary : s.link}
          onClick={onView}
        >
          {status}
        </button>
      </div>
    </article>
  );
}

function PenaltyList() {
  const { reviews } = usePreviewAccount();
  const { contextHolder, notify } = useFeedbackMessage();
  const [category, change] = useListState('category', '全部');
  const [selected, view] = useState<RecordItem | Review | 'rules'>();
  const receipts = category === '已申诉';
  const records = useScoreData(!receipts ? 'scores/records' : null, readRecords);
  const mine = useScoreData(receipts ? 'scores/reviews?scope=mine' : null, readReviews);
  const request = receipts ? mine : records;
  const { display, holding, beforeSwitch } = useListTransition(
    { category, rows: receipts ? (mine.data ?? []) : filterRecords(records.data ?? [], category) },
    !!request.data,
    !request.data && request.loading && !request.error && !request.blocked
  );
  const { rows } = display;
  const ready = !!request.data || holding;
  function select(next: string) {
    beforeSwitch();
    change(next);
  }
  const [pages, turn] = useListState<Record<string, number>>('penalty-pages', {});
  const totalPages = Math.ceil(rows.length / 10);
  const page = Math.max(1, Math.min(totalPages, pages[display.category] ?? 1));
  const scroll = useRef<HTMLDivElement>(null);
  useListScroll(scroll, ready ? display.category : 'loading');
  if (request.blocked)
    return (
      <div>
        <PreviewHeader announcement={announcement} />
        <p role="alert">
          {request.error}{' '}
          <button type="button" onClick={request.refresh}>
            重试
          </button>
        </p>
      </div>
    );
  function submitted() {
    notify('success', '申诉已提交，可在「已申诉」中查看');
    if (category === '可申诉') scroll.current?.focus({ preventScroll: true });
  }

  return (
    <>
      {contextHolder}
      <div className={members.page}>
        <PreviewHeader announcement={announcement} />
        <div className={members.toolbar + ' ' + shared.bar}>
          <div className={members.heading}>
            <h1>处罚与申诉</h1>
            <span role="status" className={s.count}>
              {ready && <>共 {rows.length} 条</>}
            </span>
          </div>
          <CollectionTabs
            variant="secondary"
            className={album.categories + ' ' + members.filters}
            tabs={categories}
            activeKey={category}
            onTabChange={select}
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
        inert={holding}
        aria-busy={holding}
        tabIndex={-1}
      >
        <div className={[profile.content, messages.sheet, shared.sheet, s.sheet].join(' ')}>
          {reviews.data ? (
            <Summary {...reviews.data} />
          ) : reviews.error ? (
            <p role="alert">
              {reviews.error}{' '}
              <button type="button" onClick={reviews.refresh}>
                重试记点查询
              </button>
            </p>
          ) : (
            <p role="status">正在读取点数…</p>
          )}
          {!ready ? (
            <div
              className={[members.empty, shared.empty].join(' ')}
              role={request.error ? 'alert' : 'status'}
            >
              <p>{request.error || '正在读取记录…'}</p>
              {request.error && (
                <button type="button" onClick={request.refresh}>
                  重试
                </button>
              )}
            </div>
          ) : rows.length ? (
            rows.slice((page - 1) * 10, page * 10).map((item) => (
              <RecordRow
                key={item.id}
                item={item}
                onView={() => {
                  if ('kind' in item && item.kind === 'ABSENT') openDetail('/activities/' + item.activity.id);
                  else view(item);
                }}
              />
            ))
          ) : (
            <div className={[members.empty, shared.empty].join(' ')} role="status">
              <MenuIcon name="resolved" />
              <p>
                {display.category === '已申诉'
                  ? '暂无申诉记录'
                  : display.category === '可申诉'
                    ? '暂无可申诉的记录'
                    : '暂无处罚记录'}
              </p>
              {display.category !== '全部' && (
                <button type="button" onClick={() => select(category === '可申诉' ? '已申诉' : '全部')}>
                  {display.category === '可申诉' ? '查看已申诉' : '查看全部记录'}
                </button>
              )}
            </div>
          )}
        </div>
        <ListPagination
          numbered
          label="我的处罚与申诉分页"
          page={page}
          totalPages={totalPages}
          getScrollContainer={() => scroll.current}
          onPageChange={(next) => turn({ ...pages, [category]: next })}
        />
      </div>
      {selected && selected !== 'rules' && 'record' in selected ? (
        <ReviewDialog
          key={selected.id}
          id={selected.id}
          previous={earlierRound(mine.data, selected)}
          close={() => view(undefined)}
        />
      ) : (
        selected && (
          <AppealDialog
            selected={selected}
            standing={reviews.data}
            onSubmitted={submitted}
            onClose={() => view(undefined)}
          />
        )
      )}
    </>
  );
}
