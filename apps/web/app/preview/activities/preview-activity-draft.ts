import {
  ACTIVITY_LIMITS,
  DUTY_CATALOG_DATA,
  SERIES_LIMITS,
  dutyPresetSeats,
  fromBeijingPicker,
  generateSeriesPeriods,
  toBeijingParts,
  toBeijingPicker,
  validateSeriesInput,
  type ActivityMode,
  type DutySeatTemplate,
  type DutyType,
  type PartyComposition,
  type SeatRequirement
} from '@artzoo/domain';
import { repeatedWeekdays } from '../../../components/activities/publisher-rules';
import type { PreviewActivity } from './activities-preview-data';

export type ActivityKind = 'duty' | 'social' | 'offline';
export type PreviewAgendaEntry = { id: string; minutesAfterStart: number | null; description: string };

export type PreviewActivityDraft = {
  kind: ActivityKind;
  mode: ActivityMode;
  title: string;
  dutyType: DutyType;
  dutyId: string | undefined;
  customDuty: string;
  composition: PartyComposition;
  seatRequirements: SeatRequirement[];
  capacity: number | null;
  customCapacity: number | null;
  unlimited: boolean;
  location: string;
  meeting: string;
  startsAt: string | null;
  duration: number | null;
  weekdays: number[];
  seriesEnd: 'COUNT' | 'DATE';
  periodCount: number | null;
  seriesEndDate: string | null;
  agenda: PreviewAgendaEntry[];
  requirements: string;
  artwork: string | undefined;
};
export type PreviewActivityTemplate = Omit<PreviewActivityDraft, 'startsAt' | 'seriesEndDate'> & {
  time: string | undefined;
  seriesEndOffset: number | null;
};

export type PreviewActivityIssue = {
  field:
    | 'title'
    | 'dutyId'
    | 'customDuty'
    | 'composition'
    | 'customCapacity'
    | 'location'
    | 'startsAt'
    | 'rescheduleAgreement'
    | 'duration'
    | 'periodCount'
    | 'seriesEndDate'
    | 'capacity'
    | 'seats'
    | `agenda-${'time' | 'description'}-${string}`
    | 'requirements';
  message: string;
};

export function agendaField(part: 'time' | 'description', id: string): PreviewActivityIssue['field'] {
  return `agenda-${part}-${id}`;
}

export function draftAgendaEntries(agenda: PreviewAgendaEntry[] | string): PreviewAgendaEntry[] {
  return typeof agenda === 'string' ? [{ id: 'opening', minutesAfterStart: 0, description: agenda }] : agenda;
}

export function agendaTimeError(minutes: number, previous: number, duration: number) {
  if (!Number.isSafeInteger(minutes)) return '请选择有效的安排时间';
  if (minutes < 0) return '安排时间不能早于活动开始时间';
  if (minutes < previous) return '安排时间不能早于上一项';
  if (minutes > duration) return '安排时间不能晚于活动结束时间';
}

const dayMilliseconds = 86_400_000;
const defaultDuty =
  DUTY_CATALOG_DATA.find(
    ({ enabled, type, name }) => enabled && type === 'SAVAGE' && name.includes('天狱')
  ) ?? DUTY_CATALOG_DATA.find(({ enabled, type }) => enabled && type === 'SAVAGE');

export function createActivityDraft(): PreviewActivityDraft {
  return {
    kind: 'duty',
    mode: 'SINGLE',
    title: '',
    dutyType: 'SAVAGE',
    dutyId: defaultDuty?.id,
    customDuty: '',
    composition: 'FULL',
    seatRequirements: [],
    capacity: 8,
    customCapacity: 4,
    unlimited: false,
    location: '',
    meeting: '',
    startsAt: null,
    duration: 90,
    weekdays: [],
    seriesEnd: 'COUNT',
    periodCount: 4,
    seriesEndDate: null,
    agenda: draftAgendaEntries(''),
    requirements: '',
    artwork: undefined
  };
}

export function draftFromActivity(activity: PreviewActivity): PreviewActivityDraft {
  const dutyType = activity.scene === 'GAME' ? activity.dutyType : undefined;
  const duty = DUTY_CATALOG_DATA.find(
    ({ enabled, name, type }) => enabled && name === activity.location && type === dutyType
  );
  return {
    ...createActivityDraft(),
    kind: activity.scene === 'OFFLINE' ? 'offline' : dutyType ? 'duty' : 'social',
    mode: activity.mode,
    title: activity.title,
    dutyType: duty?.type ?? 'OTHER',
    dutyId: duty?.id,
    customDuty: activity.location,
    composition: 'CUSTOM',
    seatRequirements:
      activity.scene === 'GAME'
        ? (activity.registrationSeats?.map(({ requirement }) => requirement) ?? [])
        : [],
    capacity: activity.capacity,
    customCapacity: activity.capacity,
    unlimited: activity.capacity === null,
    location: activity.location,
    meeting: activity.scene === 'OFFLINE' ? (activity.meetingInstructions ?? '') : '',
    startsAt: toBeijingPicker(activity.startsAt),
    duration: activity.durationMinutes,
    agenda: activity.agenda.map((entry, index) => ({ ...entry, id: 'existing-' + index })),
    requirements: activity.requirements,
    artwork: activity.artwork
  };
}

