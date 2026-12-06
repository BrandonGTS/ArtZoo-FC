'use client';

import {
  ACTIVITY_LIMITS,
  DUTY_CATALOG_DATA,
  DUTY_TYPES,
  PARTY_COMPOSITION_LABELS,
  SERIES_LIMITS,
  fromBeijingPicker,
  jobMeetsSeat,
  toBeijingParts,
  toBeijingPicker,
  type ActivityMode,
  type DutyType,
  type PartyComposition,
  type SeatRequirement
} from '@artzoo/domain';
import { ConfigProvider, DatePicker, Input, InputNumber, Select, TimePicker } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import dayjs, { type Dayjs } from 'dayjs';
import utc from 'dayjs/plugin/utc';
import {
  type ChangeEvent,
  type CSSProperties,
  type FormEvent,
  type ReactNode,
  useCallback,
  useId,
  useLayoutEffect,
  useRef,
  useState
} from 'react';
import SeatPicker from '../../../components/activities/seat-picker';
import OperationMenu from '../../../components/operation-menu';
import { artzooTheme } from '../../../components/providers';
import PaperModal from '../../../components/ui/paper-modal';
import homeStyles from '../home/home-preview.module.css';
import controlStyles from '../preview-icon-controls.module.css';
import PreviewOperationIcon from '../preview-operation-icon';
import { previewWeekdays, type PreviewActivity } from './activities-preview-data';
import cardStyles from './activities-preview.module.css';
import ActivityCardInfo from './activity-card-info';
import detailStyles from './activity-detail-dialog.module.css';
import styles from './create-activity-dialog.module.css';
import {
  activityFromDraft,
  agendaField,
  agendaTimeError,
  applyActivityTemplate,
  catalogDuty,
  createActivityDraft,
  draftAgendaEntries,
  draftFromActivity,
  draftSchedule,
  draftSeatTemplate,
  isDraftSeries,
  validDuration,
  validatePreviewAgenda,
  saveActivityTemplate,
  validatePreviewDraft,
  type ActivityKind,
  type PreviewAgendaEntry,
  type PreviewActivityDraft,
  type PreviewActivityIssue
} from './preview-activity-draft';
import { previewManagementAvailability } from './preview-activity-management';
import { usePreviewActivityPlanning } from './preview-activity-planning';
import {
  previewActivitySeats,
  previewRegistrationTime,
  previewSeatMember,
  usePreviewActivityRegistration
} from './preview-activity-registrations';
import '../../../components/activities/activity-publisher.css';

dayjs.extend(utc);

const kinds: { value: ActivityKind; label: string; icon: string }[] = [
  {
    value: 'duty',
    label: '副本活动',
    icon: 'M4 3l4 1 8 8-4 4-8-8zm0 13 4 4m-2-2-3 3M20 3l-4 1-3 3m-6 6-3 3m12 0 4 4m-2-2 3 3'
  },
  {
    value: 'social',
    label: '游戏聚会',
    icon: 'M6 7h12l3 7a2 2 0 0 1-3 2l-2-2H8l-2 2a2 2 0 0 1-3-2zm2 3v3m-1.5-1.5h3m6.5 0h.01m3 0h.01'
  },
  {
    value: 'offline',
    label: '线下聚会',
    icon: 'M19 10c0 5-7 10-7 10S5 15 5 10a7 7 0 1 1 14 0zm-5 0a2 2 0 1 1-4 0 2 2 0 0 1 4 0z'
  }
];
const frequencies = [
  { value: 'SINGLE', label: '单次' },
  { value: 'SERIES', label: '长期' }
] as const;
const menuItems = [
  { key: 'save', label: '保存活动模板' },
  { key: 'use', label: '使用模板' }
];
const compositionOptions = (Object.keys(PARTY_COMPOSITION_LABELS) as PartyComposition[]).map((value) => ({
  value,
  label: PARTY_COMPOSITION_LABELS[value]
}));
const selectClasses = { suffix: styles.selectSuffix };
const controlTheme = {
  ...artzooTheme,
  token: { ...artzooTheme.token, fontFamily: 'var(--artzoo-body-font, system-ui, sans-serif)' }
};
const formTokens = {
  '--activity-form-error': controlTheme.token.colorError,
  '--activity-form-control-height': controlTheme.token.controlHeight
    ? controlTheme.token.controlHeight + 'px'
    : undefined
} as CSSProperties;

type FieldFeedback = { field?: PreviewActivityIssue['field']; message?: string };

type FieldControl = {
  id: string;
  status?: 'error';
  'aria-invalid'?: true;
  'aria-describedby'?: string;
};

