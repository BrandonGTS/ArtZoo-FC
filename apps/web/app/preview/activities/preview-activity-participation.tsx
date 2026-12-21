'use client';

import { ACTIVITY_JOBS, jobMeetsSeat } from '@artzoo/domain';
import { Button, ConfigProvider } from 'antd';
import { useEffect, useId, useRef, useState } from 'react';
import { ActivityConfirmation } from './activity-confirmation';
import { usePreviewActivityPlanning } from './preview-activity-planning';
import { usePreviewAccount } from '../profile/preview-account';
import { useLoginHint } from '../profile/preview-identity';
import { RequirementIcon, requirementLabel } from '../../../components/activities/activity-ui';
import { artzooTheme } from '../../../components/astra-theme';
import type { PreviewActivity, PreviewRegistration } from './activities-preview-data';
import styles from './activity-detail-dialog.module.css';
import {
  canMovePreviewRegistration,
  isCanceledActivity,
  isPreviewRegistrationValid,
  previewActivityStatus,
  previewActivitySeats,
  previewRegistrationStatus,
  previewSeatMember,
  previewWithdrawal,
  usePreviewActivityRegistration
} from './preview-activity-registrations';
import PreviewActivityTeamTabs, { previewSeatLabel } from './preview-activity-team-tabs';

type PendingAction =
  | { action: 'register' | 'move' | 'withdraw'; registration: PreviewRegistration }
  | { action: 'view'; seatNumber: number };

function RegistrationCount({ count, capacity }: { count: number; capacity: number | null }) {
  return (
    <p className={styles.count}>
      <strong>{capacity === null ? count : `${count} / ${capacity}`}</strong>{' '}
      <span>{capacity === null ? '人已报名 · 不限人数' : '人已报名'}</span>
    </p>
  );
}

