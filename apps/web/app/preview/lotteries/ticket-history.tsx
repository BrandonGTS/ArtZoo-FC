import { usePreviewAccount } from '../profile/preview-account';
import { useLayoutEffect, useRef, useState } from 'react';
import { toBeijingParts } from '@artzoo/domain';
import type { TicketView } from './lottery-dialog';
import Ticket from './ticket';
import { errorDetail } from '../client';
import { useOffline } from '../use-offline';
import { canViewDraw, revealTicket, prizeFor } from './reveal-client';
import { invalidateTickets } from './lottery-signals';
import { personalDraw, publicDraw, type DrawRow } from './draw-ui';
import styles from './tickets.module.css';

type ResultProps = {
  row: DrawRow;
  compact?: boolean;
  focus?: boolean;
  open(view: TicketView): void;
};

type Answer = { source: DrawRow; receipt?: DrawRow; issue?: string };

export function PendingTicket({ row, compact, focus, open, pin }: ResultProps & { pin?(id: string): void }) {
  const { access } = usePreviewAccount();
  const offline = useOffline();
  const active = useRef<AbortController | undefined>(undefined);
  const [sending, send] = useState(false);
  const [answer, setAnswer] = useState<Answer>();
  const { accountId, signed } = access;

  useLayoutEffect(
    () => () => {
      active.current?.abort();
      active.current = undefined;
    },
    [accountId, row.id]
  );

  // Use the acknowledged ticket immediately while the list re-reads mine.
  // The next server snapshot supersedes the receipt, including a removed draw.
  const current = answer?.source === row ? answer : undefined;
  if (answer && !current) setAnswer(undefined);
  const ticket = current?.receipt ?? row;
  const draw = personalDraw(ticket, signed);
  if (!canViewDraw(ticket, signed)) return null;

  async function reveal() {
    if (active.current || offline || sending || !draw.sealed || (current && !current.issue)) return;
    const request = new AbortController();
    active.current = request;
    send(true);
    pin?.(row.id);
    try {
      const receipt = await revealTicket(row, accountId, request.signal);
      if (!request.signal.aborted) setAnswer({ source: row, receipt });
      invalidateTickets();
    } catch (error) {
      if (request.signal.aborted) {
        // A completed write may have outlived its modal. Re-read without
        // applying any of that response to a replacement ticket or account.
        invalidateTickets();
        return;
      }
      const { code, message } = errorDetail(error);
      const stale = [
        'NOT_FOUND',
        'SESSION_CHANGED',
        'FORBIDDEN',
        'UNAUTHENTICATED',
        'ACCOUNT_DISABLED',
        'CONFLICT'
      ].includes(code);
      setAnswer({ source: row, issue: message });
      if (stale) invalidateTickets();
    } finally {
      if (!request.signal.aborted) {
        active.current = undefined;
        send(false);
      }
    }
  }

  const prize = prizeFor(ticket, signed);
  return (
    <div className={styles.holder}>
      <Ticket
        row={ticket}
        compact={compact}
        focus={focus}
        open={open}
        revealed={!!draw.revealed}
        reveal={draw.sealed ? reveal : undefined}
        foilState={
          sending || (current && !current.issue)
            ? 'pending'
            : offline
              ? 'offline'
              : current?.issue
                ? 'retry'
                : undefined
        }
      />
      {draw.sealed && current?.issue && !sending && (
        <p role="alert" className={styles.caption}>
          {current.issue}
        </p>
      )}
      {prize && (
        <div className={styles.caption}>
          <strong>已收入纪念票册</strong>
          {ticket.claim ? <p>领奖说明　{ticket.claim}</p> : <p>请站外联系发起人领奖。</p>}
        </div>
      )}
    </div>
  );
}

export function HistoryRow({ row, scratch, ...props }: ResultProps & { scratch(): void }) {
  const { access } = usePreviewAccount();
  const [expanded, setExpanded] = useState(false);
  const { sealed, revealed, status } = personalDraw(row, access.signed);
  const result = publicDraw(row);
  const canReview = revealed && canViewDraw(row, access.signed);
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