export function catalogDuty(draft: PreviewActivityDraft) {
  return DUTY_CATALOG_DATA.find(
    ({ enabled, id, type }) => enabled && id === draft.dutyId && type === draft.dutyType
  );
}

export function isDraftSeries(draft: PreviewActivityDraft) {
  return draft.kind === 'duty' && draft.mode === 'SERIES';
}

export function draftSeatTemplate(draft: PreviewActivityDraft): readonly DutySeatTemplate[] {
  if (draft.kind !== 'duty') return [];
  if (draft.dutyType !== 'OTHER') return catalogDuty(draft)?.defaultSeats ?? [];
  if (draft.composition !== 'CUSTOM') return dutyPresetSeats(draft.composition);
  return Array.from(
    { length: Math.min(ACTIVITY_LIMITS.seats, Math.max(0, draft.customCapacity ?? 0)) },
    () => ({ groupKey: null, requirement: { kind: 'ANY' } })
  );
}

type DraftSchedule =
  | { periods: { startsAt: Date; endsAt: Date }[]; error?: never }
  | {
      periods?: never;
      error: PreviewActivityIssue;
    };

export function draftSchedule(draft: PreviewActivityDraft, day: string): DraftSchedule {
  if (!isDraftSeries(draft)) return { periods: [] };
  if (!validDuration(draft.duration)) {
    return { error: { field: 'duration', message: '请输入有效的每期时长' } };
  }
  const count = draft.periodCount;
  if (
    draft.seriesEnd === 'COUNT' &&
    (!Number.isInteger(count) ||
      (count ?? 0) < SERIES_LIMITS.minPeriods ||
      (count ?? 0) > SERIES_LIMITS.maxPeriods)
  ) {
    return { error: { field: 'periodCount', message: '请输入 2 至 10 的整数' } };
  }
  if (draft.seriesEnd === 'DATE' && !draft.seriesEndDate) {
    return { error: { field: 'seriesEndDate', message: '请选择结束日期' } };
  }
  const start = fromBeijingPicker(draft.startsAt ?? day + 'T00:00');
  const weekdays = repeatedWeekdays(draft.weekdays, toBeijingParts(start).weekday || 7);
  try {
    return {
      periods: generateSeriesPeriods(
        start,
        validateSeriesInput({
          weekdays,
          durationMinutes: draft.duration,
          end:
            draft.seriesEnd === 'COUNT'
              ? { kind: 'COUNT', count: draft.periodCount }
              : { kind: 'DATE', date: draft.seriesEndDate }
        })
      )
    };
  } catch {
    return {
      error: {
        field: draft.seriesEnd === 'DATE' ? 'seriesEndDate' : 'periodCount',
        message: '结束条件须生成 2 至 10 期活动'
      }
    };
  }
}

export function validDuration(value: number | null): value is number {
  return value !== null && Number.isSafeInteger(value) && value >= 1 && value <= 2147483647;
}

export function validatePreviewDraft(
  draft: PreviewActivityDraft,
  schedule: DraftSchedule
): PreviewActivityIssue | undefined {
  if (!draft.title.trim()) return { field: 'title', message: '请填写活动名称' };
  if (draft.kind === 'duty') {
    if (draft.dutyType === 'OTHER' && !draft.customDuty.trim()) {
      return { field: 'customDuty', message: '请填写副本名称' };
    }
    if (draft.dutyType !== 'OTHER' && !catalogDuty(draft)) {
      return { field: 'dutyId', message: '请选择具体副本' };
    }
  }
  if (draft.kind === 'offline' && !draft.location.trim()) {
    return { field: 'location', message: '请填写活动地点' };
  }
  if (!draft.startsAt) return { field: 'startsAt', message: '请选择开始时间' };
  if (!validDuration(draft.duration)) {
    return schedule.error?.field === 'duration'
      ? schedule.error
      : { field: 'duration', message: '请输入有效的活动时长' };
  }
  if (schedule.error) return schedule.error;
  if (draft.kind === 'duty' && draftSeatTemplate(draft).length === 0) {
    if (draft.dutyType !== 'OTHER') return { field: 'dutyId', message: '请选择有队伍席位的副本' };
    if (draft.composition === 'CUSTOM') {
      return { field: 'customCapacity', message: '请输入 1 至 200 人的活动人数' };
    }
    return { field: 'composition', message: '请选择队伍构成' };
  }
  if (
    draft.kind !== 'duty' &&
    !(draft.kind === 'offline' && draft.unlimited) &&
    (!Number.isInteger(draft.capacity) ||
      (draft.capacity ?? 0) < 1 ||
      (draft.capacity ?? 0) > ACTIVITY_LIMITS.seats)
  )
    return { field: 'capacity', message: '请输入 1 至 200 人的活动人数' };
  return validatePreviewAgenda(draft, draft.duration);
}

