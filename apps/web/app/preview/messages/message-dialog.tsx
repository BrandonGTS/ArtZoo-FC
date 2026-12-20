'use client';

import { ConfigProvider } from 'antd';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { isMemberId as isUuid } from '@artzoo/domain';
import { useAstra } from '../client';
import { useOffline } from '../use-offline';
import { readNotice, inboxRows, focusInboxRow } from './inbox-client';
import PaperModal from '../../../components/ui/paper-modal';
import ActivityDetailDialog from '../activities/activity-detail-dialog';
import { usePreviewActivityPlanning } from '../activities/preview-activity-planning';
import ContactDetail from '../contact/contact-detail';
import DailyPreviewFeed from '../daily/daily-preview-feed';
import LotteryDialog, { type TicketView } from '../lotteries/lottery-dialog';
import { PendingTicket } from '../lotteries/ticket-history';
import { participated } from '../lotteries/ticket-state';
import { profileDialog } from '../profile/profile-dialog';
import { lotteryTheme, usePreviewTickets } from '../lotteries/preview-tickets';
import { useInbox, usePreviewAccount } from '../profile/preview-account';
import ReviewDialog from '../management/review-dialog';
import { PrizeNotice, winningKeepsake } from '../profile/ticket-book';
import WishNotice from '../wishes/wish-notice';
import { AuthorProfiles } from '../members/author-avatar';
import { closeNotice } from './inbox';
import GreetingResponse from './greeting-response';

function DrawNotice({ id, prize, close }: { id: string; prize: boolean; close(): void }) {
  const { rows, change, seen, reveal, unavailable, contextHolder } = usePreviewTickets();
  const row = rows.find((entry) => entry.id === id);
  const sealed = !!row && participated(row) && !seen.has(id);
  const [view, setView] = useState<TicketView | 'ticket'>(sealed ? 'ticket' : 'detail');
  if (!row)
    return (
      <PaperModal {...profileDialog} open title="抽奖暂时无法查看" footer={null} onCancel={close}>
        这场抽奖已无法查看。
      </PaperModal>
    );
  const reward = prize && winningKeepsake(row, seen);
  if (reward) return <PrizeNotice item={reward} close={close} />;
  return (
    <>
      {contextHolder}
      {view === 'ticket' ? (
        <PaperModal
          {...profileDialog}
          open
          title={seen.has(id) ? '我的奖券' : '待揭晓'}
          width={648}
          footer={null}
          onCancel={close}
        >
          <div data-pause-page-wheel="" style={{ paddingBlock: '1.25rem' }}>
            <PendingTicket row={row} seen={seen.get(id)} focus open={setView} reveal={reveal} />
          </div>
        </PaperModal>
      ) : (
        <LotteryDialog
          row={row}
          view={sealed ? 'sealed' : view}
          busy={false}
          change={(action) => change(row.id, action)}
          close={close}
          scratch={() => setView('ticket')}
          moderate={unavailable}
        />
      )}
    </>
  );
}

export default function MessageDialog({ notice }: { notice: string }) {
  const { now, mark, busy } = useInbox();
  const { reviews, viewerId } = usePreviewAccount();
  const { activities } = usePreviewActivityPlanning();
  const offline = useOffline();
  const path = isUuid(notice) ? 'inbox/notice?id=' + notice.toLowerCase() : null;
  const { data: active, loading, error, code, refresh } = useAstra(path, viewerId, 30000, readNotice);
  const mounted = useRef(false);
  const opened = useRef(false);
  useEffect(() => {
    if (!active || busy || opened.current) return;
    opened.current = true;
    if (active.fresh) void mark(active.id);
  }, [active, busy, mark]);
  useLayoutEffect(() => {
    mounted.current = true;
    const index = inboxRows().findIndex((item) => item.dataset.message === notice);
    const fromBell = history.state?.astraFromBell || index < 0;
    return () => {
      mounted.current = false;
      requestAnimationFrame(() => {
        if (mounted.current || new URL(location.href).searchParams.has('notice')) return;
        if (!fromBell) focusInboxRow(notice, index);
        else
          document
            .querySelector<HTMLElement>('button[aria-label="消息"],button[aria-label="消息，有未读"]')
            ?.focus({ preventScroll: true });
      });
    };
  }, [notice]);
  const close = () => {
    if (mounted.current) closeNotice(notice);
  };
  const unavailable = (
    <PaperModal {...profileDialog} open title="消息暂时无法查看" footer={null} onCancel={close}>
      消息或关联内容可能已移除，请关闭后查看其他消息。
    </PaperModal>
  );
  if (!active && (loading || (error && code !== 'NOT_FOUND')))
    return (
      <PaperModal {...profileDialog} open title="消息详情" footer={null} onCancel={close}>
        {loading ? (
          <p role="status">正在加载消息…</p>
        ) : (
          <div role="alert">
            {offline ? '网络已断开，请联网后重试。' : error}{' '}
            <button type="button" disabled={offline} onClick={refresh}>
              重试
            </button>
          </div>
        )}
      </PaperModal>
    );
  if (!active) return unavailable;
  if (active.canRespond) return <GreetingResponse notice={active} close={close} refresh={refresh} />;
  if (!active.target)
    return (
      <PaperModal {...profileDialog} open title="消息详情" footer={null} onCancel={close}>
        <p>
          <strong>{active.name}</strong> {active.text}
          {active.answer && <span> · {active.answer}</span>}
        </p>
      </PaperModal>
    );
  const source = active.target;
  if (source === 'contact' && active.subjectId)
    return <ContactDetail id={active.subjectId} now={now} close={close} />;
  if (source === 'wish' && active.subjectId)
    return (
      <AuthorProfiles key={active.id}>
        <WishNotice id={active.subjectId} replyId={active.replyId} close={close} />
      </AuthorProfiles>
    );
  if (source === 'appeal') {
    const review = reviews.results.find((r) => r.id === active.id);
    return review ? <ReviewDialog review={review} close={close} /> : unavailable;
  }
  if ((source === 'comment' || source === 'like') && active.subjectId)
    return (
      <DailyPreviewFeed
        key={active.id}
        notice={{
          postId: active.subjectId,
          replyId: active.replyId,
          close
        }}
      />
    );
  if ((source === 'prize' || source === 'coins' || source === 'lottery') && active.subjectId)
    return (
      <ConfigProvider theme={lotteryTheme} button={{ autoInsertSpace: false }}>
        <DrawNotice key={active.id} id={active.subjectId} prize={source === 'prize'} close={close} />
      </ConfigProvider>
    );
  const activity =
    source === 'activity' && active.subjectId && activities.find((row) => row.id === active.subjectId);
  return activity ? <ActivityDetailDialog activity={activity} openedFromNotice={close} /> : unavailable;
}
