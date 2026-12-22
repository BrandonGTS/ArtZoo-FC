'use client';

import { toBeijingPicker } from '@artzoo/domain';
import { type FormEvent, useId, useLayoutEffect, useRef, useState } from 'react';
import { errorDetail } from '../client';
import { usePreviewAccount, useInbox } from '../profile/preview-account';
import { useOffline } from '../use-offline';
import type { PreviewSingleGameActivity, PreviewAttendanceResult } from './activities-preview-data';
import {
  attendanceCurrent,
  attendanceRows,
  attendanceReasonError,
  attendanceWriter,
  type AttendanceAction,
  type AttendanceRow
} from './activity-attendance';
import { activityChanged } from './activity-client';
import styles from './activity-detail-dialog.module.css';
import { usePreviewActivityPlanning } from './preview-activity-planning';
import PreviewActivityTeamTabs, { previewSeatLabel } from './preview-activity-team-tabs';

const labels = { PRESENT: '已签到', ABSENT: '未到场' };
const sources = { HOST: '手动登记', AUTO: '系统登记', REVIEW: '申诉更正' };
const outcome = (status: PreviewAttendanceResult) => (status === 'PRESENT' ? '到场' : '缺席');
const opposite = (status: PreviewAttendanceResult) => (status === 'PRESENT' ? 'ABSENT' : 'PRESENT');
const time = (date: string) => toBeijingPicker(date, 'second').replace('T', ' ');
type Props = { activity: PreviewSingleGameActivity };

function AttendanceConfirmation({
  activity,
  action,
  close
}: Props & { action: AttendanceAction; close(accepted: boolean): void }) {
  const { access } = usePreviewAccount();
  const inbox = useInbox();
  const offline = useOffline();
  const { now } = usePreviewActivityPlanning();
  const { appeal, status, row } = action;
  const { name, seatNumber, slot } = row;
  const [save] = useState(() => attendanceWriter(access.accountId));
  const [busy, mark] = useState(false);
  const [reason, setReason] = useState('');
  const [issue, validate] = useState<string>();
  const [failure, fail] = useState('');
  const [stale, invalidate] = useState(false);
  const accepted = useRef(false);
  const active = useRef<AbortController>(undefined);
  const dialog = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const titleId = useId();
  const changed = stale || !attendanceCurrent(action, activity, access.accountId, now);
  const blocked = busy || offline || changed;
  const confirm = slot.status
    ? '确认更正为' + outcome(status)
    : status === 'PRESENT'
      ? '确认签到'
      : '确认缺席';

  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => {
      active.current?.abort();
      element?.close();
    };
  }, []);
  function refresh() {
    window.dispatchEvent(new Event(activityChanged));
    inbox.refresh();
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (blocked || active.current || !access.signed) return;
    const invalid = appeal && attendanceReasonError(reason);
    if (invalid) {
      validate(invalid);
      field.current?.focus();
      return;
    }
    const controller = new AbortController();
    active.current = controller;
    mark(true);
    fail('');
    try {
      await save(access.accountId, activity, action, reason);
      if (controller.signal.aborted) return;
      accepted.current = true;
      dialog.current?.close();
      refresh();
    } catch (error) {
      if (controller.signal.aborted) return;
      const { code, message } = errorDetail(error);
      fail(message);
      if (
        [
          'CONFLICT',
          'NOT_FOUND',
          'FORBIDDEN',
          'SESSION_CHANGED',
          'ACCOUNT_DISABLED',
          'UNAUTHENTICATED'
        ].includes(code)
      ) {
        invalidate(true);
        refresh();
      }
    } finally {
      if (!controller.signal.aborted) mark(false);
      active.current = undefined;
    }
  }

  return (
    <dialog
      ref={dialog}
      className={styles.registrationDialog}
      aria-labelledby={titleId}
      onCancel={(event) => {
        if (active.current) event.preventDefault();
      }}
      onClose={(event) => {
        if (!event.currentTarget.open) close(accepted.current);
      }}
    >
      <form className={styles.registrationForm} onSubmit={submit} aria-busy={busy} noValidate>
        <h2 id={titleId}>{appeal ? '申请更正到场结果' : confirm}</h2>
        <p>
          {name} · {previewSeatLabel(activity.registrationSeats ?? [], seatNumber)}
        </p>
        {appeal && slot.status ? (
          <>
            <p>
              当前{labels[slot.status]}，申请更正为{outcome(status)}。
            </p>
            {slot.deadline && <p>请在北京时间 {time(slot.deadline)} 前提交。</p>}
            <label className={styles.attendanceReason}>
              更正理由
              <textarea
                ref={field}
                rows={3}
                required
                value={reason}
                disabled={busy}
                aria-invalid={!!issue}
                aria-describedby={titleId + '-count' + (issue ? ' ' + titleId + '-error' : '')}
                onChange={(event) => {
                  setReason(event.target.value);
                  validate(undefined);
                  if (!changed) fail('');
                }}
              />
            </label>
            <span id={titleId + '-count'}>{Array.from(reason.trim()).length} / 1000 字</span>
            {issue && (
              <p id={titleId + '-error'} role="alert">
                {issue}
              </p>
            )}
          </>
        ) : (
          <p>
            {status === 'ABSENT'
              ? '登记缺席后将记 2 点。'
              : slot.status === 'ABSENT'
                ? '更正为到场后将撤销本次缺席记点。'
                : '请确认该成员已到场。'}
            活动结束前可更正。
          </p>
        )}
        {(changed || offline || failure) && (
          <p role="alert">
            {changed
              ? failure || '记录或可操作时间已变化，请返回活动查看。'
              : offline
                ? '网络已断开，请联网后再提交。'
                : failure}
          </p>
        )}
        <div className={styles.registrationActions}>
          <button
            className={styles.cancelRegistration}
            type="button"
            disabled={busy}
            autoFocus
            onClick={() => dialog.current?.close()}
          >
            {changed ? '返回活动' : '返回'}
          </button>
          <button className={styles.register} type="submit" disabled={blocked}>
            {busy ? '正在提交…' : appeal ? '提交申请' : confirm}
          </button>
        </div>
      </form>
    </dialog>
  );
}

