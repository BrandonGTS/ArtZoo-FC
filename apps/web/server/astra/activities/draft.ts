import {
  ACTIVITY_JOBS,
  DUTY_CATALOG_DATA,
  DUTY_CATALOG_VERSION,
  DUTY_TYPES,
  fromBeijingPicker,
  toBeijingPicker,
  toBeijingParts,
  type DutyGroupKey,
  type PartyComposition,
  type SeatRequirement
} from '@artzoo/domain';
import { choice, integer, reject, text, type Input } from '../contract';
import { imageId, imageUrl } from '../media/references';

export const minute = 60_000;
const hourDay = 24 * 60 * minute;
const compositions = ['LIGHT', 'FULL', 'ALLIANCE', 'CUSTOM'] as const;
const jobs = ACTIVITY_JOBS.map((job) => job.name);
type Slot = { groupKey: DutyGroupKey | null; requirement: SeatRequirement };
type Kind = 'duty' | 'social' | 'offline';

function invalid(field: string, message: string): never {
  return reject('VALIDATION_ERROR', message, 400, field);
}
export function object(input: unknown, field: string): Input {
  if (!input || typeof input !== 'object' || Array.isArray(input)) invalid(field, '请检查活动信息。');
  return input as Input;
}
function boolean(value: unknown, field: string) {
  if (typeof value !== 'boolean') invalid(field, '请选择有效的选项。');
  return value;
}

export function civil(value: unknown, field = 'startsAt') {
  if (
    typeof value !== 'string' ||
    !/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}$/.test(value) ||
    value.startsWith('0000')
  )
    invalid(field, '请按北京时间选择日期和时间。');
  try {
    return fromBeijingPicker(value);
  } catch {
    invalid(field, '请检查日期和时间。');
  }
}
export function windowFor(query: URLSearchParams) {
  const month = query.get('month');
  if (month !== null) {
    if (query.has('from') || query.has('to')) invalid('month', '请选择月份或起止日期。');
    const start = civil(month + '-01T00:00', 'month');
    const year = Number(month.slice(0, 4)),
      number = Number(month.slice(5));
    const days = new Date(Date.UTC(year + 400, number, 0)).getUTCDate();
    return { start, end: new Date(start.getTime() + days * hourDay) };
  }
  const start = civil(query.get('from') + 'T00:00', 'from');
  const last = civil(query.get('to') + 'T00:00', 'to');
  if (last < start || last.getTime() - start.getTime() >= 62 * hourDay)
    invalid('to', '日期范围须为 1 至 62 天。');
  return { start, end: new Date(last.getTime() + hourDay) };
}
function requirement(value: unknown): SeatRequirement {
  const field = 'seatRequirements';
  const entry = object(value, field);
  const kind = choice(entry.kind, ['JOB', 'ROLE', 'ANY'] as const, field);
  if (kind === 'JOB') return { kind, job: choice(entry.job, jobs, field) };
  if (kind === 'ROLE')
    return { kind, role: choice(entry.role, ['TANK', 'HEALER', 'DAMAGE'] as const, field) };
  return { kind };
}
function defaults(composition: PartyComposition, count: number): Slot[] {
  const size =
    composition === 'CUSTOM' ? count : composition === 'LIGHT' ? 4 : composition === 'FULL' ? 8 : 24;
  return Array.from({ length: size }, (_, i) => {
    const team = composition === 'ALLIANCE';
    const groupKey = team ? (['A', 'B', 'C'] as const)[Math.floor(i / 8)]! : null;
    if (composition === 'CUSTOM') return { groupKey, requirement: { kind: 'ANY' } };
    const slot = i % 8;
    const tanks = composition === 'FULL' ? 2 : 1;
    const healers = composition === 'LIGHT' ? 1 : 2;
    const role = slot < tanks ? 'TANK' : slot < tanks + healers ? 'HEALER' : 'DAMAGE';
    return { groupKey, requirement: { kind: 'ROLE', role } };
  });
}
function arrange(kind: Kind, input: Input) {
  const custom = input.seatRequirements === undefined ? [] : input.seatRequirements;
  if (!Array.isArray(custom) || custom.length > 200) invalid('seatRequirements', '请检查席位要求。');
  const empty = {
    dutyType: null,
    dutyId: null,
    dutyName: null,
    dutyRevision: null,
    catalogVersion: null,
    composition: null
  };
  if (kind !== 'duty') {
    if (custom.length) invalid('seatRequirements', '聚会不设置职业要求。');
    const unlimited = kind === 'offline' && boolean(input.unlimited ?? false, 'unlimited');
    if (kind === 'social' && input.unlimited === true) invalid('capacity', '游戏聚会请选择人数。');
    const capacity = unlimited ? null : integer(input.capacity, 'capacity', 1, 200);
    return { fields: { ...empty, capacity }, seats: kind === 'offline' ? [] : defaults('CUSTOM', capacity!) };
  }
  const dutyType = choice(
    input.dutyType,
    DUTY_TYPES.map((row) => row.value),
    'dutyType'
  );
  const catalog =
    dutyType === 'OTHER'
      ? undefined
      : DUTY_CATALOG_DATA.find((d) => d.enabled && d.type === dutyType && d.id === input.dutyId);
  if (dutyType !== 'OTHER' && !catalog) invalid('dutyId', '所选副本已变更，请重新选择。');
  const dutyName = catalog?.name ?? text(input.customDuty, 'customDuty', 100);
  const composition = catalog?.partyComposition ?? choice(input.composition, compositions, 'composition');
  const seats: Slot[] = catalog
    ? catalog.defaultSeats.map((s) => ({ ...s }))
    : defaults(
        composition,
        composition === 'CUSTOM' ? integer(input.customCapacity, 'customCapacity', 1, 200) : 0
      );
  if (custom.length) {
    if (custom.length !== seats.length) invalid('seatRequirements', '席位数与队伍编制不一致。');
    seats.forEach((slot, index) => {
      slot.requirement = requirement(custom[index]);
    });
  }
  return {
    fields: {
      dutyId: catalog?.id ?? null,
      dutyType,
      dutyName,
      composition,
      dutyRevision: catalog?.entryRevision ?? null,
      catalogVersion: catalog ? DUTY_CATALOG_VERSION : null,
      capacity: seats.length
    },
    seats
  };
}
export function explanation(input: Input, duration: number) {
  const requirements = text(input.requirements, 'requirements', 2000);
  const items = input.agenda;
  if (!Array.isArray(items) || !items.length) invalid('agenda', '请至少填写一项活动安排。');
  let previous = 0,
    size = Array.from(requirements).length;
  const agenda = items.map((item) => {
    const entry = object(item, 'agenda');
    const offset = integer(entry.minutesAfterStart, 'agenda', previous, duration);
    previous = offset;
    const description = text(entry.description, 'agenda', 2000);
    size += Array.from(description).length;
    if (size > 2000) invalid('agenda', '活动安排和参与要求合计不能超过 2000 字。');
    return { minutesAfterStart: offset, description };
  });
  return { requirements, agenda };
}

