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
  registrationLeadMinutes?: number;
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
    | 'meeting'
    | 'registrationLeadMinutes'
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
    registrationLeadMinutes: 0,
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
    ({ enabled, name, type, id }) =>
      enabled && type === dutyType && (activity.dutyId ? id === activity.dutyId : name === activity.location)
  );
  return {
    ...createActivityDraft(),
    kind: activity.scene === 'OFFLINE' ? 'offline' : dutyType ? 'duty' : 'social',
    mode: activity.mode,
    title: activity.title,
    dutyType: dutyType ?? 'OTHER',
    dutyId: activity.dutyId ?? duty?.id,
    customDuty: dutyType === 'OTHER' ? activity.location : '',
    composition: activity.composition ?? duty?.partyComposition ?? 'CUSTOM',
    seatRequirements:
      activity.scene === 'GAME' && dutyType
        ? (activity.registrationSeats?.map(({ requirement }) => requirement) ?? [])
        : [],
    capacity: activity.capacity,
    customCapacity: activity.capacity,
    unlimited: activity.capacity === null,
    location: activity.scene === 'OFFLINE' ? activity.location : '',
    registrationLeadMinutes:
      activity.scene === 'OFFLINE'
        ? (activity.registrationLeadMinutes ??
          (Date.parse(activity.startsAt) - Date.parse(activity.registrationClosesAt)) / 60_000)
        : undefined,
    meeting: activity.scene === 'OFFLINE' || dutyType ? (activity.meetingInstructions ?? '') : '',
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
  return draft.kind !== 'offline' && draft.mode === 'SERIES';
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

function seriesWeekdays(manual: number[], first: Date) {
  return repeatedWeekdays(manual, toBeijingParts(first).weekday || 7);
}

function parseStart(value: string) {
  try {
    const start = fromBeijingPicker(value);
    if (!value.startsWith('0000') && toBeijingPicker(start) === value) return start;
  } catch {
    return;
  }
}

type DraftSchedule =
  | { periods: { startsAt: Date; endsAt: Date }[]; weekdays?: number[]; error?: never }
  | {
      periods?: never;
      error: PreviewActivityIssue;
    };

export function draftSchedule(draft: PreviewActivityDraft, day: string): DraftSchedule {
  if (draft.mode === 'SINGLE') return { periods: [] };
  if (!isDraftSeries(draft)) return { error: { field: 'startsAt', message: '线下活动仅支持单次。' } };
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
  const start = parseStart(draft.startsAt ?? day + 'T00:00');
  if (!start) return { error: { field: 'startsAt', message: '请选择有效的北京时间' } };
  try {
    const weekdays = seriesWeekdays(draft.weekdays, start);
    const periods = generateSeriesPeriods(
      start,
      validateSeriesInput({
        weekdays,
        durationMinutes: draft.duration,
        end:
          draft.seriesEnd === 'COUNT'
            ? { kind: 'COUNT', count: draft.periodCount }
            : { kind: 'DATE', date: draft.seriesEndDate }
      })
    );
    if (periods.some(({ startsAt }, index) => index > 0 && startsAt < periods[index - 1]!.endsAt))
      return { error: { field: 'duration', message: '各期时间不能重叠，请缩短每期时长或调整重复日' } };
    return { periods, weekdays };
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

const sizeOf = (text: string) => Array.from(text.trim()).length;

function validateTime(
  draft: PreviewActivityDraft,
  { template, now, editing }: { template?: boolean; now?: number; editing?: PreviewActivity }
): PreviewActivityIssue | undefined {
  if (!draft.startsAt) {
    if (draft.mode === 'SERIES') return { field: 'startsAt', message: '请选择首期日期和时间' };
    return template ? undefined : { field: 'startsAt', message: '请选择开始时间' };
  }
  const start = parseStart(draft.startsAt);
  if (!start) return { field: 'startsAt', message: '请选择有效的北京时间' };
  if (template || now === undefined) return;
  const moved = !editing || draft.startsAt !== toBeijingPicker(editing.startsAt);
  if (start.getTime() <= now) return { field: 'startsAt', message: '开始时间须晚于当前时间' };
  if (editing?.mode === 'SERIES') return;
  const closes = registrationDeadline(draft, start);
  if (draft.kind !== 'offline') {
    if (moved && closes <= now)
      return { field: 'startsAt', message: '游戏活动提前 30 分钟截止报名，请选择更晚的开始时间' };
    return;
  }
  if (editing?.scene === 'OFFLINE' && Date.parse(editing.registrationClosesAt) <= now) {
    if (moved || closes !== Date.parse(editing.registrationClosesAt))
      return { field: 'registrationLeadMinutes', message: '报名已截止，不能再改动开场或截止时间' };
  } else if (closes <= now)
    return { field: 'registrationLeadMinutes', message: '报名截止须晚于当前时间，请调整提前量或开始时间' };
}

export function registrationDeadline(draft: PreviewActivityDraft, start: Date) {
  const lead = draft.kind === 'offline' ? (draft.registrationLeadMinutes ?? 0) : 30;
  return start.getTime() - lead * 60_000;
}

export function validatePreviewDraft(
  draft: PreviewActivityDraft,
  schedule: DraftSchedule,
  options: { template?: boolean; now?: number; editing?: PreviewActivity; rescheduleAgreed?: boolean } = {}
): PreviewActivityIssue | undefined {
  const { editing, now, rescheduleAgreed } = options;
  if (draft.kind !== 'social' && sizeOf(draft.meeting) > 2000)
    return { field: 'meeting', message: '集合说明最多 2000 字' };
  if (editing?.mode === 'SERIES') {
    if (
      !editing.confirmed ||
      editing.seriesCanceled ||
      editing.canceled ||
      !isDraftSeries(draft) ||
      (now !== undefined && Date.parse(editing.startsAt) <= now)
    )
      return { field: 'startsAt', message: '仅可编辑已成团、未开始且未取消的期次。' };
    const timing = validateTime(draft, options);
    if (timing) return timing;
    if (draft.startsAt !== toBeijingPicker(editing.startsAt) && !rescheduleAgreed)
      return { field: 'rescheduleAgreement', message: '改期前请确认已征得全员同意。' };
    return validatePreviewAgenda(draft, editing.durationMinutes);
  }
  if (!draft.title.trim()) return { field: 'title', message: '请填写活动名称' };
  if (sizeOf(draft.title) > ACTIVITY_LIMITS.title) return { field: 'title', message: '活动名称最多 100 字' };
  if (draft.kind === 'duty') {
    if (draft.dutyType === 'OTHER' && !draft.customDuty.trim()) {
      return { field: 'customDuty', message: '请填写副本名称' };
    }
    if (draft.dutyType === 'OTHER' && sizeOf(draft.customDuty) > 100)
      return { field: 'customDuty', message: '副本名称最多 100 字' };
    if (
      draft.dutyType === 'OTHER' &&
      draft.composition === 'CUSTOM' &&
      (!Number.isInteger(draft.customCapacity) ||
        (draft.customCapacity ?? 0) < 1 ||
        (draft.customCapacity ?? 0) > ACTIVITY_LIMITS.seats)
    )
      return { field: 'customCapacity', message: '请输入 1 至 200 人的活动人数' };
    if (draft.dutyType !== 'OTHER' && !catalogDuty(draft)) {
      return { field: 'dutyId', message: '请选择具体副本' };
    }
  }
  if (draft.kind === 'offline' && !draft.location.trim()) {
    return { field: 'location', message: '请填写活动地点' };
  }
  if (draft.kind === 'offline') {
    if (sizeOf(draft.location) > 500) return { field: 'location', message: '活动地点最多 500 字' };
    const lead = draft.registrationLeadMinutes ?? 0;
    if (!Number.isSafeInteger(lead) || lead < 0 || lead > 2147483647)
      return { field: 'registrationLeadMinutes', message: '请填写不小于 0 的整数分钟' };
  }
  const timing = validateTime(draft, options);
  if (timing) return timing;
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
  let total = 0;
  const entries = draftAgendaEntries(draft.agenda);
  if (!entries.length) return { field: 'requirements', message: '请至少添加一项活动安排' };
  for (const { id, minutesAfterStart, description } of entries) {
    if (minutesAfterStart === null) {
      return { field: agendaField('time', id), message: '请选择安排时间' };
    }
    const message = agendaTimeError(minutesAfterStart, previous, duration);
    if (message) return { field: agendaField('time', id), message };
    if (!description.trim()) return { field: agendaField('description', id), message: '请填写活动安排' };
    total += sizeOf(description);
    if (total >= ACTIVITY_LIMITS.description)
      return {
        field: agendaField('description', id),
        message: '活动安排和参与要求合计最多 2000 字，请缩短安排'
      };
    previous = minutesAfterStart;
  }
  if (!draft.requirements.trim()) return { field: 'requirements', message: '请填写参与要求' };
  if (total + sizeOf(draft.requirements) > ACTIVITY_LIMITS.description)
    return { field: 'requirements', message: '活动安排和参与要求合计最多 2000 字' };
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
      registrationClosesAt: new Date(registrationDeadline(draft, start)).toISOString(),
      registrationLeadMinutes: draft.registrationLeadMinutes ?? 0,
      meetingInstructions: draft.meeting.trim()
    };
  }
  const registrationClosesAt = new Date(registrationDeadline(draft, start)).toISOString();
  const game = {
    ...base,
    scene: 'GAME' as const,
    registrationClosesAt,
    dutyType: draft.kind === 'duty' ? draft.dutyType : undefined,
    ...(draft.kind === 'duty' ? { meetingInstructions: draft.meeting.trim() } : {}),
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
  const first = fromBeijingPicker((startsAt?.slice(0, 10) ?? day) + 'T00:00');
  return {
    ...fields,
    weekdays: isDraftSeries(draft) ? seriesWeekdays(draft.weekdays, first) : [],
    time: startsAt?.slice(11),
    seriesEndOffset:
      isDraftSeries(draft) && draft.seriesEnd === 'DATE' && seriesEndDate
        ? (fromBeijingPicker(seriesEndDate + 'T00:00').getTime() - first.getTime()) / dayMilliseconds
        : null
  };
}

export function applyActivityTemplate(template: PreviewActivityTemplate, day: string): PreviewActivityDraft {
  const { time, seriesEndOffset, ...fields } = template;
  const first = fromBeijingPicker(day + 'T00:00');
  return {
    ...fields,
    weekdays: template.mode === 'SERIES' ? seriesWeekdays(template.weekdays, first) : [],
    startsAt: time ? day + 'T' + time : null,
    seriesEndDate:
      seriesEndOffset === null
        ? null
        : toBeijingPicker(first.getTime() + seriesEndOffset * dayMilliseconds).slice(0, 10)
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
    (updated.meetingInstructions ?? '') !== (editing.meetingInstructions ?? '') ||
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
        ? [
            {
              ...activity,
              agenda: updated.agenda,
              requirements: updated.requirements,
              ...(activity.dutyType &&
                updated.meetingInstructions !== undefined && {
                  meetingInstructions: updated.meetingInstructions
                })
            }
          ]
        : []
    )
  ];
}