export function validatePreviewAgenda(
  draft: PreviewActivityDraft,
  duration: number
): PreviewActivityIssue | undefined {
  let previous = 0;
  for (const { id, minutesAfterStart, description } of draftAgendaEntries(draft.agenda)) {
    if (minutesAfterStart === null) {
      return { field: agendaField('time', id), message: '请选择安排时间' };
    }
    const message = agendaTimeError(minutesAfterStart, previous, duration);
    if (message) return { field: agendaField('time', id), message };
    if (!description.trim()) return { field: agendaField('description', id), message: '请填写活动安排' };
    previous = minutesAfterStart;
  }
  if (!draft.requirements.trim()) return { field: 'requirements', message: '请填写参与要求' };
}

export function activityFromDraft(
  draft: PreviewActivityDraft,
  id: string,
  start: Date,
  period?: { seriesId: string; number: number; total: number }
): PreviewActivity {
  const seats = draftSeatTemplate(draft);
  const startIso = start.toISOString();
  const base = {
    id,
    title: draft.title.trim() || '活动名称',
    registeredCount: 0,
    artwork: draft.artwork,
    startsAt: startIso,
    durationMinutes: draft.duration ?? 0,
    agenda: draftAgendaEntries(draft.agenda).flatMap(({ minutesAfterStart, description }) =>
      minutesAfterStart !== null && description.trim()
        ? [{ minutesAfterStart, description: description.trim() }]
        : []
    ),
    requirements: draft.requirements.trim()
  };
  if (draft.kind === 'offline') {
    return {
      ...base,
      scene: 'OFFLINE',
      mode: 'SINGLE',
      location: draft.location.trim() || '待填地点',
      capacity: draft.unlimited ? null : (draft.capacity ?? 0),
      registrationClosesAt: startIso,
      meetingInstructions: draft.meeting.trim()
    };
  }
  const registrationClosesAt = new Date(start.getTime() - 30 * 60_000).toISOString();
  const game = {
    ...base,
    scene: 'GAME' as const,
    registrationClosesAt,
    dutyType: draft.kind === 'duty' ? draft.dutyType : undefined,
    location:
      draft.kind === 'social'
        ? '游戏内'
        : (draft.dutyType === 'OTHER' ? draft.customDuty.trim() : catalogDuty(draft)?.name) || '待选副本',
    capacity: draft.kind === 'duty' ? seats.length : (draft.capacity ?? 0),
    registrationSeats:
      draft.kind === 'duty'
        ? seats.map(({ groupKey, requirement }, index) => ({
            groupKey,
            requirement: draft.seatRequirements[index] ?? requirement,
            occupied: false
          }))
        : undefined
  };
  if (period) {
    return {
      ...game,
      mode: 'SERIES',
      period,
      registrationClosesAt: period.number === 1 ? registrationClosesAt : undefined
    };
  }
  return { ...game, mode: 'SINGLE' };
}

export function saveActivityTemplate(draft: PreviewActivityDraft, day: string): PreviewActivityTemplate {
  const { startsAt, seriesEndDate, ...fields } = draft;
  const firstDay = startsAt?.slice(0, 10) ?? day;
  return {
    ...fields,
    time: startsAt?.slice(11),
    seriesEndOffset: seriesEndDate
      ? (Date.parse(seriesEndDate + 'T00:00Z') - Date.parse(firstDay + 'T00:00Z')) / dayMilliseconds
      : null
  };
}

export function applyActivityTemplate(template: PreviewActivityTemplate, day: string): PreviewActivityDraft {
  const { time, seriesEndOffset, ...fields } = template;
  return {
    ...fields,
    startsAt: time ? day + 'T' + time : null,
    seriesEndDate:
      seriesEndOffset === null
        ? null
        : new Date(Date.parse(day + 'T00:00Z') + seriesEndOffset * dayMilliseconds).toISOString().slice(0, 10)
  };
}

// A new time belongs to one period. Description edits also apply to future, uncancelled periods.
export function editedActivities(
  activities: readonly PreviewActivity[],
  editing: PreviewActivity,
  updated: PreviewActivity,
  now: number
): PreviewActivity[] {
  if (editing.mode !== 'SERIES') return [updated];
  const changed =
    updated.requirements !== editing.requirements ||
    updated.agenda.length !== editing.agenda.length ||
    updated.agenda.some(
      (entry, index) =>
        entry.minutesAfterStart !== editing.agenda[index]?.minutesAfterStart ||
        entry.description !== editing.agenda[index]?.description
    );
  if (!changed) return [updated];
  return [
    updated,
    ...activities.flatMap((activity) =>
      activity.id !== updated.id &&
      activity.mode === 'SERIES' &&
      activity.period.seriesId === editing.period.seriesId &&
      !activity.canceled &&
      Date.parse(activity.startsAt) > now
        ? [{ ...activity, agenda: updated.agenda, requirements: updated.requirements }]
        : []
    )
  ];
}
