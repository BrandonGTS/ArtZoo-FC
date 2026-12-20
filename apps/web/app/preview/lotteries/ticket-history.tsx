import { usePreviewAccount } from '../profile/preview-account';
import { useState } from 'react';
import { toBeijingParts } from '@artzoo/domain';
import type { TicketView } from './lottery-dialog';
import Ticket from './ticket';
import { canReviewTicket } from './ticket-state';
import { personalDraw, publicDraw, type DrawRow } from './draw-ui';
import styles from './tickets.module.css';

type ResultProps = {
  row: DrawRow;
  compact?: boolean;
  focus?: boolean;
  open(view: TicketView): void;
};

export function PendingTicket({ row, compact, focus, open }: ResultProps) {
  const { access } = usePreviewAccount();
  const draw = personalDraw(row, access.signed);
  if (!draw.sealed && !draw.revealed) return null;
  // Leave the foil locked until the server can acknowledge a reveal.
  return <Ticket row={row} compact={compact} focus={focus} open={open} revealed={!!draw.revealed} />;
}

export function HistoryRow({ row, scratch, ...props }: ResultProps & { scratch(): void }) {
  const { access } = usePreviewAccount();
  const [expanded, setExpanded] = useState(false);
  const { sealed, revealed, status } = personalDraw(row, access.signed);
  const result = publicDraw(row);
  const canReview = revealed && canReviewTicket(row, row.seen, Date.parse(row.serverNow));
  const { year, month, day } = toBeijingParts(row.drawAt);
  return (
    <li>
      <div className={styles.record}>
        <time dateTime={row.drawAt}>
          {year}.{String(month).padStart(2, '0')}.{String(day).padStart(2, '0')}
        </time>
        <div className={styles.summary}>
          <button onClick={() => props.open('detail')}>{row.title}</button>
          <small>
            {row.creator.displayName || '成员'} 发起
            {result && ' · ' + result.participants + ' 人参加'}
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
          <button onClick={() => props.open(result ? 'winners' : 'detail')}>
            {result ? '公开结果' : '查看详情'}
          </button>
          {sealed && <button onClick={scratch}>查看奖券</button>}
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
