import { isMemberId } from '@artzoo/domain';
import { AccountApiError } from '../../../components/account/api';
import { apiWrite } from '../client';
import type {
  AttendanceSlot,
  PreviewAttendanceResult,
  PreviewSingleGameActivity
} from './activities-preview-data';

export type AttendanceRow = {
  seatNumber: number;
  name: string;
  mine: boolean;
  slot: AttendanceSlot;
  canMark: boolean;
  canAppeal: boolean;
};

export type AttendanceAction = {
  id: string;
  scheduleVersion?: number;
  row: AttendanceRow;
  status: PreviewAttendanceResult;
  appeal: boolean;
};

export function attendanceRows(
  activity: PreviewSingleGameActivity,
  viewer: string,
  now: number
): AttendanceRow[] {
  const { scene, mode, canceled, registration, registrationSeats, attendanceSlots } = activity;
  // Only the server knows whether the game proceeded. The current roster
  // may have shrunk after opening without invalidating the remaining records.
  const start = Date.parse(activity.startsAt);
  const end = start + activity.durationMinutes * 60000;
  if (
    !isMemberId(viewer) ||
    scene !== 'GAME' ||
    mode !== 'SINGLE' ||
    canceled ||
    !attendanceSlots ||
    !registrationSeats ||
    !(now >= start)
  )
    return [];
  const host = activity.creatorId === viewer && !!activity.owned;
  return registrationSeats.flatMap(({ occupied, member }, index) => {
    const seatNumber = index + 1;
    const slot = attendanceSlots[seatNumber];
    if (
      !occupied ||
      !slot ||
      !isMemberId(slot.registrationId) ||
      !Number.isSafeInteger(slot.version) ||
      slot.version < 0 ||
      (slot.version === 0) !== (slot.status === undefined)
    )
      return [];
    const mine =
      registration?.scene === 'GAME' &&
      registration.seatNumber === seatNumber &&
      slot.registrationId === registration.id;
    if (!host && !mine) return [];
    if (slot.status !== undefined && slot.status !== 'PRESENT' && slot.status !== 'ABSENT') return [];
    return [
      {
        seatNumber,
        name: mine ? '你' : (member?.name ?? '成员'),
        mine,
        slot,
        canMark: host && now < end && !slot.settled && slot.canMark === true,
        canAppeal:
          mine &&
          now >= end &&
          !!slot.status &&
          slot.canAppeal === true &&
          !slot.pending &&
          (slot.deadline === undefined || now < Date.parse(slot.deadline))
      }
    ];
  });
}

export function attendanceCurrent(
  action: AttendanceAction,
  activity: PreviewSingleGameActivity,
  viewer: string,
  now: number
) {
  if (action.id !== activity.id || action.scheduleVersion !== activity.scheduleVersion) return false;
  const row = attendanceRows(activity, viewer, now).find((r) => r.seatNumber === action.row.seatNumber);
  return (
    !!row &&
    row.slot.registrationId === action.row.slot.registrationId &&
    row.slot.version === action.row.slot.version &&
    row.slot.status === action.row.slot.status &&
    row.slot.status !== action.status &&
    (action.appeal ? row.canAppeal : row.canMark)
  );
}

export function attendanceReasonError(value: string) {
  const n = Array.from(value.trim()).length;
  if (!n) return '请填写更正理由。';
  if (n > 1000) return '更正理由最多 1000 字。';
}

type Write = (path: string, body: object, requestId: string) => Promise<unknown>;

// Each confirmation keeps one immutable registration and result version. A poll
// cannot redirect the submission to a new occupant of the same seat.
export function attendanceWriter(owner: string, send: Write = apiWrite) {
  let pending: { key: string; requestId: string } | undefined;
  let sending = false;
  return async (
    viewer: string,
    activity: PreviewSingleGameActivity,
    action: AttendanceAction,
    reason: string,
    now = Date.now()
  ) => {
    const { id, scheduleVersion, status, appeal } = action;
    if (
      sending ||
      viewer !== owner ||
      !isMemberId(id) ||
      !Number.isSafeInteger(scheduleVersion) ||
      scheduleVersion! < 1 ||
      (status !== 'PRESENT' && status !== 'ABSENT') ||
      !attendanceCurrent(action, activity, viewer, now)
    )
      throw new AccountApiError({
        code: 'CONFLICT',
        message: '到场记录或可操作时间已变化，请返回活动重新确认。'
      });
    const issue = appeal && attendanceReasonError(reason);
    if (issue) throw new AccountApiError({ code: 'VALIDATION_ERROR', message: issue });
    const { registrationId, version } = action.row.slot;
    const path = appeal ? 'scores/appeal' : 'activities/attendance';
    const body = appeal
      ? {
          kind: 'ATTENDANCE',
          id: registrationId,
          version,
          requested: status,
          reason: reason.trim(),
          expectedViewer: viewer
        }
      : { id, scheduleVersion, registrationId, version, status, expectedViewer: viewer };
    const key = JSON.stringify(body);
    if (pending?.key !== key) pending = { key, requestId: crypto.randomUUID() };
    sending = true;
    try {
      const result = (await send(path, body, pending.requestId)) as {
        id: string;
        version: number;
        registrationId?: string;
        status?: string;
      };
      if (
        !result ||
        typeof result.id !== 'string' ||
        !isMemberId(result.id) ||
        !Number.isSafeInteger(result.version) ||
        result.version < 1 ||
        (!appeal &&
          (result.id !== id ||
            result.registrationId !== registrationId ||
            result.status !== status ||
            result.version <= version))
      )
        throw new AccountApiError({ code: 'SERVICE_UNAVAILABLE', message: '暂时无法确认是否保存，请重试。' });
      pending = undefined;
      return result;
    } finally {
      sending = false;
    }
  };
}
