'use client';

import { ConfigProvider } from 'antd';
import { useLayoutEffect, useRef, useState } from 'react';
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
  const { active, now } = useInbox();
  const { reviews } = usePreviewAccount();
  const { activities } = usePreviewActivityPlanning();
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    const row = Array.from(document.querySelectorAll<HTMLElement>('[data-message]')).find(
      (item) => item.dataset.message === active?.id
    );
    const bell = document.querySelector<HTMLElement>('button[aria-label^="消息"][aria-haspopup="menu"]');
    return () => {
      mounted.current = false;
      requestAnimationFrame(() => (row?.isConnected ? row : bell)?.focus({ preventScroll: true }));
    };
  }, [active?.id]);
  const close = () => {
    if (mounted.current) closeNotice(notice);
  };
  const unavailable = (
    <PaperModal {...profileDialog} open title="消息暂时无法查看" footer={null} onCancel={close}>
      消息或关联内容可能已移除，请关闭后查看其他消息。
    </PaperModal>
  );
  if (!active?.target || active.id !== notice) return unavailable;
  const source = active.target;
  if (source === 'contact')
    return <ContactDetail id={active.subjectId ?? active.id} now={now} close={close} />;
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
