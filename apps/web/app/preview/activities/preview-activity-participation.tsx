'use client';

import { ACTIVITY_JOBS, jobMeetsSeat } from '@artzoo/domain';
import { Button, ConfigProvider } from 'antd';
import { type FormEvent, useId, useRef, useState } from 'react';
import { useOffline } from '../use-offline';
import { usePreviewActivityPlanning } from './preview-activity-planning';
import { usePreviewAccount } from '../profile/preview-account';
import { usePreviewIdentity } from '../profile/preview-identity';
import { RequirementIcon, requirementLabel } from '../../../components/activities/activity-ui';
import { artzooTheme } from '../../../components/astra-theme';
import type { PreviewActivity, PreviewRegistration } from './activities-preview-data';
import styles from './activity-detail-dialog.module.css';
import {
  canMovePreviewRegistration,
  isPreviewRegistrationValid,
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

function ActivityParticipation({ activity: source }: { activity: PreviewActivity }) {
  const { loginFor } = usePreviewIdentity();
  const {
    access: { signed: logged }
  } = usePreviewAccount();
  const { now, writeError } = usePreviewActivityPlanning();
  const signIn = () => loginFor('「' + activity.title + '」');
  const offline = useOffline();
  const confirmationId = useId();
  const confirmation = useRef<HTMLDialogElement>(null);
  const feedback = useRef<HTMLParagraphElement>(null);
  const [pending, setPending] = useState<PendingAction | null>(null);
  const {
    roster,
    registration,
    registeredCount,
    withdrawn,
    freeWithdrawal,
    register,
    move,
    withdraw,
    blocked
  } = usePreviewActivityRegistration(source);
  const activity = source.mode === 'SERIES' && source.period.number > 1 ? source : roster;
  const status = previewRegistrationStatus(activity, registration, now);
  const withdrawal = previewWithdrawal(activity, freeWithdrawal, now);
  const withdrawing = pending?.action === 'withdraw';
  const moving = pending?.action === 'move';
  const viewing = pending?.action === 'view';
  const draft = pending?.action === 'register' || moving ? pending.registration : null;
  const seats = roster.scene === 'GAME' ? previewActivitySeats(roster) : [];
  const draftSeat = draft?.scene === 'GAME' ? seats[draft.seatNumber - 1] : undefined;
  const dutyType = activity.scene === 'GAME' ? activity.dutyType : undefined;
  const ownSeat = registration?.scene === 'GAME' ? registration : undefined;
  const canMove = Boolean(ownSeat) && canMovePreviewRegistration(activity, now);
  const otherPeriod = activity.mode === 'SERIES' && activity.period.number > 1;
  const confirmed = activity.mode === 'SERIES' && activity.confirmed;
  const member =
    logged && viewing && roster.scene === 'GAME'
      ? ownSeat?.seatNumber === pending.seatNumber
        ? { name: '你', job: ownSeat.job }
        : previewSeatMember(roster, pending.seatNumber - 1)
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
  const message = activity.canceled
    ? '活动已取消'
    : otherPeriod && !confirmed
      ? '仅首期开放报名'
      : confirmed && !registration
        ? '已成团 · 名单已锁定'
        : withdrawn
          ? status === 'closed'
            ? '已退出报名 · 报名已截止'
            : '已退出报名'
          : registrationMessage;
  let withdrawalNotice: string | undefined;
  if (registration && !otherPeriod) {
    if (!withdrawal.allowed) withdrawalNotice = withdrawal.reason;
    else if (previewRegistrationStatus(activity, undefined, now) === 'closed')
      withdrawalNotice = '报名已截止';
  }
  function confirmationError() {
    if (!pending || viewing) return;
    if (offline) return '网络已断开，请联网后再确认。';
    if (writeError) return writeError;
    if (withdrawing) {
      if (!withdrawal.allowed || pending.registration !== registration)
        return '报名状态已变化，请返回活动详情确认。';
      return;
    }
    if (draft?.scene === 'GAME' && (!draftSeat || draftSeat.occupied))
      return '这个席位已被占用或移除，请返回重选。';
    if (moving) return canMove ? undefined : '当前不能换位，请返回活动详情。';
    if (blocked) return '当前无法报名游戏活动。';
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
    if (!confirmation.current || confirmation.current.open) return;
    setPending(next);
    confirmation.current.showModal();
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!logged || !pending || pending.action === 'view' || !canConfirm) return;
    const accepted =
      pending.action === 'withdraw'
        ? withdraw(activity, pending.registration)
        : pending.action === 'move'
          ? activity.scene === 'GAME' && registration && move(activity, registration, pending.registration)
          : register(activity, pending.registration);
    if (!accepted) return;
    confirmation.current?.close();
    requestAnimationFrame(() => feedback.current?.focus({ preventScroll: true }));
  }

  return (
    <section className={styles.participation}>
      <h3>活动参与</h3>
      <RegistrationCount count={registeredCount} capacity={activity.capacity} />
      <p ref={feedback} className={styles.registrationStatus} role="status" tabIndex={-1}>
        {status === 'open' && blocked
          ? '当前记点已达 3 点，暂时无法报名新的游戏活动。'
          : !logged && status === 'open'
            ? null
            : message}
      </p>
      {registration && !otherPeriod && !confirmed && (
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
      {activity.scene === 'GAME' && !activity.canceled ? (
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
                    data-occupied={seat.occupied || undefined}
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
        <button className={styles.register} type="button" aria-haspopup="dialog" onClick={signIn}>
          登录后报名
        </button>
      )}
      <dialog
        className={styles.registrationDialog}
        id={confirmationId}
        ref={confirmation}
        aria-labelledby={confirmationId + '-title'}
        onClose={(event) => {
          if (!event.currentTarget.open) setPending(null);
        }}
      >
        <form className={styles.registrationForm} onSubmit={submit}>
          <h2 id={confirmationId + '-title'}>
            {viewing
              ? previewSeatLabel(seats, pending.seatNumber)
              : withdrawing
                ? '确认退出报名'
                : moving
                  ? '确认换席位'
                  : registrationTitle}
          </h2>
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
          {withdrawing && withdrawal.allowed && (
            <p>{withdrawal.points === 1 ? '距开场不足2小时，预计记1点。' : '无违规，不记点数。'}</p>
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
          {conflict && <p role="alert">{conflict}</p>}
          <div className={styles.registrationActions}>
            <button
              className={styles.cancelRegistration}
              type="button"
              onClick={() => confirmation.current?.close()}
              autoFocus
            >
              {viewing ? '关闭' : conflict ? '返回活动' : '取消'}
            </button>
            {viewing ? null : withdrawing ? (
              <Button
                className={styles.withdrawRegistration}
                htmlType="submit"
                type="primary"
                danger
                disabled={!canConfirm}
              >
                确认退出报名
              </Button>
            ) : (
              <button className={styles.register} type="submit" disabled={!canConfirm}>
                {moving ? '确认换位' : '确认报名'}
              </button>
            )}
          </div>
        </form>
      </dialog>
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
