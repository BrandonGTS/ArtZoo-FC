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
import SampleSession from '../lotteries/sample-session';
import { useInbox, usePreviewAccount } from '../profile/preview-account';
import ReviewDialog from '../management/review-dialog';
import { PrizeNotice } from '../profile/ticket-book';
import WishNotice from '../wishes/wish-notice';
import { AuthorProfiles } from '../members/author-avatar';
import { closeNotice } from './inbox';

function DrawNotice({ id, close }: { id: string; close(): void }) {
  const { examples, change, remove, seen, reveal } = usePreviewTickets(null, false);
  const example = examples.find((row) => row.id === id);
  const [view, setView] = useState<TicketView | 'ticket'>(
    example && participated(example) && !seen.has(id) ? 'ticket' : 'detail'
  );
  if (!example)
    return (
      <PaperModal open title="抽奖已删除" footer={null} onCancel={close}>
        这场抽奖已无法查看。
      </PaperModal>
    );
  if (view === 'ticket')
    return (
      <PaperModal
        {...profileDialog}
        open
        title={seen.has(id) ? '我的奖券' : '待揭晓'}
        width={648}
        footer={null}
        onCancel={close}
      >
        <div data-pause-page-wheel="" style={{ paddingBlock: '1.25rem' }}>
          <PendingTicket
            id={id}
            example={example}
            seen={seen.get(id)}
            focus
            open={setView}
            reveal={(time) => reveal(id, time)}
          />
        </div>
      </PaperModal>
    );
  return (
    <LotteryDialog
      id={example.id}
      view={view}
      example={example}
      busy={false}
      change={(action) => change(example.id, action)}
      close={close}
      scratch={() => setView('ticket')}
      removed={() => {
        close();
        remove(example.id);
      }}
    />
  );
}

export default function MessageDialog({ notice }: { notice: string }) {
  const { active, now } = useInbox();
  const { reviews } = usePreviewAccount();
  const { activities } = usePreviewActivityPlanning();
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    const row = document.querySelector<HTMLElement>('[data-message="' + active?.id + '"]');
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
  if (!active?.target) return unavailable;
  const source = active.target;
  if (source === 'contact') return <ContactDetail id={active.id} now={now} close={close} />;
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
  if (source === 'comment' || source === 'like')
    return (
      <DailyPreviewFeed
        key={active.id}
        notice={{
          postId: active.subjectId ?? 'coast',
          replyId: active.subjectId ? active.replyId : source === 'comment' ? 'coast-comment' : undefined,
          close
        }}
      />
    );
  if (source === 'prize' || source === 'coins' || source === 'lottery')
    return (
      <ConfigProvider theme={lotteryTheme} button={{ autoInsertSpace: false }}>
        <SampleSession>
          {source === 'prize' ? (
            <PrizeNotice close={close} />
          ) : (
            <DrawNotice key={active.id} id={active.subjectId ?? 'coins'} close={close} />
          )}
        </SampleSession>
      </ConfigProvider>
    );
  const activity = activities.find((row) => row.id === (active.subjectId ?? source));
  return activity ? <ActivityDetailDialog activity={activity} openedFromNotice={close} /> : unavailable;
}