function repetition(raw: Input, start: Date | null, duration: number) {
  if (!start) invalid('startsAt', '长期活动需要选择首期日期和时间。');
  if (!Array.isArray(raw.weekdays) || raw.weekdays.length < 1 || raw.weekdays.length > 7)
    invalid('weekdays', '请选择每周重复的日期。');
  const weekdays = raw.weekdays.map((n) => integer(n, 'weekdays', 1, 7)).sort((a, b) => a - b);
  if (new Set(weekdays).size !== weekdays.length || !weekdays.includes(toBeijingParts(start).weekday || 7))
    invalid('weekdays', '重复日期必须包含首期当天，同一周几不能重复。');
  const seriesEnd = choice(raw.seriesEnd, ['COUNT', 'DATE'] as const, 'seriesEnd');
  const periodCount = seriesEnd === 'COUNT' ? integer(raw.periodCount, 'periodCount', 2, 10) : null;
  const seriesEndOffset =
    seriesEnd === 'DATE'
      ? (civil(text(raw.seriesEndDate, 'seriesEndDate', 10) + 'T00:00', 'seriesEndDate').getTime() -
          civil(toBeijingPicker(start).slice(0, 10) + 'T00:00').getTime()) /
        hourDay
      : null;
  // Every selected week includes the first weekday. Even one day a week
  // reaches an eleventh period at +70 days, bounding untrusted date ranges.
  if (seriesEndOffset !== null && (seriesEndOffset < 1 || seriesEndOffset >= 70))
    invalid('seriesEndDate', '结束日期必须能排出 2 至 10 期。');
  const starts: Date[] = [];
  for (let day = 0; day <= (seriesEndOffset ?? 69); day++) {
    const date = new Date(start.getTime() + day * hourDay);
    if (!weekdays.includes(toBeijingParts(date).weekday || 7)) continue;
    const prior = starts.at(-1);
    if (prior && prior.getTime() + duration * minute > date.getTime())
      invalid('duration', '两期的时间不能重叠。');
    starts.push(date);
    if (periodCount !== null && starts.length === periodCount) break;
    if (starts.length > 10) invalid('seriesEndDate', '结束日期生成的活动超过 10 期。');
  }
  if (starts.length < 2) invalid('seriesEndDate', '长期活动至少需要两期。');
  return { starts, fields: { weekdays, seriesEnd, periodCount, seriesEndOffset } };
}
// An old open form must not silently turn into an unrelated event.
export function rejectWishFields(raw: Input) {
  if ('wishId' in raw || 'wishVersion' in raw || 'wish' in raw)
    invalid('draft', '心愿不再支持转为活动，请从活动日历重新发起。');
}