export default function PreviewActivityAttendance({ activity }: Props) {
  const { now } = usePreviewActivityPlanning();
  const { access } = usePreviewAccount();
  const { accountId } = access;
  const rows = attendanceRows(activity, accountId, now);
  const [action, open] = useState<AttendanceAction>();
  const [message, notify] = useState('');
  const section = useRef<HTMLElement>(null);
  const seats = activity.registrationSeats ?? [];
  const ended = now >= Date.parse(activity.startsAt) + activity.durationMinutes * 60000;
  if (!access.signed || !rows.length) return null;

  function button(row: AttendanceRow, status: PreviewAttendanceResult, label: string, appeal = false) {
    return (
      <button
        type="button"
        className={styles.attendanceAction}
        aria-haspopup="dialog"
        aria-label={[row.name, previewSeatLabel(seats, row.seatNumber), label].join(' ')}
        onClick={() => {
          notify('');
          open({ id: activity.id, scheduleVersion: activity.scheduleVersion, row, status, appeal });
        }}
      >
        {label}
      </button>
    );
  }

  function list(visible: AttendanceRow[]) {
    return visible.length === 0 ? (
      <p>本队暂无有效报名。</p>
    ) : (
      <ul className={styles.attendanceList} role="list">
        {visible.map((row) => {
          const { mine, name, seatNumber, slot, canMark, canAppeal } = row;
          const { status, source, recordedAt } = slot;
          return (
            <li key={slot.registrationId} className={styles.attendanceRow}>
              <div className={styles.attendancePerson}>
                <strong>{name}</strong>
                <span>{previewSeatLabel(seats, seatNumber)}</span>
              </div>
              <p data-attendance-result={seatNumber} tabIndex={-1}>
                {status ? labels[status] : ended ? '待系统结算' : '未登记'}
                {mine && slot.pending && ' · 申诉中'}
              </p>
              {canMark && (
                <div className={styles.attendanceChoices}>
                  {status ? (
                    button(row, opposite(status), '改为' + outcome(opposite(status)))
                  ) : (
                    <>
                      {button(row, 'PRESENT', '签到')}
                      {button(row, 'ABSENT', '缺席')}
                    </>
                  )}
                </div>
              )}
              {canAppeal && status && button(row, opposite(status), '申请更正', true)}
              {status && source && (
                <span className={styles.attendanceStamp}>
                  {sources[source]}
                  {recordedAt && (
                    <>
                      {' '}
                      · <time dateTime={recordedAt}>{time(recordedAt)}</time>（北京时间）
                    </>
                  )}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    );
  }
  return (
    <section className={styles.section} ref={section} aria-label="到场登记">
      <h3>到场记录</h3>
      {ended && <p className={styles.withdrawalNotice}>到场登记已截止。</p>}
      {message && <p role="status">{message}</p>}
      {activity.owned && activity.creatorId === accountId ? (
        <PreviewActivityTeamTabs
          seats={seats}
          label="签到队伍"
          ownSeatNumber={rows.find((row) => row.mine)?.seatNumber}
        >
          {(team) => list(rows.filter((row) => team.some((seat) => seat.seatNumber === row.seatNumber)))}
        </PreviewActivityTeamTabs>
      ) : (
        list(rows)
      )}
      {action && (
        <AttendanceConfirmation
          activity={activity}
          action={action}
          close={(saved) => {
            open(undefined);
            if (!saved) return;
            notify(action.appeal ? '已提交更正申请。' : '已保存到场记录。');
            requestAnimationFrame(() =>
              section.current
                ?.querySelector<HTMLElement>('[data-attendance-result="' + action.row.seatNumber + '"]')
                ?.focus({ preventScroll: true })
            );
          }}
        />
      )}
    </section>
  );
}
