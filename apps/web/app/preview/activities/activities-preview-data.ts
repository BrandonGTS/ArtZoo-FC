import {
  type PartyComposition,
  type DutyGroupKey,
  type DutyType,
  type SeatRequirement
} from '@artzoo/domain';

type PreviewActivityDetails = {
  id: string;
  title: string;
  location: string;
  artwork?: string;
  wish?: { id: string; title: string };
  album?: { id: string; name: string };
  scheduleVersion?: number;
  rosterVersion?: number;
  registration?: PreviewRegistration & { id: string; version: number };
  wasRegistered?: boolean;
  withdrawn?: boolean;
  freeWithdrawal?: boolean;
  registrationLeadMinutes?: number;
  dutyId?: string;
  composition?: PartyComposition;
  registeredCount: number;
  startsAt: string;
  durationMinutes: number;
  agenda: readonly { minutesAfterStart: number; description: string }[];
  requirements: string;
  owned?: boolean;
  creatorId?: string;
  canceled?: boolean;
};

type PreviewActivityPeriod = { seriesId: string; number: number; total: number };

export type PreviewActivitySeat = {
  id?: string;
  groupKey?: DutyGroupKey | null;
  requirement: SeatRequirement;
  occupied: boolean;
  member?: { name: string; job?: string };
};
type PreviewGameRegistration = { scene: 'GAME'; seatNumber: number; job?: string };
type PreviewOfflineRegistration = { scene: 'OFFLINE' };
export type PreviewRegistration = PreviewGameRegistration | PreviewOfflineRegistration;
export type PreviewAttendanceResult = 'PRESENT' | 'ABSENT';
export type AttendanceSlot = {
  registrationId: string;
  version: number;
  status?: PreviewAttendanceResult;
  source?: 'HOST' | 'AUTO' | 'REVIEW';
  recordedAt?: string;
  settled?: boolean;
  canMark: boolean;
  canAppeal: boolean;
  pending: boolean;
  deadline?: string;
};

export type PreviewAttendanceRecord = {
  status: PreviewAttendanceResult;
};

export type PreviewActivity = PreviewActivityDetails &
  (
    | {
        scene: 'GAME';
        mode: 'SINGLE';
        dutyType?: DutyType;
        capacity: number;
        registrationClosesAt: string;
        initialRegistration?: PreviewGameRegistration;
        initiallyWithdrawn?: true;
        registrationSeats?: readonly PreviewActivitySeat[];
        continued?: boolean;
        attendanceSlots?: Readonly<Partial<Record<number, AttendanceSlot>>>;
        attendance?: Readonly<Partial<Record<number, PreviewAttendanceRecord>>>;
      }
    | {
        scene: 'GAME';
        mode: 'SERIES';
        dutyType?: DutyType;
        capacity: number;
        period: PreviewActivityPeriod;
        confirmed?: boolean;
        seriesCanceled?: boolean;
        registrationClosesAt?: string;
        registrationSeats?: readonly PreviewActivitySeat[];
      }
    | {
        scene: 'OFFLINE';
        mode: 'SINGLE';
        capacity: number | null;
        registrationClosesAt: string;
        initialRegistration?: PreviewOfflineRegistration;
        meetingInstructions?: string;
      }
  );

export type PreviewGameActivity = Extract<PreviewActivity, { scene: 'GAME' }>;
export type PreviewSingleGameActivity = Extract<PreviewGameActivity, { mode: 'SINGLE' }>;

export function previewActivitySeats(activity: PreviewGameActivity): readonly PreviewActivitySeat[] {
  return (
    activity.registrationSeats ??
    Array.from({ length: activity.capacity }, (_, index) => ({
      requirement: { kind: 'ANY' },
      occupied: index < activity.registeredCount
    }))
  );
}

export const previewWeekdays = ['一', '二', '三', '四', '五', '六', '日'];

export const ownsActivity = (item: PreviewActivity, viewer: string | null) =>
  !!viewer && item.creatorId === viewer;

export function activityLocation(activity: PreviewActivity, signed: boolean) {
  return activity.scene === 'OFFLINE' && !signed ? '登录后查看集合地点' : activity.location;
}

export function formatPreviewPeriod({ number, total }: PreviewActivityPeriod) {
  return `第 ${number} / ${total} 期`;
}

export function formatPreviewDuration(totalMinutes: number) {
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return [hours ? `${hours} 小时` : '', minutes ? `${minutes} 分钟` : ''].filter(Boolean).join(' ');
}
