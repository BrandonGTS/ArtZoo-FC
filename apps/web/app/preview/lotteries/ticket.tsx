import { usePreviewIdentity } from '../profile/preview-identity';
import { useCheckin } from './checkin';
import { usePreviewAccount } from '../profile/preview-account';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { prizeCount, toBeijingParts, type LotteryView } from '@artzoo/domain';
import { lotteryControls } from '../../../components/lottery/participation-controls';
import { formatPreviewDateTime } from '../preview-format';
import Scratch, { type FoilState } from './scratch';
import { prizeFor } from './reveal-client';
import { personalDraw, type DrawRow } from './draw-ui';
import { displayPrizeImage } from './ticket-state';
import styles from './tickets.module.css';

type Props = {
  row: DrawRow;
  busy?: boolean;
  blocked?: boolean;
  focus?: boolean;
  compact?: boolean;
  depth?: number;
  join?(): void;
  open(view: 'detail' | 'sealed' | 'winners'): void;
  revealed: boolean;
  reveal?(): void;
  foilState?: FoilState;
};

export function Stamps({
  target,
  count,
  decorative
}: {
  target: number;
  count: number;
  decorative?: boolean;
}) {
  return (
    <span
      className={styles.stamps}
      role={decorative ? undefined : 'img'}
      aria-hidden={decorative}
      aria-label={decorative ? undefined : `已签到 ${count} 天，目标 ${target} 天`}
    >
      {Array.from({ length: target }, (_, i) => (
        <i key={i} data-filled={i < count || undefined} />
      ))}
    </span>
  );
}

export function TicketFace({
  title,
  creator,
  prizes,
  monthly,
  compact,
  placeholder,
  children
}: {
  title: string;
  creator: string;
  prizes: LotteryView['prizes'];
  monthly: boolean;
  compact?: boolean;
  placeholder?: boolean;
  children?: ReactNode;
}) {
  const illustrated = compact && prizes.find((prize) => displayPrizeImage(prize.imageUrl));
  const first = illustrated || prizes[0]!;
  const image = displayPrizeImage(first.imageUrl) ? `url("${first.imageUrl}")` : undefined;
  return (
    <div className={styles.face}>
      <div className={styles.brand}>
        <em>ArtZoo</em>
        <span />
        {compact ? (monthly ? '签到抽奖' : '普通抽奖') : monthly ? '签到券' : '抽奖券'}
      </div>
      <div className={compact ? styles.homeText : styles.details}>
        {(!compact || image || placeholder) && (
          <span
            className={styles.prize}
            data-placeholder={!image || undefined}
            style={{ backgroundImage: image }}
            aria-hidden="true"
          />
        )}
        <div>
          <h2>{title}</h2>
          <p>
            {first.name} × {first.quantity}
            {prizes.length > 1 && ` 等 ${prizeCount(prizes)} 份`}
          </p>
          {!compact && <small>{creator} 发起</small>}
        </div>
      </div>
      {children}
    </div>
  );
}