function Field({
  label,
  compact,
  field,
  message,
  children
}: FieldFeedback & { label: string; compact?: boolean; children(control: FieldControl): ReactNode }) {
  const id = useId();
  const messageId = message ? id + '-message' : undefined;
  return (
    <div className={styles.field} data-activity-field={field}>
      <label className={compact ? homeStyles.cardAssistiveText : undefined} htmlFor={id}>
        {label}
      </label>
      {children({
        id,
        status: message ? 'error' : undefined,
        'aria-invalid': message ? true : undefined,
        'aria-describedby': messageId
      })}
      {message && (
        <p id={messageId} className={styles.error} role="alert">
          {message}
        </p>
      )}
    </div>
  );
}

function Choices<T extends string>({
  label,
  value,
  options,
  onChange,
  wide = false
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string; icon?: string }[];
  onChange(value: T): void;
  wide?: boolean;
}) {
  const name = useId();
  return (
    <fieldset className={styles.choices}>
      <legend>{label}</legend>
      <div className={wide ? styles.kindOptions : styles.options}>
        {options.map((option) => (
          <label key={option.value}>
            <input
              type="radio"
              name={name}
              checked={value === option.value}
              onChange={() => onChange(option.value)}
            />
            <span>
              {option.icon && (
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d={option.icon} />
                </svg>
              )}
              {option.label}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function NumberField({
  label,
  value,
  onChange,
  suffix,
  min = 1,
  max,
  field,
  message
}: FieldFeedback & {
  label: string;
  value: number | null;
  onChange(value: number | null): void;
  suffix: string;
  min?: number;
  max?: number;
}) {
  return (
    <Field label={label} field={field} message={message}>
      {(control) => (
        <InputNumber<number>
          {...control}
          value={value}
          onChange={onChange}
          min={min}
          max={max}
          precision={0}
          suffix={suffix}
          controls={false}
          changeOnWheel
        />
      )}
    </Field>
  );
}

const agendaHours = Array.from({ length: 24 }, (_, hour) => hour);
const agendaMinutes = Array.from({ length: 60 }, (_, minute) => minute);

function AgendaTimeInput({
  control,
  start,
  spansDays,
  lower,
  upper,
  minutesAfterStart,
  onChange
}: {
  control: FieldControl;
  start: Dayjs | null;
  spansDays: boolean;
  lower: number;
  upper: number;
  minutesAfterStart: number | null;
  onChange(minutes: number | null): void;
}) {
  const earliest = start?.add(lower, 'minute');
  const latest = start?.add(upper, 'minute');
  const value = start && minutesAfterStart !== null ? start.add(minutesAfterStart, 'minute') : null;

  function disabledTime(date: Dayjs | null) {
    if (!earliest || !latest) return {};
    const midnight = date ? dayjs.utc(date.format('YYYY-MM-DD')) : earliest.startOf('day');
    const first = earliest.diff(midnight, 'minute');
    const last = latest.diff(midnight, 'minute');

    return {
      disabledHours: () => agendaHours.filter((hour) => hour * 60 + 59 < first || hour * 60 > last),
      disabledMinutes: (hour: number) =>
        agendaMinutes.filter((minute) => hour * 60 + minute < first || hour * 60 + minute > last)
    };
  }

  const pickerProps = {
    ...control,
    value,
    placeholder: '选择时间',
    disabled: !start || lower > upper,
    inputReadOnly: true,
    needConfirm: true,
    showNow: false,
    onChange(next: Dayjs | null) {
      if (!next) {
        onChange(null);
        return;
      }
      if (!start) return;
      const wallTime = spansDays
        ? dayjs.utc(next.format('YYYY-MM-DDTHH:mm'))
        : start.hour(next.hour()).minute(next.minute());
      const minutes = wallTime.diff(start, 'minute');
      if (minutes >= lower && minutes <= upper) onChange(minutes);
    }
  };
  return spansDays ? (
    <DatePicker
      {...pickerProps}
      showTime={{ format: 'HH:mm', defaultOpenValue: earliest }}
      format="YYYY-MM-DD HH:mm"
      defaultPickerValue={earliest}
      minDate={earliest?.startOf('day')}
      maxDate={latest?.startOf('day')}
      disabledTime={disabledTime}
      classNames={{ popup: { root: 'activity-publisher-date-popup' } }}
    />
  ) : (
    <TimePicker
      {...pickerProps}
      format="HH:mm"
      defaultOpenValue={earliest}
      disabledTime={() => disabledTime(null)}
    />
  );
}

function AgendaFields({
  entries,
  startsAt,
  duration,
  fieldFeedback,
  onChange
}: {
  entries: PreviewAgendaEntry[];
  startsAt: string | null;
  duration: number | null;
  fieldFeedback(field: PreviewActivityIssue['field']): FieldFeedback;
  onChange(entries: PreviewAgendaEntry[]): void;
}) {
  const limit = validDuration(duration) ? duration : null;
  const start = startsAt && limit !== null ? dayjs.utc(startsAt) : null;
  const spansDays = start !== null && !start.isSame(start.add(limit ?? 0, 'minute'), 'day');

  function updateEntry(
    id: string,
    changes: Partial<Pick<PreviewAgendaEntry, 'minutesAfterStart' | 'description'>>
  ) {
    onChange(entries.map((entry) => (entry.id === id ? { ...entry, ...changes } : entry)));
  }

  return (
    <fieldset className={spansDays ? styles.agenda + ' ' + styles.agendaSpansDays : styles.agenda}>
      <legend>活动安排</legend>
      <div className={styles.agendaColumns} aria-hidden="true">
        <span>时间</span>
        <span>安排内容</span>
      </div>
      {entries.map(({ id, minutesAfterStart, description }, index) => {
        const previous = entries
          .slice(0, index)
          .reverse()
          .find((entry) => entry.minutesAfterStart !== null);
        const next = entries.slice(index + 1).find((entry) => entry.minutesAfterStart !== null);
        const lower = previous?.minutesAfterStart ?? 0;
        const upper = Math.min(limit ?? 0, next?.minutesAfterStart ?? Infinity);
        const feedback = fieldFeedback(agendaField('time', id));
        const timeError =
          start && limit !== null && minutesAfterStart !== null
            ? agendaTimeError(minutesAfterStart, lower, limit)
            : undefined;

        return (
          <div className={styles.agendaRow} key={id}>
            <Field
              label={`第 ${index + 1} 项时间`}
              compact
              {...feedback}
              message={feedback.message ?? timeError}
            >
              {(control) => (
                <AgendaTimeInput
                  control={control}
                  start={start}
                  spansDays={spansDays}
                  lower={lower}
                  upper={upper}
                  minutesAfterStart={minutesAfterStart}
                  onChange={(minutes) => updateEntry(id, { minutesAfterStart: minutes })}
                />
              )}
            </Field>
            <Field
              label={index === 0 ? '活动安排' : `第 ${index + 1} 项安排内容`}
              compact
              {...fieldFeedback(agendaField('description', id))}
            >
              {(control) => (
                <Input.TextArea
                  {...control}
                  autoSize={{ minRows: 1, maxRows: 5 }}
                  value={description}
                  maxLength={ACTIVITY_LIMITS.description}
                  placeholder="例如集合或热身"
                  onChange={(event) => updateEntry(id, { description: event.target.value })}
                />
              )}
            </Field>
            {entries.length > 1 && (
              <button
                type="button"
                className={styles.removeAgenda}
                aria-label={`删除第 ${index + 1} 项安排`}
                onClick={() => onChange(entries.filter((entry) => entry.id !== id))}
              >
                <svg
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  aria-hidden="true"
                >
                  <path d="m4 4 8 8m0-8-8 8" />
                </svg>
              </button>
            )}
          </div>
        );
      })}
      <button
        type="button"
        className={styles.addAgenda}
        onClick={() =>
          onChange([...entries, { id: crypto.randomUUID(), minutesAfterStart: null, description: '' }])
        }
      >
        <span aria-hidden="true">+</span> 添加安排
      </button>
    </fieldset>
  );
}

export default function CreateActivityDialog({
  day,
  open,
  calendarCard,
  referenceHasActivities,
  editing,
  onClose,
  onPublish
}: {
  day: string;
  open: boolean;
  calendarCard: HTMLDivElement | null;
  referenceHasActivities: boolean;
  editing?: PreviewActivity;
  onClose(): void;
  onPublish(activities: PreviewActivity[]): void;
}) {
  const [draft, setDraft] = useState(() => (editing ? draftFromActivity(editing) : createActivityDraft()));
  const [feedback, setFeedback] = useState('');
  const [issue, setIssue] = useState<PreviewActivityIssue>();
  const [rescheduleAgreed, setRescheduleAgreed] = useState(false);
  const [readingCover, setReadingCover] = useState(false);
  const [coverError, setCoverError] = useState('');
  const coverRevision = useRef(0);
  const published = useRef(false);
  const templateSection = useRef<HTMLElement>(null);
  const { template, saveTemplate } = usePreviewActivityPlanning();
  const formId = useId();
  const coverErrorId = formId + '-cover-error';
  useLayoutEffect(() => {
    if (!open || !issue) return;
    const field = document.getElementById(formId)?.querySelector(`[data-activity-field="${issue.field}"]`);
    field?.scrollIntoView({ block: 'nearest' });
    field
      ?.querySelector<HTMLElement>(
        'input:not([type="hidden"]):not(:disabled), textarea:not(:disabled), button:not(:disabled)'
      )
      ?.focus({ preventScroll: true });
  }, [formId, issue, open]);
  const measureCard = useCallback(
    (form: HTMLFormElement | null) => {
      if (!open || !form || !calendarCard) return;
      const updateSize = () => {
        const { width, height } = calendarCard.getBoundingClientRect();
        if (!width || !height) return;
        const aspect = `${width} / ${height}`;
        form.style.setProperty('--calendar-card-width', width + 'px');
        form.style.setProperty('--calendar-card-aspect', aspect);
        // On narrow screens an empty date card is a shorter prompt, rather than an activity.
        form.style.setProperty('--calendar-mobile-card-aspect', referenceHasActivities ? aspect : 'auto');
      };
      updateSize();
      const observer = new ResizeObserver(updateSize);
      observer.observe(calendarCard);
      return () => observer.disconnect();
    },
    [calendarCard, open, referenceHasActivities]
  );
  const offline = draft.kind === 'offline';
  const duty = draft.kind === 'duty';
  const series = isDraftSeries(draft);
  const editingSeries = editing?.mode === 'SERIES';
  const custom = duty && draft.dutyType === 'OTHER';
  const selectedDuty = catalogDuty(draft);
  const seats = draftSeatTemplate(draft);
  const start = fromBeijingPicker(draft.startsAt ?? day + 'T00:00');
  const startDay = draft.startsAt?.slice(0, 10) ?? day;
  const weekday = toBeijingParts(start).weekday || 7;
  const schedule = draftSchedule(draft, day);
  const periodTotal = schedule.periods?.length || 0;
  const lastPeriod = schedule.periods?.at(-1);
  const freshPreview = activityFromDraft(
    draft,
    formId,
    start,
    series ? { seriesId: formId, number: 1, total: periodTotal } : undefined
  );
  const preview = editing
    ? {
        ...editing,
        title: draft.title,
        artwork: draft.artwork,
        startsAt: start.toISOString(),
        durationMinutes: draft.duration ?? 0
      }
    : freshPreview;
  const { registration, registeredCount, allowFreeWithdrawal } = usePreviewActivityRegistration(
    editing ?? freshPreview
  );
  const changesStart = editing && draft.startsAt !== toBeijingPicker(editing.startsAt);
  const canChangeStart = !editing || previewManagementAvailability(editing, registeredCount).reschedule;
  const agreementErrorId = formId + '-reschedule-agreement-error';
  const dutyOptions = DUTY_CATALOG_DATA.filter(({ enabled, type }) => enabled && type === draft.dutyType).map(
    ({ id, name }) => ({ value: id, label: name })
  );

  function fieldFeedback(field: PreviewActivityIssue['field']): FieldFeedback {
    const message =
      issue?.field === field
        ? issue.message
        : schedule.error?.field === field
          ? schedule.error.message
          : undefined;
    return { field, message };
  }

  function update<K extends keyof PreviewActivityDraft>(key: K, value: PreviewActivityDraft[K]) {
    setDraft((current) => ({ ...current, [key]: value }));
    setIssue(undefined);
    setFeedback('');
  }

  function changeDuty(type: DutyType) {
    const entry = DUTY_CATALOG_DATA.find((item) => item.enabled && item.type === type);
    setDraft((current) => ({ ...current, dutyType: type, dutyId: entry?.id, seatRequirements: [] }));
    setIssue(undefined);
  }

  function setSeat(index: number, requirement: SeatRequirement) {
    update(
      'seatRequirements',
      seats.map((seat, position) =>
        position === index ? requirement : (draft.seatRequirements[position] ?? seat.requirement)
      )
    );
  }

  async function selectCover(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;
    const revision = ++coverRevision.current;
    setReadingCover(true);
    setCoverError('');
    try {
      if (!file.type.startsWith('image/')) throw new Error('invalid image');
      const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
      });
      const image = new window.Image();
      image.src = data;
      await image.decode();
      if (coverRevision.current === revision) setDraft((current) => ({ ...current, artwork: data }));
    } catch {
      if (coverRevision.current === revision) setCoverError('无法读取封面，请重新选择图片');
    } finally {
      if (coverRevision.current === revision) setReadingCover(false);
    }
  }

  function templateAction(key: string) {
    if (key === 'save') {
      saveTemplate(saveActivityTemplate(draft, day));
      setFeedback('已保存活动模板');
    } else if (template) {
      coverRevision.current++;
      setReadingCover(false);
      setDraft(applyActivityTemplate(template, startDay));
      setIssue(undefined);
      setCoverError('');
      setFeedback('已使用活动模板');
    } else {
      setFeedback('请先保存活动模板');
    }
    templateSection.current?.scrollIntoView({ block: 'nearest' });
  }

  function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (readingCover || published.current) return;
    const invalid = editingSeries
      ? validatePreviewAgenda(draft, editing.durationMinutes)
      : validatePreviewDraft(draft, schedule);
    if (invalid) {
      setIssue(invalid);
      return;
    }
    if (editing) {
      const now = previewRegistrationTime(editing);
      if (changesStart) {
        if (!canChangeStart) {
          setIssue({ field: 'startsAt', message: '已有成员报名，距开场不足 4 小时，开始时间不可修改。' });
          return;
        }
        if (start.getTime() <= now) {
          setIssue({ field: 'startsAt', message: '新的开始时间须晚于当前时间' });
          return;
        }
        if (editingSeries && !rescheduleAgreed) {
          setIssue({ field: 'rescheduleAgreement', message: '请确认已征得全员同意' });
          return;
        }
      }
      const next = activityFromDraft(draft, editing.id, start);
      const timing = changesStart
        ? { startsAt: next.startsAt, registrationPreviewTime: new Date(now).toISOString() }
        : { startsAt: editing.startsAt };
      let updated: PreviewActivity;
      if (editing.mode === 'SERIES') {
        updated = { ...editing, ...timing, agenda: next.agenda, requirements: next.requirements };
      } else if (editing.scene === 'OFFLINE' && next.mode === 'SINGLE' && next.scene === 'OFFLINE') {
        if (next.capacity !== null && next.capacity < registeredCount) {
          setIssue({ field: 'capacity', message: '人数上限不能低于当前已报名人数' });
          return;
        }
        updated = {
          ...editing,
          ...next,
          ...timing,
          registeredCount: editing.registeredCount,
          registrationClosesAt:
            changesStart && start.getTime() < Date.parse(editing.registrationClosesAt)
              ? next.startsAt
              : editing.registrationClosesAt
        };
      } else if (editing.scene === 'GAME' && next.mode === 'SINGLE' && next.scene === 'GAME') {
        const originalSeats = previewActivitySeats(editing);
        const newSeats = previewActivitySeats(next);
        const invalidSeat = originalSeats.some((seat, index) => {
          const mine = registration?.scene === 'GAME' && registration.seatNumber === index + 1;
          if (!mine && !seat.occupied) return false;
          const requirement = newSeats[index]?.requirement;
          const job = mine ? registration.job : previewSeatMember(editing, index).job;
          return !requirement || (next.dutyType && (!job || !jobMeetsSeat(requirement, job)));
        });
        if (invalidSeat) {
          setIssue({ field: duty ? 'seats' : 'capacity', message: '请保留已报名席位，并确保原职业符合要求' });
          return;
        }
        updated = {
          ...editing,
          ...next,
          ...timing,
          location: duty ? next.location : editing.location,
          registeredCount: editing.registeredCount,
          registrationClosesAt: changesStart ? next.registrationClosesAt : editing.registrationClosesAt,
          continued: changesStart ? undefined : editing.continued,
          registrationSeats: newSeats.map((seat, index) =>
            originalSeats[index]?.occupied
              ? { ...seat, occupied: true, member: previewSeatMember(editing, index) }
              : seat
          )
        };
      } else return;
      if (changesStart) allowFreeWithdrawal(editing);
      published.current = true;
      onPublish([updated]);
      return;
    }
    const id = crypto.randomUUID();
    const items = series
      ? (schedule.periods ?? []).map(({ startsAt }, index) =>
          activityFromDraft(draft, id + '-' + (index + 1), startsAt, {
            seriesId: id,
            number: index + 1,
            total: periodTotal
          })
        )
      : [activityFromDraft(draft, id, start)];
    if (!items.length) return;
    published.current = true;
    const previewTime = new Date(start.getTime() - 6 * 60 * 60_000).toISOString();
    onPublish(items.map((activity) => ({ ...activity, owned: true, registrationPreviewTime: previewTime })));
  }

  const startField = (
    <Field
      label={editingSeries ? '本期开始时间' : series ? '首期开始时间' : '开始时间'}
      {...fieldFeedback('startsAt')}
    >
      {(control) => (
        <>
          <DatePicker
            {...control}
            value={dayjs(draft.startsAt ?? day + 'T00:00')}
            showTime={{ format: 'HH:mm' }}
            needConfirm
            allowClear={false}
            disabled={!canChangeStart}
            inputReadOnly
            format={(value) => (draft.startsAt ? value.format('YYYY-MM-DD HH:mm') : day + ' · 选择时间')}
            classNames={{
              popup: {
                root: editing
                  ? 'activity-publisher-date-popup ' + styles.editDatePopup
                  : 'activity-publisher-date-popup'
              }
            }}
            popupAlign={{
              offset: [0, 4],
              overflow: { adjustX: true, adjustY: true, shiftX: true, shiftY: true }
            }}
            getPopupContainer={
              editing
                ? (trigger) => trigger.closest<HTMLElement>('.ant-modal-wrap') ?? document.body
                : undefined
            }
            onOk={(value) => {
              const next = value.format('YYYY-MM-DDTHH:mm');
              if (next !== draft.startsAt) setRescheduleAgreed(false);
              update('startsAt', next);
            }}
          />
          {!canChangeStart && (
            <p className={styles.caption}>已有成员报名，距开场不足 4 小时，开始时间不可修改。</p>
          )}
        </>
      )}
    </Field>
  );

  return (
    <PaperModal
      open={open}
      width={1200}
      title={editing ? '编辑活动' : '创建活动'}
      footer={null}
      closable={false}
      onCancel={onClose}
      afterClose={() => {
        if (!published.current) return;
        published.current = false;
        setDraft(createActivityDraft());
        setFeedback('');
        setIssue(undefined);
        setRescheduleAgreed(false);
        setCoverError('');
      }}
      className={homeStyles.previewDialog + ' ' + styles.modal}
      classNames={{
        container: styles.frame + ' ' + homeStyles.previewScrollbar,
        header: homeStyles.cardAssistiveText,
        mask: styles.mask
      }}
    >
      <ConfigProvider theme={controlTheme} locale={zhCN} button={{ autoInsertSpace: false }}>
        <div className={styles.toolbar}>
          <div className={controlStyles.menu}>
            {open && !editing && (
              <OperationMenu
                label="活动模板菜单"
                items={menuItems}
                icon={<PreviewOperationIcon />}
                compositeKeyboard
                onAction={templateAction}
              />
            )}
          </div>
          <button
            type="button"
            className={controlStyles.close + ' ' + styles.close}
            aria-label={editing ? '关闭编辑活动' : '关闭创建活动'}
            onClick={onClose}
          >
            <span className={controlStyles.closeIcon} aria-hidden="true" />
          </button>
        </div>
        <form id={formId} ref={measureCard} className={styles.grid} style={formTokens} onSubmit={publish}>
          <div className={styles.formContent}>
            {!editing && (
              <section className={styles.section} ref={templateSection}>
                <div className={styles.kindField}>
                  <Choices
                    label="活动类型"
                    value={draft.kind}
                    options={kinds}
                    onChange={(value) => update('kind', value)}
                    wide
                  />
                  <p className={styles.notice} role="status">
                    {feedback}
                  </p>
                </div>
                {duty && (
                  <Choices<ActivityMode>
                    label="活动频率"
                    value={draft.mode}
                    options={frequencies}
                    onChange={(value) => update('mode', value)}
                  />
                )}
              </section>
            )}
            {!editingSeries && (
              <>
                <section className={styles.section}>
                  <h2>基本信息</h2>
                  <Field label="活动名称" {...fieldFeedback('title')}>
                    {(control) => (
                      <Input
                        {...control}
                        value={draft.title}
                        maxLength={ACTIVITY_LIMITS.title}
                        placeholder="例如 周末部队合照"
                        onChange={(event) => update('title', event.target.value)}
                      />
                    )}
                  </Field>
                  {duty && (
                    <div className={styles.fields}>
                      <Field label="副本类型">
                        {(control) => (
                          <Select<DutyType>
                            {...control}
                            value={draft.dutyType}
                            options={DUTY_TYPES}
                            classNames={selectClasses}
                            onChange={changeDuty}
                          />
                        )}
                      </Field>
                      {custom ? (
                        <Field label="副本名称" {...fieldFeedback('customDuty')}>
                          {(control) => (
                            <Input
                              {...control}
                              value={draft.customDuty}
                              maxLength={100}
                              onChange={(event) => update('customDuty', event.target.value)}
                            />
                          )}
                        </Field>
                      ) : (
                        <Field label="具体副本" {...fieldFeedback('dutyId')}>
                          {(control) => (
                            <Select<string>
                              {...control}
                              value={selectedDuty?.id}
                              options={dutyOptions}
                              classNames={selectClasses}
                              showSearch={{ optionFilterProp: 'label' }}
                              placeholder="选择具体副本"
                              onChange={(value) => {
                                setDraft((current) => ({ ...current, dutyId: value, seatRequirements: [] }));
                                setIssue(undefined);
                              }}
                            />
                          )}
                        </Field>
                      )}
                    </div>
                  )}
                  {offline && (
                    <div className={styles.fields}>
                      <Field label="活动地点" {...fieldFeedback('location')}>
                        {(control) => (
                          <Input
                            {...control}
                            value={draft.location}
                            maxLength={500}
                            onChange={(event) => update('location', event.target.value)}
                          />
                        )}
                      </Field>
                      <Field label="集合说明（选填）">
                        {(control) => (
                          <Input
                            {...control}
                            value={draft.meeting}
                            maxLength={2000}
                            onChange={(event) => update('meeting', event.target.value)}
                          />
                        )}
                      </Field>
                    </div>
                  )}
                </section>
                <section className={styles.section}>
                  <div className={styles.sectionHeading}>
                    <h2>活动时间</h2>
                    <span>北京时间</span>
                  </div>
                  <div className={styles.fields}>
                    {startField}
                    <NumberField
                      label={series ? '每期时长' : '活动时长'}
                      {...fieldFeedback('duration')}
                      value={draft.duration}
                      onChange={(value) => update('duration', value)}
                      suffix="分钟"
                      max={2147483647}
                    />
                  </div>
                  {series && (
                    <>
                      <fieldset className={styles.choices}>
                        <legend>每周重复</legend>
                        <div className={styles.options}>
                          {previewWeekdays.map((label, index) => {
                            const value = index + 1;
                            return (
                              <label key={label}>
                                <input
                                  type="checkbox"
                                  aria-label={'周' + label}
                                  checked={value === weekday || draft.weekdays.includes(value)}
                                  disabled={value === weekday}
                                  onChange={(event) =>
                                    update(
                                      'weekdays',
                                      event.target.checked
                                        ? [...draft.weekdays, value]
                                        : draft.weekdays.filter((item) => item !== value)
                                    )
                                  }
                                />
                                <span>{label}</span>
                              </label>
                            );
                          })}
                        </div>
                      </fieldset>
                      <div className={styles.fields}>
                        <Field label="结束方式">
                          {(control) => (
                            <Select<'COUNT' | 'DATE'>
                              {...control}
                              value={draft.seriesEnd}
                              classNames={selectClasses}
                              options={[
                                { value: 'COUNT', label: '按总期数' },
                                { value: 'DATE', label: '按结束日期' }
                              ]}
                              onChange={(value) => update('seriesEnd', value)}
                            />
                          )}
                        </Field>
                        {draft.seriesEnd === 'COUNT' ? (
                          <NumberField
                            label="总期数"
                            {...fieldFeedback('periodCount')}
                            value={draft.periodCount}
                            onChange={(value) => update('periodCount', value)}
                            suffix="期"
                            min={SERIES_LIMITS.minPeriods}
                            max={SERIES_LIMITS.maxPeriods}
                          />
                        ) : (
                          <Field label="结束日期" {...fieldFeedback('seriesEndDate')}>
                            {(control) => (
                              <DatePicker
                                {...control}
                                value={draft.seriesEndDate ? dayjs(draft.seriesEndDate) : null}
                                classNames={{ popup: { root: 'activity-publisher-date-popup' } }}
                                onChange={(value) =>
                                  update('seriesEndDate', value?.format('YYYY-MM-DD') ?? null)
                                }
                              />
                            )}
                          </Field>
                        )}
                      </div>
                      {lastPeriod && (
                        <p className={styles.caption}>
                          {`共 ${periodTotal} 期 · 末期 ${toBeijingPicker(lastPeriod.startsAt).slice(0, 10)}`}
                        </p>
                      )}
                    </>
                  )}
                </section>
                <section className={styles.section} data-activity-field={duty ? 'seats' : undefined}>
                  <h2>报名设置</h2>
                  {issue?.field === 'seats' && (
                    <p className={styles.error} role="alert">
                      {issue.message}
                    </p>
                  )}
                  {offline && (
                    <Choices
                      label="报名人数"
                      value={draft.unlimited ? 'unlimited' : 'limited'}
                      options={[
                        { value: 'limited', label: '设置上限' },
                        { value: 'unlimited', label: '不限人数' }
                      ]}
                      onChange={(value) => update('unlimited', value === 'unlimited')}
                    />
                  )}
                  {!duty && !(offline && draft.unlimited) && (
                    <div className={styles.fields}>
                      <NumberField
                        label="活动人数"
                        {...fieldFeedback('capacity')}
                        value={draft.capacity}
                        onChange={(value) => update('capacity', value)}
                        suffix="人"
                        max={ACTIVITY_LIMITS.seats}
                      />
                    </div>
                  )}
                  {custom && (
                    <div className={styles.fields}>
                      <Field label="队伍构成" {...fieldFeedback('composition')}>
                        {(control) => (
                          <Select<PartyComposition>
                            {...control}
                            value={draft.composition}
                            options={compositionOptions}
                            classNames={selectClasses}
                            onChange={(value) => {
                              setDraft((current) => ({
                                ...current,
                                composition: value,
                                seatRequirements: []
                              }));
                              setIssue(undefined);
                            }}
                          />
                        )}
                      </Field>
                      {draft.composition === 'CUSTOM' && (
                        <NumberField
                          label="活动人数"
                          {...fieldFeedback('customCapacity')}
                          value={draft.customCapacity}
                          onChange={(value) => update('customCapacity', value)}
                          suffix="人"
                          max={ACTIVITY_LIMITS.seats}
                        />
                      )}
                    </div>
                  )}
                  {duty && seats.length > 0 && (
                    <>
                      <div className={styles.sectionHeading}>
                        <h3>队伍席位</h3>
                        <span>{seats.length} 人</span>
                      </div>
                      {[...new Set(seats.map(({ groupKey }) => groupKey))].map((group) => (
                        <div className={styles.seatGroup} key={group ?? 'party'}>
                          {group && <span className={styles.caption}>{group} 队</span>}
                          <div className={'activity-seat-grid ' + styles.seatGrid}>
                            {seats.map(
                              (seat, index) =>
                                seat.groupKey === group && (
                                  <SeatPicker
                                    key={index}
                                    index={index}
                                    value={draft.seatRequirements[index] ?? seat.requirement}
                                    templateRole={
                                      seat.requirement.kind === 'ROLE' ? seat.requirement.role : undefined
                                    }
                                    onChange={(next) => next && setSeat(index, next)}
                                  />
                                )
                            )}
                          </div>
                        </div>
                      ))}
                    </>
                  )}
                </section>
              </>
            )}
            {editingSeries && (
              <section className={styles.section}>
                <div className={styles.sectionHeading}>
                  <h2>活动时间</h2>
                  <span>北京时间</span>
                </div>
                {startField}
                {changesStart && (
                  <div className={styles.field} data-activity-field="rescheduleAgreement">
                    <label className={detailStyles.managementAgreement}>
                      <input
                        type="checkbox"
                        checked={rescheduleAgreed}
                        aria-invalid={issue?.field === 'rescheduleAgreement' || undefined}
                        aria-describedby={
                          issue?.field === 'rescheduleAgreement' ? agreementErrorId : undefined
                        }
                        onChange={(event) => {
                          setRescheduleAgreed(event.target.checked);
                          if (issue?.field === 'rescheduleAgreement') setIssue(undefined);
                        }}
                      />
                      已征得全员同意
                    </label>
                    {issue?.field === 'rescheduleAgreement' && (
                      <p id={agreementErrorId} className={styles.error} role="alert">
                        {issue.message}
                      </p>
                    )}
                  </div>
                )}
              </section>
            )}
            <section className={styles.section}>
              <h2>活动说明</h2>
              <AgendaFields
                entries={draftAgendaEntries(draft.agenda)}
                startsAt={draft.startsAt}
                duration={draft.duration}
                fieldFeedback={fieldFeedback}
                onChange={(entries) => update('agenda', entries)}
              />
              <Field label="参与要求" {...fieldFeedback('requirements')}>
                {(control) => (
                  <Input.TextArea
                    {...control}
                    rows={2}
                    value={draft.requirements}
                    maxLength={ACTIVITY_LIMITS.description}
                    placeholder="例如提前准备装备，或填写「无」"
                    onChange={(event) => update('requirements', event.target.value)}
                  />
                )}
              </Field>
            </section>
          </div>
          <aside className={styles.preview} aria-label="活动预览">
            <article className={cardStyles.activityCard + ' ' + styles.previewCard}>
              <div
                className={cardStyles.activityCover + ' ' + styles.cover}
                data-filled={Boolean(draft.artwork)}
              >
                {draft.artwork && (
                  <div className={styles.coverImage} style={{ backgroundImage: `url("${draft.artwork}")` }} />
                )}
                {!editingSeries && (
                  <label className={styles.coverUpload}>
                    <input
                      type="file"
                      accept="image/*"
                      aria-label={draft.artwork ? '更换封面' : '上传封面'}
                      aria-invalid={coverError ? true : undefined}
                      aria-describedby={coverError ? coverErrorId : undefined}
                      onChange={selectCover}
                    />
                    <span className={styles.coverAction}>
                      <svg
                        aria-hidden="true"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.6"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <path d="M13 20H3V4h18v9M3 16l5-5 5 5 3-3M19 16v6m-3-3h6" />
                        <circle cx="16" cy="8" r="2" />
                      </svg>
                      {readingCover ? '正在读取封面' : draft.artwork ? '更换封面' : '上传封面'}
                    </span>
                  </label>
                )}
                {coverError && (
                  <p id={coverErrorId} className={styles.error + ' ' + styles.coverError} role="alert">
                    {coverError}
                  </p>
                )}
              </div>
              <div className={cardStyles.activityDetails}>
                <ActivityCardInfo
                  activity={preview}
                  showStartTime={Boolean(draft.startsAt)}
                  showPeriod={editingSeries || periodTotal > 0}
                />
              </div>
            </article>
            <button
              type="submit"
              className={detailStyles.register + ' ' + styles.publish}
              disabled={readingCover}
            >
              {editing ? '保存修改' : '发布活动'}
            </button>
          </aside>
        </form>
      </ConfigProvider>
    </PaperModal>
  );
}
