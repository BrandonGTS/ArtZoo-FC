import { usePreviewIdentity } from '../profile/preview-identity';
import { useState } from 'react';
import { toBeijingParts, type LotteryView } from '@artzoo/domain';
import { useLotteryResource } from '../../../components/lottery/lottery-browser';
import type { TicketView } from './lottery-dialog';
import Ticket from './ticket';
import { canReviewTicket, participated } from './ticket-state';
import styles from './tickets.module.css';

type ResultProps = {
  compact?: boolean;
  owner?: string;
  seen?: number;
  focus?: boolean;
  open(view: TicketView): void;
  reveal(time: number): void;
};

function ResultTicket({ seen, ...props }: ResultProps & { row: LotteryView }) {
  return <Ticket {...props} revealed={!!seen} />;
}

export function PendingTicket({
  id,
  example,
  ...props
}: ResultProps & { id: string; example?: LotteryView }) {
  const [retry, setRetry] = useState(0);
  const { data, error } = useLotteryResource<LotteryView>(
    example ? null : '/api/lotteries/' + id,
    false,
    retry
  );
  const row = example ?? data;
  if (!example && error)
    return (
      <p role="alert">
        {error} <button onClick={() => setRetry((n) => n + 1)}>重试</button>
      </p>
    );
  if (!row) return <p role="status">正在加载抽奖券…</p>;
  if (!participated(row)) return <p role="status">这张抽奖券已不可用。</p>;
  return <ResultTicket row={row} {...props} />;
}

export function HistoryRow({ row, scratch, ...props }: ResultProps & { row: LotteryView; scratch(): void }) {
  const { logged } = usePreviewIdentity();
  const [expanded, setExpanded] = useState(false);
  const [now] = useState(Date.now);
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
            : logged || props.owner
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
          <ResultTicket row={row} {...props} />
        </div>
      )}
    </li>
  );
}
