'use client';

import { ConfigProvider } from 'antd';
import { useLayoutEffect, useRef } from 'react';
import PaperModal from '../../../components/ui/paper-modal';
import ActivityDetailDialog from '../activities/activity-detail-dialog';
import { usePreviewActivityPlanning } from '../activities/preview-activity-planning';
import ContactDetail from '../contact/contact-detail';
import DailyPreviewFeed from '../daily/daily-preview-feed';
import LotteryDialog from '../lotteries/lottery-dialog';
import { lotteryTheme, usePreviewTickets } from '../lotteries/preview-tickets';
import SampleSession from '../lotteries/sample-session';
import { useInbox, usePreviewAccount } from '../profile/preview-account';
import ReviewDialog from '../management/review-dialog';
import { PrizeNotice } from '../profile/ticket-book';
import { closeNotice } from './inbox';

function DrawNotice({ close }: { close(): void }) {
  const { examples, change, remove } = usePreviewTickets(null, false);
  const example = examples.find((row) => row.id === 'coins');
  if (!example)
    return (
      <PaperModal open title="抽奖已删除" footer={null} onCancel={close}>
        这场抽奖已无法查看。
      </PaperModal>
    );
  return (
    <LotteryDialog
      id={example.id}
      view="detail"
      example={example}
      busy={false}
      change={(action) => change(example.id, action)}
      close={close}
      scratch={close}
      removed={() => {
        close();
        remove(example.id);
      }}
    />
  );
}

export default function MessageDialog() {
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
  if (!active?.target) return null;
  const source = active.target;
  const close = () => {
    if (mounted.current) closeNotice(active.id);
  };
  if (source === 'contact') return <ContactDetail id={active.id} now={now} close={close} />;
  if (source === 'appeal') {
    const review = reviews.results.find((r) => r.id === active.id);
    return review && <ReviewDialog review={review} close={close} />;
  }
  if (source === 'comment' || source === 'like') return <DailyPreviewFeed notice={{ source, close }} />;
  if (source === 'prize' || source === 'coins')
    return (
      <ConfigProvider theme={lotteryTheme} button={{ autoInsertSpace: false }}>
        <SampleSession>
          {source === 'prize' ? <PrizeNotice close={close} /> : <DrawNotice close={close} />}
        </SampleSession>
      </ConfigProvider>
    );
  const activity = activities.find((row) => row.id === source);
  return activity && <ActivityDetailDialog activity={activity} openedFromNotice={close} />;
}
