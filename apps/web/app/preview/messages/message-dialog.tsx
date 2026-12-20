'use client';

import { Button, ConfigProvider } from 'antd';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { isMemberId as isUuid } from '@artzoo/domain';
import { useAstra } from '../client';
import { useOffline } from '../use-offline';
import { readNotice, inboxRows, focusInboxRow } from './inbox-client';
import PaperModal from '../../../components/ui/paper-modal';
import PersonalDetail from '../my-activities/personal-detail';
import ContactDetail from '../contact/contact-detail';
import DailyPreviewFeed from '../daily/daily-preview-feed';
import LotteryDialog, { type TicketView } from '../lotteries/lottery-dialog';
import { PendingTicket } from '../lotteries/ticket-history';
import { noticeView } from '../lotteries/draw-ui';
import { canViewDraw } from '../lotteries/reveal-client';
import { profileDialog } from '../profile/profile-dialog';
import { lotteryTheme, usePreviewTickets } from '../lotteries/preview-tickets';
import { useInbox, usePreviewAccount } from '../profile/preview-account';
import ReviewDialog from '../management/review-dialog';
import WishNotice from '../wishes/wish-notice';
import { AuthorProfiles } from '../members/author-avatar';
import { closeNotice } from './inbox';
import GreetingResponse from './greeting-response';

function DrawNotice({ id, close }: { id: string; close(): void }) {
  const { access } = usePreviewAccount();
  const { rows, change, busy, loading, offline, error, code, refresh, contextHolder, draft } =
    usePreviewTickets({ id });
  const row = rows[0];
  const initial = row && noticeView(row, access.signed);
  const [selected, setView] = useState<TicketView | 'ticket'>();
  const reviewable = row && canViewDraw(row, access.signed);
  const view = reviewable ? (selected ?? 'ticket') : initial;
  if (!row && (loading || (error && code !== 'NOT_FOUND')))
    return (
      <PaperModal {...profileDialog} open title="抽奖详情" footer={null} onCancel={close}>
        {loading ? (
          <p role="status">正在读取抽奖详情…</p>
        ) : (
          <p role="alert">
            {offline ? '网络已断开，请联网后重试。' : error}{' '}
            {draft.reason && '处理原因已保留，请重试后重新确认。'}{' '}
            <Button disabled={offline} onClick={refresh}>
              重试
            </Button>
          </p>
        )}
      </PaperModal>
    );
  if (!row || !initial || !view)
    return (
      <PaperModal {...profileDialog} open title="抽奖暂时无法查看" footer={null} onCancel={close}>
        这场抽奖已无法查看。
      </PaperModal>
    );
  return (
    <>
      {contextHolder}
      {view === 'ticket' ? (
        <PaperModal
          {...profileDialog}
          open
          title={initial === 'ticket' ? '待揭晓' : '我的奖券'}
          width={648}
          footer={null}
          onCancel={close}
        >
          <div data-pause-page-wheel="" style={{ paddingBlock: '1.25rem' }}>
            <PendingTicket row={row} focus open={setView} />
          </div>
        </PaperModal>
      ) : (
        <LotteryDialog
          row={row}
          view={view}
          busy={busy}
          draft={draft}
          refreshing={loading}
          change={(action) => change(row.id, action)}
          close={close}
          scratch={() => setView('ticket')}
          moderate={(reason) => change(row.id, 'moderate', reason)}
        />
      )}
    </>
  );
}

export default function MessageDialog({ notice }: { notice: string }) {
  const { now, mark, busy } = useInbox();
  const { viewerId } = usePreviewAccount();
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
  if (source === 'appeal' && active.subjectId && isUuid(active.subjectId))
    return <ReviewDialog key={viewerId + ':' + active.subjectId} id={active.subjectId} close={close} />;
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
  if (
    source === 'lottery' &&
    active.type === '抽奖' &&
    isUuid(viewerId) &&
    active.subjectId &&
    isUuid(active.subjectId)
  )
    return (
      <ConfigProvider theme={lotteryTheme} button={{ autoInsertSpace: false }}>
        <DrawNotice
          key={viewerId + ':' + active.id + ':' + active.subjectId}
          id={active.subjectId}
          close={close}
        />
      </ConfigProvider>
    );
  if (source === 'activity' && active.subjectId && isUuid(active.subjectId))
    return <PersonalDetail key={active.id} id={active.subjectId} close={close} />;
  return unavailable;
}