function ActivityParticipation({ activity }: { activity: PreviewActivity }) {
  const {
    access: { signed: logged },
    reviews
  } = usePreviewAccount();
  const { now, scoresUnavailable } = usePreviewActivityPlanning();
  const confirmationId = useId();
  const feedback = useRef<HTMLParagraphElement>(null);
  // Keep messages in the dialog's accessible subtree, but place them above
  // its clipping boundary at the same viewport offset as the other hints.
  const hintLayer = useRef<HTMLDivElement>(null);
  const { hintLogin, contextHolder } = useLoginHint(() => {
    const layer = hintLayer.current;
    return layer && typeof layer.showPopover === 'function'
      ? layer
      : (feedback.current?.closest('dialog') ?? document.body);
  });
  useEffect(() => {
    const layer = hintLayer.current;
    if (!layer || typeof layer.showPopover !== 'function') return;
    // AntD removes the portal children after the last message finishes exiting.
    const sync = () => layer.togglePopover(layer.childElementCount > 0);
    const observer = new MutationObserver(sync);
    observer.observe(layer, { childList: true });
    return () => observer.disconnect();
  }, [logged]);
  const signIn = () => hintLogin('报名');
  const [pending, setPending] = useState<PendingAction | null>(null);
  const { registration, registeredCount, withdrawn, blocked } = usePreviewActivityRegistration(activity);
  const canceled = isCanceledActivity(activity);
  const pendingCancellation = previewActivityStatus(activity, registeredCount, now) === 'SERIES_PENDING';
  const status = previewRegistrationStatus(activity, registration, now);
  const withdrawal = previewWithdrawal(activity, now);
  const withdrawing = pending?.action === 'withdraw';
  const moving = pending?.action === 'move';
  const viewing = pending?.action === 'view';
  const draft = pending?.action === 'register' || moving ? pending.registration : null;
  const seats = activity.scene === 'GAME' ? previewActivitySeats(activity) : [];
  const draftSeat = draft?.scene === 'GAME' ? seats[draft.seatNumber - 1] : undefined;
  const dutyType = activity.scene === 'GAME' ? activity.dutyType : undefined;
  const ownSeat = registration?.scene === 'GAME' ? registration : undefined;
  const canMove = Boolean(ownSeat) && canMovePreviewRegistration(activity, now);
  const otherPeriod = activity.mode === 'SERIES' && activity.period.number > 1;
  const confirmed = activity.mode === 'SERIES' && activity.confirmed;
  const member =
    logged && viewing && !canceled && activity.scene === 'GAME'
      ? ownSeat?.seatNumber === pending.seatNumber
        ? { name: '你', job: ownSeat.job }
        : previewSeatMember(activity, pending.seatNumber - 1)
      : undefined;
  const availableJobs =
    dutyType && draftSeat
      ? ACTIVITY_JOBS.filter(({ name }) => jobMeetsSeat(draftSeat.requirement, name))
      : [];
  const registrationTitle =
    draft?.scene === 'GAME' && draftSeat
      ? [previewSeatLabel(seats, draft.seatNumber), dutyType && requirementLabel(draftSeat.requirement)]
          .filter(Boolean)
          .join(' · ')
      : '确认报名';
  const messages = {
    open: activity.scene === 'GAME' ? '选择空席位报名。' : '',
    closed: '报名已截止',
    full: '报名人数已满。',
    registered: '已报名'
  };
  const registrationMessage =
    registration?.scene === 'GAME'
      ? ['已报名', previewSeatLabel(seats, registration.seatNumber), registration.job]
          .filter(Boolean)
          .join(' · ')
      : messages[status];
  function participationMessage() {
    if (canceled) return activity.mode === 'SERIES' && activity.seriesCanceled ? '整组已取消' : '活动已取消';
    if (pendingCancellation) return '未能成团，等待系统处理。';
    if (otherPeriod && !confirmed) return '仅首期开放报名';
    if (confirmed && !registration) return '已成团 · 名单已锁定';
    if (withdrawn) return status === 'closed' ? '已退出报名 · 报名已截止' : '已退出报名';
    return registrationMessage;
  }
  const message = participationMessage();
  let withdrawalNotice: string | undefined;
  if (registration && !otherPeriod) {
    if (!withdrawal.allowed) withdrawalNotice = withdrawal.reason;
    else if (previewRegistrationStatus(activity, undefined, now) === 'closed')
      withdrawalNotice = '报名已截止';
  }
  function confirmationError() {
    if (!pending || viewing) return;
    if (withdrawing) {
      if (!withdrawal.allowed || !registration) return '报名状态已变化，请返回活动详情确认。';
      return;
    }
    if (draft?.scene === 'GAME' && (!draftSeat || draftSeat.occupied))
      return '这个席位已被占用或移除，请返回重选。';
    if (moving) return canMove ? undefined : '当前不能换位，请返回活动详情。';
    if (blocked) return scoresUnavailable ? '暂时无法核实记点，请返回活动重试。' : '当前无法报名游戏活动。';
    if (status !== 'open') return message;
  }
  const conflict = confirmationError();
  const canConfirm = !conflict && (withdrawing || (!!draft && isPreviewRegistrationValid(activity, draft)));

  function chooseSeat(seatNumber: number, seat: (typeof seats)[number]) {
    if (seat.occupied || ownSeat?.seatNumber === seatNumber) {
      openConfirmation({ action: 'view', seatNumber });
    } else {
      const job =
        canMove && ownSeat?.job && jobMeetsSeat(seat.requirement, ownSeat.job) ? ownSeat.job : undefined;
      openConfirmation({
        action: canMove ? 'move' : 'register',
        registration: { scene: 'GAME', seatNumber, job }
      });
    }
  }

  function openConfirmation(next: PendingAction) {
    if (!logged) return signIn();
    if (!pending) setPending(next);
  }

  return (
    <section className={styles.participation}>
      {contextHolder}
      {!logged && (
        <div
          ref={hintLayer}
          popover="manual"
          role="region"
          aria-label="操作提示"
          className={styles.hintLayer}
        />
      )}
      <h3>活动参与</h3>
      <RegistrationCount count={registeredCount} capacity={activity.capacity} />
      <p ref={feedback} className={styles.registrationStatus} role="status" tabIndex={-1}>
        {status === 'open' && blocked
          ? scoresUnavailable
            ? reviews.loading
              ? '正在核实记点…'
              : '暂时无法核实记点。'
            : '当前记点已达 3 点，暂时无法报名新的游戏活动。'
          : !logged && status === 'open'
            ? null
            : message}
      </p>
      {status === 'open' && blocked && scoresUnavailable && !reviews.loading && (
        <button type="button" className={styles.attendanceAction} onClick={reviews.refresh}>
          重新读取记点
        </button>
      )}
      {confirmed && !canceled && activity.capacity !== null && registeredCount < activity.capacity && (
        <p className={styles.withdrawalNotice}>本期有空位，请联系发起者协调。已锁定的名单不开放报名。</p>
      )}
      {confirmed && registration && !canceled && (
        <p className={styles.withdrawalNotice}>已成团，不能再退出或换位。</p>
      )}
      {registration && !canceled && !otherPeriod && !confirmed && (
        <>
          {withdrawalNotice && <p className={styles.withdrawalNotice}>{withdrawalNotice}</p>}
          <Button
            className={styles.withdrawRegistration}
            data-guide="withdraw"
            htmlType="button"
            danger
            block
            aria-haspopup="dialog"
            aria-controls={confirmationId}
            disabled={!withdrawal.allowed}
            onClick={() => openConfirmation({ action: 'withdraw', registration })}
          >
            退出报名
          </Button>
        </>
      )}
      {activity.scene === 'GAME' && !canceled ? (
        <PreviewActivityTeamTabs seats={seats} label="报名队伍" ownSeatNumber={ownSeat?.seatNumber}>
          {(teamSeats) => (
            <div className={styles.seats} role="group" aria-label="报名席位">
              {teamSeats.map(({ seat, seatNumber }, index) => {
                const mine = registration?.scene === 'GAME' && registration.seatNumber === seatNumber;
                const selected = draft?.scene === 'GAME' && draft.seatNumber === seatNumber;
                const occupation = mine ? '我的席位' : seat.occupied ? '已占用' : '空位';
                const requirement = dutyType ? requirementLabel(seat.requirement) : '';
                const label = [previewSeatLabel(seats, seatNumber), requirement, occupation]
                  .filter(Boolean)
                  .join(' · ');
                return (
                  <button
                    key={seatNumber}
                    type="button"
                    className={styles.seatChoice}
                    data-occupied={(seat.occupied && !mine) || undefined}
                    data-registered={mine || undefined}
                    aria-label={label}
                    aria-pressed={mine || selected}
                    aria-haspopup="dialog"
                    aria-controls={confirmationId}
                    disabled={
                      !logged
                        ? seat.occupied || status !== 'open'
                        : !seat.occupied && !mine && (status !== 'open' || blocked) && !canMove
                    }
                    onClick={() => chooseSeat(seatNumber, seat)}
                  >
                    {dutyType ? (
                      <RequirementIcon
                        value={mine && ownSeat?.job ? { kind: 'JOB', job: ownSeat.job } : seat.requirement}
                      />
                    ) : (
                      <strong>{index + 1}</strong>
                    )}
                    <span>{requirement && occupation === '空位' ? requirement : occupation}</span>
                  </button>
                );
              })}
            </div>
          )}
        </PreviewActivityTeamTabs>
      ) : (
        logged &&
        activity.scene === 'OFFLINE' &&
        status === 'open' && (
          <button
            className={styles.register}
            type="button"
            aria-haspopup="dialog"
            aria-controls={confirmationId}
            onClick={() => openConfirmation({ action: 'register', registration: { scene: 'OFFLINE' } })}
          >
            报名参加活动
          </button>
        )
      )}
      {!logged && status === 'open' && (
        <button className={styles.register} type="button" onClick={signIn}>
          登录后报名
        </button>
      )}
      {pending && (
        <ActivityConfirmation
          activity={activity}
          id={confirmationId}
          action={pending.action}
          title={
            viewing
              ? previewSeatLabel(seats, pending.seatNumber)
              : withdrawing
                ? '确认退出报名'
                : moving
                  ? '确认换席位'
                  : registrationTitle
          }
          conflict={conflict}
          disabled={!canConfirm}
          choice={draft ?? undefined}
          onClose={(accepted) => {
            setPending(null);
            if (accepted) requestAnimationFrame(() => feedback.current?.focus({ preventScroll: true }));
          }}
        >
          {draft && !conflict && activity.mode === 'SERIES' && (
            <p>本次报名涵盖全部 {activity.period.total} 期。成团后不能退出或换位。</p>
          )}
          {viewing && !member && <p role="status">席位信息已变化，请返回查看。</p>}
          {member && <p>{[member.name, member.job].filter(Boolean).join(' · ')}</p>}
          {moving && ownSeat && draft?.scene === 'GAME' && (
            <dl className={styles.facts}>
              <div>
                <dt>原席位</dt>
                <dd>
                  {[previewSeatLabel(seats, ownSeat.seatNumber), ownSeat.job].filter(Boolean).join(' · ')}
                </dd>
              </div>
              <div>
                <dt>新席位</dt>
                <dd>
                  {[
                    previewSeatLabel(seats, draft.seatNumber),
                    dutyType && draftSeat && requirementLabel(draftSeat.requirement),
                    draft.job
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </dd>
              </div>
            </dl>
          )}
          {!!availableJobs.length && (
            <fieldset className={styles.jobChoices} aria-label="参加职业">
              {availableJobs.map(({ name }) => (
                <button
                  key={name}
                  type="button"
                  aria-pressed={draft?.scene === 'GAME' && draft.job === name}
                  onClick={() =>
                    setPending((current) =>
                      (current?.action === 'register' || current?.action === 'move') &&
                      current.registration.scene === 'GAME'
                        ? { ...current, registration: { ...current.registration, job: name } }
                        : current
                    )
                  }
                >
                  <RequirementIcon value={{ kind: 'JOB', job: name }} />
                  <span>{name}</span>
                </button>
              ))}
            </fieldset>
          )}
        </ActivityConfirmation>
      )}
    </section>
  );
}

export default function PreviewActivityParticipation({ activity }: { activity: PreviewActivity }) {
  const { access } = usePreviewAccount();
  return (
    <ConfigProvider theme={artzooTheme} button={{ autoInsertSpace: false }}>
      <ActivityParticipation key={access.accountId} activity={activity} />
    </ConfigProvider>
  );
}