export function parseDraft(input: unknown, template = false) {
  const raw = object(input, 'draft');
  rejectWishFields(raw);
  const kind = choice(raw.kind, ['duty', 'social', 'offline'] as const, 'kind');
  const mode = choice(raw.mode, ['SINGLE', 'SERIES'] as const, 'mode');
  const title = text(raw.title, 'title', 100);
  const start = template && raw.startsAt == null ? null : civil(raw.startsAt);
  const duration = integer(raw.duration, 'duration', 1, 2147483647);
  if (mode === 'SERIES' && kind === 'offline') invalid('mode', '线下活动仅支持单次。');
  const repeat = mode === 'SERIES' ? repetition(raw, start, duration) : null;
  const { fields, seats } = arrange(kind, raw);
  const { agenda, requirements } = explanation(raw, duration);
  const address = kind === 'offline' ? text(raw.location, 'location', 500) : null;
  const meeting = kind === 'social' ? null : text(raw.meeting ?? '', 'meeting', 2000, 0);
  const lead =
    kind === 'offline'
      ? integer(raw.registrationLeadMinutes ?? 0, 'registrationLeadMinutes', 0, 2147483647)
      : 30;
  const coverUrl = raw.artwork === undefined || raw.artwork === '' ? null : imageUrl(imageId(raw.artwork));
  const data = { kind, title, ...fields, address, meeting, agenda, requirements, coverUrl };
  const saved = {
    kind,
    mode,
    title,
    dutyType: fields.dutyType ?? 'OTHER',
    ...(fields.dutyId ? { dutyId: fields.dutyId } : {}),
    customDuty: fields.dutyType === 'OTHER' ? fields.dutyName : '',
    composition: fields.composition ?? 'CUSTOM',
    seatRequirements: kind === 'duty' ? seats.map((s) => s.requirement) : [],
    capacity: fields.capacity,
    customCapacity: fields.capacity,
    unlimited: fields.capacity === null,
    location: address ?? '',
    meeting: meeting ?? '',
    registrationLeadMinutes: lead,
    ...(start && { time: toBeijingPicker(start).slice(11) }),
    duration,
    weekdays: [],
    seriesEnd: 'COUNT',
    periodCount: 4,
    seriesEndOffset: null,
    ...repeat?.fields,
    agenda: agenda.map((entry, index) => ({ ...entry, id: 'plan-' + index })),
    requirements,
    ...(coverUrl && { artwork: coverUrl })
  };
  const plan = { data, start, duration, lead, seats, saved, periods: repeat?.starts };
  for (const date of plan.periods ?? []) schedule(plan, date);
  return plan;
}
export type Plan = ReturnType<typeof parseDraft>;
export function schedule(plan: Plan, startsAt = plan.start) {
  if (!startsAt) invalid('startsAt', '请选择开场时间。');
  const endsAt = new Date(startsAt.getTime() + plan.duration * minute);
  const registrationClosesAt = new Date(startsAt.getTime() - plan.lead * minute);
  try {
    if (toBeijingPicker(endsAt).length !== 16 || toBeijingPicker(registrationClosesAt).length !== 16)
      throw new RangeError();
  } catch {
    invalid('duration', '日期超出可选范围。');
  }
  return { startsAt, endsAt, registrationClosesAt };
}
