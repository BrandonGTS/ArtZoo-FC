import type { Activity } from '@artzoo/db/astra';
import type { Actor } from '../contract';
import { minute } from './draft';
export function describe(row: Activity, actor: Actor | null, registeredCount = 0) {
  const {
    id,
    title,
    kind,
    startsAt,
    endsAt,
    registrationClosesAt,
    scheduleVersion,
    rosterVersion,
    capacity,
    canceledAt,
    continuedAt
  } = row;
  const offline = kind === 'offline';
  const privateDetails = actor
    ? {
        creatorId: row.creatorId,
        owned: actor.membership === 'MEMBER' && actor.id === row.creatorId,
        ...(offline ? { location: row.address, meetingInstructions: row.meeting } : {})
      }
    : {};
  return {
    id,
    title,
    scheduleVersion,
    rosterVersion,
    registeredCount,
    startsAt: startsAt.toISOString(),
    durationMinutes: (endsAt.getTime() - startsAt.getTime()) / minute,
    registrationClosesAt: registrationClosesAt.toISOString(),
    registrationLeadMinutes: (startsAt.getTime() - registrationClosesAt.getTime()) / minute,
    scene: offline ? 'OFFLINE' : 'GAME',
    mode: 'SINGLE',
    capacity,
    canceled: !!canceledAt,
    continued: !!continuedAt,
    agenda: row.agenda,
    requirements: row.requirements,
    ...privateDetails,
    ...(!offline ? { location: row.dutyName ?? '游戏内' } : {}),
    ...(row.dutyType
      ? {
          dutyType: row.dutyType,
          composition: row.composition,
          ...(row.dutyId ? { dutyId: row.dutyId } : {})
        }
      : {}),
    ...(row.coverUrl ? { artwork: row.coverUrl } : {})
  };
}
