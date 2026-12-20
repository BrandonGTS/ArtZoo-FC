import { usePreviewAccount } from '../profile/preview-account';
import { useState } from 'react';
import { toBeijingParts, type LotteryView } from '@artzoo/domain';
import type { TicketView } from './lottery-dialog';
import Ticket from './ticket';
import { canReviewTicket, participated } from './ticket-state';
import styles from './tickets.module.css';

type ResultProps = {
  compact?: boolean;
  seen?: number;
  focus?: boolean;
  open(view: TicketView): void;
  reveal(): void;
};

export function PendingTicket({ seen, ...props }: ResultProps & { row: LotteryView }) {
  return <Ticket {...props} revealed={!!seen} />;
}

export function HistoryRow({ row, scratch, ...props }: ResultProps & { row: LotteryView; scratch(): void }) {
  const { access } = usePreviewAccount();
  const [expanded, setExpanded] = useState(false);
  const now = Date.parse(row.serverNow);
  const { seen, open } = props;
  const sealed = participated(row) && !seen;
  const canReview = canReviewTicket(row, seen, now);
  const { year, month, day } = toBeijingParts(row.drawAt);
  const status =
    row.state === 'CANCELLED'
      ? '已取消'
      : sealed
        ? '待揭晓'
        : row.mine.prize
          ? '已中奖'
          : participated(row)
            ? '未中奖'
            : access.signed
              ? '未参与'
              : '已开奖';
  return (
    <li>
      <div className={styles.record}>
        <time dateTime={row.drawAt}>
          {year}.{String(month).padStart(2, '0')}.{String(day).padStart(2, '0')}
        </time>
        <div className={styles.summary}>
          <button onClick={() => open(sealed ? 'sealed' : 'detail')}>{row.title}</button>
          <small>
            {row.creator.displayName || '成员'} 发起
            {row.result && ' · ' + row.result.participants + ' 人参加'}
          </small>
        </div>
        <span className={styles.status} data-status={status}>
          {status}
        </span>
        <div className={styles.actions}>
          {canReview && (
            <button aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
              {expanded ? '收起奖券' : '查看奖券'}
            </button>
          )}
          <button onClick={() => (sealed ? scratch() : open(row.result ? 'winners' : 'detail'))}>
            {sealed ? '去刮奖' : row.result ? '查看名单' : '查看详情'}
          </button>
        </div>
      </div>
      {expanded && canReview && (
        <div className={styles.review}>
          <PendingTicket row={row} {...props} />
        </div>
      )}
    </li>
  );
}
