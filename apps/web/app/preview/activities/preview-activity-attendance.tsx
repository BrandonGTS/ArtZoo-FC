'use client';

import { type FormEvent, useId, useRef, useState } from 'react';
import { artzooTheme } from '../../../components/astra-theme';
import type { PreviewSingleGameActivity } from './activities-preview-data';
import { usePreviewAccount } from '../profile/preview-account';
import { validExplanation } from '../activity-penalties/penalties';
import styles from './activity-detail-dialog.module.css';
import { usePreviewActivityPlanning } from './preview-activity-planning';
import {
  previewActivitySeats,
  previewActivityStatus,
  previewSeatMember,
  usePreviewActivityRegistration
} from './preview-activity-registrations';
import PreviewActivityTeamTabs, { previewSeatLabel } from './preview-activity-team-tabs';

const resultLabels = { PRESENT: '已签到', ABSENT: '未到场' };
type PendingAttendance = { action: 'check-in' | 'correction'; seatNumber: number };

export default function PreviewActivityAttendance({ activity }: { activity: PreviewSingleGameActivity }) {
  const { saveActivities, now, writeError } = usePreviewActivityPlanning();
  const { reviews } = usePreviewAccount();
  const { registeredCount, registration, roster } = usePreviewActivityRegistration(activity);
  const status = previewActivityStatus(activity, registeredCount, now);
  const dialog = useRef<HTMLDialogElement>(null);
  const section = useRef<HTMLElement>(null);
  const titleId = useId();
  const [pending, setPending] = useState<PendingAttendance>();
  const [reason, setReason] = useState('');
  const inProgress = status === 'IN_PROGRESS';
  const ended = status === 'TIME_ENDED';
  if ((!inProgress && !ended) || roster.mode !== 'SINGLE' || roster.scene !== 'GAME') return null;

  const ownSeat = registration?.scene === 'GAME' ? registration.seatNumber : undefined;
  const seats = previewActivitySeats(roster);
  const rows = seats.flatMap((seat, index) => {
    const seatNumber = index + 1;
    const mine = seatNumber === ownSeat;
    if (!seat.occupied && !mine) return [];
    const name = mine ? '你' : (previewSeatMember(roster, index)?.name ?? '成员');
    const review = reviews.attendance(activity.id, seatNumber);
    const result = review.status ?? activity.attendance?.[seatNumber]?.status;
    const record = result && { status: result, correction: mine && review.pending };
    return [{ seatNumber, mine, name, record }];
  });
  const selected = rows.find(({ seatNumber }) => seatNumber === pending?.seatNumber);
  const correcting = pending?.action === 'correction';
  const requested = selected?.record?.status === 'ABSENT' ? 'PRESENT' : 'ABSENT';

  function openAttendance(action: PendingAttendance['action'], seatNumber: number) {
    if (!dialog.current || dialog.current.open) return;
    setPending({ action, seatNumber });
    setReason('');
    dialog.current.showModal();
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (writeError || !selected || !pending) return;
    if (pending.action === 'check-in') {
      if (!inProgress || !activity.owned || selected.record?.status === 'PRESENT') return;
      const attendance = { ...activity.attendance, [selected.seatNumber]: { status: 'PRESENT' as const } };
      if (!saveActivities([{ ...activity, attendance }])) return;
    } else {
      if (
        !ended ||
        registration?.scene !== 'GAME' ||
        !selected.mine ||
        !selected.record ||
        selected.record.correction ||
        !validExplanation(reason)
      )
        return;
      if (
        !reviews.correct(
          {
            ...activity,
            registeredCount: roster.registeredCount,
            registrationSeats: seats,
            initialRegistration: registration
          },
          selected.seatNumber,
          selected.record.status,
          reason
        )
      )
        return;
    }
    dialog.current?.close();
    requestAnimationFrame(() =>
      section.current
        ?.querySelector<HTMLElement>(`[data-attendance-result="${selected.seatNumber}"]`)
        ?.focus({ preventScroll: true })
    );
  }

  return (
    <section className={styles.section} ref={section} aria-label="到场登记">
      <h3>到场记录</h3>
      {ended && <p className={styles.withdrawalNotice}>到场登记已截止。</p>}
      <PreviewActivityTeamTabs seats={seats} label="签到队伍" ownSeatNumber={ownSeat}>
        {(teamSeats) => {
          const teamRows = rows.filter(({ seatNumber }) =>
            teamSeats.some((seat) => seat.seatNumber === seatNumber)
          );
          return teamRows.length === 0 ? (
            <p>{teamSeats.length < seats.length ? '本队暂无有效报名。' : '暂无有效报名。'}</p>
          ) : (
            <ul className={styles.attendanceList} role="list">
              {teamRows.map(({ seatNumber, mine, name, record }) => (
                <li key={seatNumber} className={styles.attendanceRow}>
                  <div className={styles.attendancePerson}>
                    <strong>{name}</strong>
                    <span>{previewSeatLabel(seats, seatNumber)}</span>
                  </div>
                  <p
                    data-attendance-result={seatNumber}
                    style={record?.correction ? { color: artzooTheme.token?.colorError } : undefined}
                    tabIndex={-1}
                  >
                    {record?.correction ? '申诉中' : record ? resultLabels[record.status] : '未签到'}
                  </p>
                  {inProgress && activity.owned && record?.status !== 'PRESENT' && (
                    <button
                      type="button"
                      className={styles.attendanceAction}
                      aria-label={name + ' 签到'}
                      aria-haspopup="dialog"
                      onClick={() => openAttendance('check-in', seatNumber)}
                    >
                      签到
                    </button>
                  )}
                  {ended && mine && record && !record.correction && (
                    <button
                      type="button"
                      className={styles.attendanceAction}
                      aria-haspopup="dialog"
                      onClick={() => openAttendance('correction', seatNumber)}
                    >
                      申请更正
                    </button>
                  )}
                </li>
              ))}
            </ul>
          );
        }}
      </PreviewActivityTeamTabs>
      <dialog
        ref={dialog}
        className={styles.registrationDialog}
        aria-labelledby={titleId}
        onClose={(event) => {
          if (!event.currentTarget.open) setPending(undefined);
        }}
      >
        <form className={styles.registrationForm} onSubmit={submit}>
          <h2 id={titleId}>{correcting ? '申请更正到场结果' : '确认签到'}</h2>
          {correcting ? (
            <>
              <p>
                当前{selected?.record ? resultLabels[selected.record.status] : ''}，申请更正为
                {requested === 'PRESENT' ? '到场' : '未到场'}。
              </p>
              <label className={styles.attendanceReason}>
                更正理由
                <textarea
                  required
                  rows={3}
                  maxLength={1000}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                />
              </label>
            </>
          ) : (
            <p>{selected && `${selected.name} · ${previewSeatLabel(seats, selected.seatNumber)}`}</p>
          )}
          {writeError && <p role="alert">{writeError}</p>}
          <div className={styles.registrationActions}>
            <button
              className={styles.cancelRegistration}
              type="button"
              onClick={() => dialog.current?.close()}
              autoFocus
            >
              返回
            </button>
            <button
              className={styles.register}
              type="submit"
              disabled={!!writeError || !selected || (correcting && !validExplanation(reason))}
            >
              {correcting ? '提交申请' : '确认签到'}
            </button>
          </div>
        </form>
      </dialog>
    </section>
  );
}