export default function Ticket(props: Props) {
  const { row, busy, join, open, revealed, reveal, focus, compact } = props;
  const { hintLogin } = usePreviewIdentity();
  const { access } = usePreviewAccount();
  const checkin = useCheckin();
  const { mine, state, minDays } = row;
  const visitor = !access.signed;
  const limited = !visitor && !access.canEnterLottery(row.audience);
  const active = mine.state === 'ACTIVE';
  const [shine, setShine] = useState<'hover'>();
  // Suppress the tear only for the uninterrupted participation loaded on mount.
  const [skipInitialTear, setSkipInitialTear] = useState(active);
  if (skipInitialTear && !active) setSkipInitialTear(false);
  const draw = personalDraw(row, access.signed);
  const played = !!(draw.sealed || draw.revealed);
  const hidden = played && !(revealed && draw.revealed);
  const prize = revealed ? prizeFor(row, access.signed) : undefined;
  const winner = !!prize;
  const detailButton = useRef<HTMLButtonElement>(null);
  const requested = useRef(false);
  useLayoutEffect(() => {
    if (!revealed || !requested.current) return;
    requested.current = false;
    if (document.activeElement === document.body) detailButton.current?.focus({ preventScroll: true });
  }, [revealed]);
  const now = Date.parse(row.serverNow);
  const control = lotteryControls(row, now)[0]!;
  const waiting = state === 'OPEN' && now >= Date.parse(row.drawAt);
  const joined = active && mine.eligible && state === 'OPEN' && !waiting;
  const monthly = !!minDays && mine.state === 'NONE' && !waiting && state === 'OPEN';
  const current = checkin.today.slice(0, 7) === row.month;
  const date = toBeijingParts(row.drawAt);
  const { time } = formatPreviewDateTime(row.drawAt);
  const day = date.month + '.' + String(date.day).padStart(2, '0');
  const checkinLabel = !current ? '签到记录' : checkin.done ? '今日已签到' : '点击签到';
  const signing = monthly && current && !checkin.done;
  const label = monthly
    ? signing && checkin.busy
      ? '签到中…'
      : checkinLabel
    : busy
      ? '报名中…'
      : '撕票参加';
  const progress = minDays && `${mine.count ?? 0} / ${minDays}`;
  const status = progress && state === 'OPEN' && !waiting ? progress + ' · ' + control.label : control.label;
  const tearing = joined && !skipInitialTear;
  const roster = row.result && !hidden && (
    <button className={styles.roster} onClick={() => open('winners')}>
      公开结果
    </button>
  );
  const schedule = (
    <time dateTime={row.drawAt}>
      <strong>{day}</strong>
      {time} 开奖
    </time>
  );

  function playShine(effect: 'hover') {
    if (!shine && matchMedia('(prefers-reduced-motion: no-preference)').matches) setShine(effect);
  }

  const [finished, finish] = useState(revealed);

  return (
    <article
      className={compact ? styles.ticket + ' ' + styles.homeTicket : styles.ticket}
      data-kind={row.kind}
      data-depth={props.depth}
      inert={!!props.depth}
      aria-hidden={!!props.depth}
      data-torn={joined || undefined}
      data-winner={winner || undefined}
      data-missed={(played && !hidden && !winner) || undefined}
      data-shine={winner ? (finished ? shine : 'win') : undefined}
      onPointerEnter={(e) => {
        if (winner && e.pointerType === 'mouse') playShine('hover');
      }}
      onAnimationEnd={(e) => {
        if (e.target !== e.currentTarget) return;
        if (winner && !finished) finish(true);
        if (shine) setShine(undefined);
      }}
      data-played={played || undefined}
      data-tear={tearing || undefined}
    >
      {props.depth !== undefined && <div aria-hidden="true" className={styles.edge} />}
      <TicketFace
        compact={compact}
        title={row.title}
        creator={row.creator.displayName || '成员'}
        prizes={prize ? [{ ...prize, quantity: 1 }] : row.prizes}
        monthly={row.kind === 'MONTHLY'}
      >
        {compact && !played && !minDays && <small>{row.creator.displayName || '成员'} 发起</small>}
        {minDays && state === 'OPEN' && !visitor && !limited && (
          <Stamps target={minDays} count={mine.count ?? 0} decorative={!joined && !waiting} />
        )}
      </TicketFace>
      <button
        type="button"
        ref={detailButton}
        className={styles.open}
        autoFocus={focus && hidden && !reveal}
        aria-label={'查看详情 · ' + row.title}
        onClick={() => open(hidden || state === 'OPEN' ? 'sealed' : 'detail')}
      />
      <div className={styles.end}>
        {hidden ? (
          <Scratch
            reveal={
              reveal
                ? () => {
                    requested.current = true;
                    reveal();
                  }
                : undefined
            }
            state={props.foilState}
            focus={focus}
          />
        ) : played ? (
          <>
            <div role="status" className={styles.outcome}>
              <strong>{prize ? '恭喜中奖' : '谢谢参与'}</strong>
              {prize ? <span>{prize.name} × 1</span> : '下次好运'}
            </div>
            {roster}
          </>
        ) : (
          <>
            {schedule}
            {roster ||
              (waiting ? (
                <strong>等待开奖</strong>
              ) : compact && visitor ? (
                <button className={styles.tear} onClick={() => open('detail')}>
                  查看详情
                </button>
              ) : limited ? (
                <strong>仅正式成员</strong>
              ) : visitor ? (
                <button className={styles.tear} onClick={() => hintLogin(minDays ? '签到' : '参加抽奖')}>
                  {minDays ? '登录后签到' : '登录后参加'}
                </button>
              ) : joined ? (
                <>
                  <b className={styles.seal} role="status">
                    已参加
                  </b>
                </>
              ) : control.action === 'join' || monthly ? (
                <button
                  className={styles.tear}
                  onClick={monthly ? (signing ? checkin.sign : checkin.show) : join}
                  disabled={busy || props.blocked || (signing && !checkin.ready)}
                >
                  {progress && <strong>{progress}</strong>}
                  {label}
                </button>
              ) : (
                <strong>{status}</strong>
              ))}
          </>
        )}
      </div>
      {tearing && (
        <div className={styles.end} aria-hidden="true">
          {schedule}
          <span className={styles.tear}>{progress || '撕票参加'}</span>
        </div>
      )}
    </article>
  );
}
