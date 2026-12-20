'use client';

import { useOffline, offlineDraft } from '../use-offline';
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
import { Button, ConfigProvider, DatePicker, Input, InputNumber, Select, TimePicker } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import dayjs, { type Dayjs } from 'dayjs';
import utc from 'dayjs/plugin/utc';
import {
  type CSSProperties,
  type FormEvent,
  type ReactNode,
  useCallback,
  useId,
  useEffect,
  useLayoutEffect,
  useRef,
  useState
} from 'react';
import SeatPicker from '../../../components/activities/seat-picker';
import OperationMenu from '../../../components/operation-menu';
import { artzooTheme } from '../../../components/astra-theme';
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
  validatePreviewDraft,
  type ActivityKind,
  type PreviewAgendaEntry,
  type PreviewActivityDraft,
  type PreviewActivityIssue
} from './preview-activity-draft';
import { previewManagementAvailability } from './activity-session';
import { blockNewGame } from './registration-rules';
import { usePreviewActivityPlanning } from './preview-activity-planning';
import { previewActivitySeats } from './activities-preview-data';
import { apiRead, errorDetail } from '../client';
import { usePreviewAccount } from '../profile/preview-account';
import { activityChanged } from './activity-client';
import { useActivityCover } from './activity-cover';
import { activityWriter, type ActivityCommand, type ActivityTemplateRecord } from './activity-submit';
import { ActivityTemplateDialog, templateActions, type TemplateAction } from './activity-template-dialog';
import '../../../components/activities/activity-publisher.css';

import { PreviewCoverInput } from '../preview-cover-input';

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
  { key: 'use', label: templateActions.use },
  { key: 'overwrite', label: templateActions.overwrite },
  { key: 'remove', label: templateActions.remove, danger: true }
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
  options: readonly { value: T; label: string; icon?: string; disabled?: boolean }[];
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
              disabled={option.disabled}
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
  min,
  max,
  disabled,
  field,
  message
}: FieldFeedback & {
  label: string;
  value: number | null;
  onChange(value: number | null): void;
  suffix: string;
  min?: number;
  max?: number;
  disabled?: boolean;
}) {
  return (
    <Field label={label} field={field} message={message}>
      {(control) => (
        <InputNumber<number>
          {...control}
          value={value}
          onChange={onChange}
          min={field === 'periodCount' ? undefined : (min ?? 1)}
          max={max}
          inputMode="numeric"
          placeholder={
            field === 'periodCount' ? SERIES_LIMITS.minPeriods + ' 至 ' + SERIES_LIMITS.maxPeriods : undefined
          }
          disabled={disabled}
          precision={field === 'periodCount' ? undefined : 0}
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
                  count={{ max: ACTIVITY_LIMITS.description, strategy: (value) => Array.from(value).length }}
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
  editing: initial,
  wish: source,
  onClose,
  onPublished
}: {
  day: string;
  open: boolean;
  calendarCard: HTMLDivElement | null;
  referenceHasActivities: boolean;
  editing?: PreviewActivity;
  wish?: { id: string; title: string; version: number };
  onClose(): void;
  onPublished(result: { id: string; startsAt: string }): void;
}) {
  const { viewerId, access, reviews } = usePreviewAccount();
  const [editing, setEditing] = useState(initial);
  // Changing or replacing the draft never updates the source version.
  const [wish] = useState(() =>
    !initial && source ? { id: source.id, title: source.title, version: source.version } : undefined
  );
  const [chosenDay, rememberDay] = useState<string>();
  const [draft, setDraft] = useState(() =>
    editing ? draftFromActivity(editing) : createActivityDraft(wish?.title)
  );
  const [feedback, setFeedback] = useState('');
  const disconnected = useOffline();
  const [issue, setIssue] = useState<PreviewActivityIssue>();
  const [createAlbum, setCreateAlbum] = useState(false);
  const [rescheduleAgreed, setRescheduleAgreed] = useState(false);
  const cover = useActivityCover(viewerId);
  const { reading: readingCover, error: coverError } = cover;
  const artwork = cover.selection ? cover.selection.preview : draft.artwork;
  const [save] = useState(() => activityWriter(viewerId));
  const [status, report] = useState('');
  const [error, fail] = useState('');
  const [templateMenu, menu] = useState<TemplateAction>();
  const [conflict, setConflict] = useState(false);
  const staleWish = !!wish && conflict;
  const returnToWish = useRef<HTMLButtonElement>(null);
  const [confirmReload, askReload] = useState(false);
  const active = useRef<AbortController>(undefined);
  const busy = !!status;
  const published = useRef(false);
  const templateSection = useRef<HTMLElement>(null);
  const { gameRestricted, scoresUnavailable, now: currentTime } = usePreviewActivityPlanning();

  useEffect(
    () => () => {
      active.current?.abort();
    },
    []
  );
  const formId = useId();
  const coverErrorId = formId + '-cover-error';
  const wishErrorId = formId + '-wish-error';
  const albumHintId = formId + '-album-hint';
  useLayoutEffect(() => {
    if (open && staleWish) returnToWish.current?.focus();
  }, [open, staleWish]);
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
  const blocked = blockNewGame(offline ? 'OFFLINE' : 'GAME', !!editing, gameRestricted, scoresUnavailable);
  const duty = draft.kind === 'duty';
  const series = isDraftSeries(draft);
  const editingSeries = editing?.mode === 'SERIES';
  const custom = duty && draft.dutyType === 'OTHER';
  const selectedDuty = catalogDuty(draft);
  const seats = draftSeatTemplate(draft);
  const startDay = draft.startsAt?.slice(0, 10) ?? chosenDay ?? day;
  const start = fromBeijingPicker(draft.startsAt ?? startDay + 'T00:00');
  const weekday = toBeijingParts(start).weekday || 7;
  const schedule = editingSeries ? { periods: [] } : draftSchedule(draft, startDay);
  const periodTotal = schedule.periods?.length || 0;
  const lastPeriod = schedule.periods?.at(-1);
  const freshPreview = activityFromDraft(
    draft,
    formId,
    start,
    series ? { seriesId: formId, number: 1, total: periodTotal } : undefined
  );
  const preview = editingSeries
    ? { ...editing, startsAt: start.toISOString() }
    : { ...freshPreview, registeredCount: editing?.registeredCount ?? 0 };
  const changesStart = editing && draft.startsAt !== toBeijingPicker(editing.startsAt);
  const offlineClosed =
    editing?.scene === 'OFFLINE' && Date.parse(editing.registrationClosesAt) <= currentTime;
  const canChangeStart =
    !editing ||
    (!offlineClosed &&
      previewManagementAvailability(editing, editing.registeredCount, currentTime).reschedule);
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
    fail('');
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

  function loadDraft(next: PreviewActivityDraft) {
    cover.clear();
    setDraft(next);
    setIssue(undefined);
    setRescheduleAgreed(false);
    setFeedback('');
    fail('');
  }

  function check(template: boolean): PreviewActivityIssue | undefined {
    const invalid = validatePreviewDraft(draft, schedule, {
      template,
      editing,
      now: currentTime,
      rescheduleAgreed
    });
    if (invalid) return invalid;
    if (!editing) return;
    if (changesStart && !canChangeStart)
      return { field: 'startsAt', message: '当前活动已不能改期。' } as const;
    if (editingSeries) return;
    const next = activityFromDraft(draft, editing.id, start);
    if (next.scene === 'OFFLINE' && next.capacity !== null && next.capacity < editing.registeredCount)
      return { field: 'capacity', message: '人数上限不能低于当前已报名人数' } as const;
    if (next.scene === 'GAME' && editing.scene === 'GAME') {
      const seats = previewActivitySeats(next);
      const incompatible = previewActivitySeats(editing).some((slot, index) => {
        if (!slot.occupied) return false;
        const requirement = seats[index]?.requirement;
        const job = slot.member?.job;
        return !requirement || (duty && !!job && !jobMeetsSeat(requirement, job));
      });
      if (incompatible)
        return {
          field: duty ? 'seats' : 'capacity',
          message: '请保留已报名席位，并确保原职业符合要求'
        } as const;
    }
  }

  async function submit(command: ActivityCommand) {
    if (disconnected || readingCover || active.current || published.current || !access.canHost) return;
    if (staleWish && command.action === 'create') return;
    const template = command.action === 'template-save';
    const remove = command.action === 'template-remove';
    if (!remove) {
      if (blocked && !template) return;
      const invalid = check(template);
      if (invalid) {
        fail('');
        setFeedback('');
        menu(undefined);
        setIssue(invalid);
        return;
      }
    }
    const controller = new AbortController();
    active.current = controller;
    const { signal } = controller;
    setFeedback('');
    fail('');
    const saving = remove
      ? '正在删除模板…'
      : template
        ? '正在保存模板…'
        : editing
          ? '正在保存修改…'
          : '正在发布活动…';
    report(saving);
    try {
      const result = await save(viewerId, command, draft, {
        signal,
        cover: cover.selection?.batch,
        onProgress: ({ loaded, total, completed }) => {
          if (!signal.aborted)
            report(completed ? saving : '上传封面 ' + Math.floor((100 * loaded) / total) + '%');
        }
      });
      if (signal.aborted) return;
      window.dispatchEvent(new Event(activityChanged));
      if ('startsAt' in result) {
        published.current = true;
        onPublished(result);
      } else {
        menu(undefined);
        setFeedback(remove ? '已删除活动模板' : '已保存活动模板');
        templateSection.current?.scrollIntoView({ block: 'nearest' });
      }
    } catch (reason) {
      if (signal.aborted) return;
      const { code, message } = errorDetail(reason);
      fail(message);
      if (code === 'FORBIDDEN') reviews.refresh();
      if (code === 'CONFLICT' || code === 'NOT_FOUND') {
        if (editing || (wish && command.action === 'create')) setConflict(true);
        window.dispatchEvent(new Event(activityChanged));
      }
    } finally {
      if (!signal.aborted) report('');
      active.current = undefined;
    }
  }

  async function reload() {
    if (!editing || active.current || disconnected) return;
    const controller = new AbortController();
    active.current = controller;
    report('正在读取最新活动…');
    try {
      const current = await apiRead<PreviewActivity>(
        'activities/detail?id=' +
          encodeURIComponent(editing.id) +
          '&expectedViewer=' +
          encodeURIComponent(access.accountId),
        controller.signal
      );
      if (controller.signal.aborted) return;
      if (current.id !== editing.id || !current.owned || current.canceled)
        return fail('活动已失效，无法继续编辑。');
      loadDraft(draftFromActivity(current));
      setEditing(current);
      setConflict(false);
    } catch (reason) {
      if (!controller.signal.aborted) fail(errorDetail(reason).message);
    } finally {
      if (!controller.signal.aborted) {
        report('');
        askReload(false);
      }
      active.current = undefined;
    }
  }

  function templateAction(key: string) {
    fail('');
    if (key === 'save') void submit({ action: 'template-save' });
    else if (key === 'remove' || key === 'use' || key === 'overwrite') menu(key);
  }

  function confirmTemplate({ id, version, template }: ActivityTemplateRecord) {
    if (templateMenu === 'use') {
      let next: PreviewActivityDraft;
      try {
        next = applyActivityTemplate(template, startDay);
      } catch {
        return fail('模板的排期超出日期范围，请选择其他首日。');
      }
      rememberDay(startDay);
      loadDraft(next);
      menu(undefined);
      if (next.kind === 'duty' && next.dutyType !== 'OTHER' && !catalogDuty(next))
        setIssue({ field: 'dutyId', message: '模板里的副本已失效，请重新选择。' });
      else {
        setFeedback('已使用活动模板');
        templateSection.current?.scrollIntoView({ block: 'nearest' });
      }
    } else
      void submit({ action: templateMenu === 'remove' ? 'template-remove' : 'template-save', id, version });
  }

  function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing) return void submit({ action: 'create', wish, createAlbum });
    if (!editing.scheduleVersion) return fail('无法确认活动版本，请重新打开。');
    void submit({
      action: 'edit',
      id: editing.id,
      scheduleVersion: editing.scheduleVersion,
      ...(editingSeries && changesStart && rescheduleAgreed ? { rescheduleAgreed: true } : {})
    });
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
            value={dayjs.utc(draft.startsAt ?? startDay + 'T00:00')}
            showNow={false}
            showTime={{ format: 'HH:mm' }}
            needConfirm
            allowClear={false}
            disabled={!canChangeStart}
            inputReadOnly
            format={(value) => (draft.startsAt ? value.format('YYYY-MM-DD HH:mm') : startDay + ' · 选择时间')}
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
            <p className={styles.caption}>
              {editingSeries
                ? '仅可编辑已成团、未开始且未取消的期次。'
                : offlineClosed
                  ? '报名已截止，不能修改开始和截止时间。'
                  : '已有成员报名，距开场不足 4 小时，开始时间不可修改。'}
            </p>
          )}
        </>
      )}
    </Field>
  );

  return (
    <PaperModal
      open={open}
      width={1200}
      title={editing ? '编辑活动' : wish ? '心愿转为活动' : '创建活动'}
      footer={null}
      closable={false}
      keyboard={!busy && !templateMenu && !confirmReload}
      mask={{ closable: !busy && !templateMenu && !confirmReload }}
      onCancel={() => {
        if (!active.current && !templateMenu && !confirmReload) onClose();
      }}
      afterClose={() => {
        if (!published.current) return;
        published.current = false;
        setCreateAlbum(false);
        loadDraft(createActivityDraft());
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
                disabled={busy || readingCover || disconnected}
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
            disabled={busy}
            onClick={onClose}
          >
            <span className={controlStyles.closeIcon} aria-hidden="true" />
          </button>
        </div>
        <form
          id={formId}
          ref={measureCard}
          className={styles.grid}
          style={formTokens}
          onSubmit={publish}
          aria-busy={busy}
        >
          <div className={styles.formContent} inert={busy}>
            {!editing && (
              <section className={styles.section} ref={templateSection}>
                {wish && (
                  <p className={styles.caption} style={{ overflowWrap: 'anywhere' }}>
                    发布后将关联心愿「{wish.title}」。感兴趣的人会收到通知，仍需自行报名。
                  </p>
                )}
                <div className={styles.kindField}>
                  <Choices
                    label="活动类型"
                    value={draft.kind}
                    options={kinds}
                    onChange={(kind) => {
                      setDraft((current) => ({
                        ...current,
                        kind,
                        mode: kind === 'offline' ? 'SINGLE' : current.mode,
                        seatRequirements: [],
                        unlimited: kind === 'offline' && current.unlimited,
                        registrationLeadMinutes: kind === 'offline' ? 0 : undefined
                      }));
                      setIssue(undefined);
                      setFeedback('');
                      fail('');
                    }}
                    wide
                  />
                  <p className={styles.notice} role="status">
                    {feedback}
                    {blocked &&
                      (scoresUnavailable
                        ? reviews.loading
                          ? '正在核实记点…'
                          : '暂时无法核实记点。'
                        : '当前记点已达 3 点，暂时只能发起线下活动。')}
                  </p>
                  {blocked && scoresUnavailable && !reviews.loading && (
                    <Button type="link" size="small" onClick={reviews.refresh}>
                      重新读取记点
                    </Button>
                  )}
                </div>
                {!offline && (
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
                        count={{ max: ACTIVITY_LIMITS.title, strategy: (value) => Array.from(value).length }}
                        data-guide="title"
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
                              count={{ max: 100, strategy: (value) => Array.from(value).length }}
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
                            count={{ max: 500, strategy: (value) => Array.from(value).length }}
                            onChange={(event) => update('location', event.target.value)}
                          />
                        )}
                      </Field>
                      <Field label="集合说明（选填）" {...fieldFeedback('meeting')}>
                        {(control) => (
                          <Input
                            {...control}
                            value={draft.meeting}
                            count={{ max: 2000, strategy: (value) => Array.from(value).length }}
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
                          />
                        ) : (
                          <Field label="结束日期" {...fieldFeedback('seriesEndDate')}>
                            {(control) => (
                              <DatePicker
                                {...control}
                                value={draft.seriesEndDate ? dayjs.utc(draft.seriesEndDate) : null}
                                minDate={dayjs.utc(startDay).add(1, 'day')}
                                defaultPickerValue={dayjs.utc(draft.seriesEndDate ?? startDay)}
                                showToday={false}
                                inputReadOnly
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
                        <p className={styles.caption} role="status">
                          {`共 ${periodTotal} 期 · 末期 ${toBeijingPicker(lastPeriod.startsAt).slice(0, 10)}`}
                        </p>
                      )}
                    </>
                  )}
                </section>
                <section className={styles.section} data-activity-field={duty ? 'seats' : undefined}>
                  <h2>报名设置</h2>
                  {offline && (
                    <div className={styles.fields}>
                      <NumberField
                        label="提前截止报名"
                        {...fieldFeedback('registrationLeadMinutes')}
                        value={draft.registrationLeadMinutes ?? null}
                        min={0}
                        max={2147483647}
                        disabled={offlineClosed}
                        onChange={(value) => update('registrationLeadMinutes', value ?? undefined)}
                        suffix="分钟"
                      />
                    </div>
                  )}
                  <p className={styles.caption}>
                    {offline
                      ? '填 0 表示开场时截止报名。'
                      : series
                        ? '首期提前 30 分钟截止报名。'
                        : '游戏活动提前 30 分钟截止报名。'}
                    {draft.startsAt &&
                      freshPreview.registrationClosesAt &&
                      Date.parse(freshPreview.registrationClosesAt) > 0 &&
                      ' 截止于 ' +
                        toBeijingPicker(freshPreview.registrationClosesAt).replace('T', ' ') +
                        '（北京时间）'}
                  </p>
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
                <p className={styles.caption}>
                  改期只影响本期。活动安排和参与要求会同步到所有未开始、未取消的期次。
                </p>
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
              <div className={styles.sectionHeading}>
                <h2>活动说明</h2>
                <span>安排和参与要求合计最多 2000 字</span>
              </div>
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
                    count={{
                      max: ACTIVITY_LIMITS.description,
                      strategy: (value) => Array.from(value).length
                    }}
                    placeholder="例如提前准备装备，或填写「无」"
                    onChange={(event) => update('requirements', event.target.value)}
                  />
                )}
              </Field>
              {!editing && (
                <div>
                  <label className={detailStyles.managementAgreement}>
                    <input
                      type="checkbox"
                      aria-describedby={albumHintId}
                      checked={createAlbum}
                      onChange={(event) => setCreateAlbum(event.target.checked)}
                    />
                    同时创建活动相册
                  </label>
                  <p id={albumHintId} className={styles.caption}>
                    {series ? '只关联首期。' : ''}默认登录后可见，仅{series ? '首期' : '本场'}
                    有效报名者可上传。
                  </p>
                </div>
              )}
            </section>
          </div>
          <aside className={styles.preview} aria-label="活动预览">
            <article className={cardStyles.activityCard + ' ' + styles.previewCard}>
              <div className={cardStyles.activityCover + ' ' + styles.cover} data-filled={Boolean(artwork)}>
                {artwork && (
                  <div className={styles.coverImage} style={{ backgroundImage: `url("${artwork}")` }} />
                )}
                {!editingSeries && (
                  <PreviewCoverInput
                    label={
                      readingCover
                        ? '正在读取封面'
                        : cover.selection || draft.artwork
                          ? '更换封面'
                          : '上传封面'
                    }
                    disabled={busy}
                    errorId={coverError ? coverErrorId : undefined}
                    onChange={cover.pick}
                  />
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
            {!editingSeries && (cover.selection || draft.artwork) && (
              <p className={styles.notice}>
                {cover.selection && !artwork
                  ? '浏览器无法预览这张封面，上传时将检查图片。'
                  : '活动发布后封面可公开查看。'}
                <Button
                  type="link"
                  size="small"
                  disabled={busy}
                  onClick={() => {
                    cover.clear();
                    update('artwork', undefined);
                  }}
                >
                  移除封面
                </Button>
              </p>
            )}
            {(disconnected || status) && (
              <p className={styles.notice} role="status">
                {disconnected ? offlineDraft : status}
              </p>
            )}
            {error && !templateMenu && (
              <p className={styles.error} role="alert">
                {error}
              </p>
            )}
            {staleWish && (
              <>
                <p id={wishErrorId} className={styles.notice}>
                  请返回心愿查看最新状态。离开前可先将草稿保存为活动模板。
                </p>
                <Button ref={returnToWish} aria-describedby={wishErrorId} onClick={onClose} disabled={busy}>
                  返回心愿
                </Button>
              </>
            )}
            {conflict && editing && (
              <Button onClick={() => askReload(true)} disabled={disconnected || busy}>
                重新读取活动
              </Button>
            )}
            <button
              type="submit"
              className={detailStyles.register + ' ' + styles.publish}
              disabled={
                busy ||
                disconnected ||
                readingCover ||
                blocked ||
                staleWish ||
                (editingSeries && !canChangeStart) ||
                !access.canHost
              }
            >
              {editing ? '保存修改' : '发布活动'}
            </button>
          </aside>
        </form>
        {templateMenu && (
          <ActivityTemplateDialog
            action={templateMenu}
            busy={busy}
            disconnected={disconnected}
            message={disconnected ? offlineDraft : error}
            onConfirm={confirmTemplate}
            onClose={() => {
              menu(undefined);
              fail('');
            }}
          />
        )}
        {confirmReload && (
          <PaperModal
            open
            title="重新读取活动"
            className={homeStyles.previewDialog}
            okText="确认重新读取"
            cancelText="保留草稿"
            onOk={reload}
            onCancel={() => {
              if (!busy) askReload(false);
            }}
            confirmLoading={busy}
            okButtonProps={{ disabled: disconnected }}
            cancelButtonProps={{ disabled: busy }}
          >
            <p>最新活动将替换当前草稿，未保存的修改会丢失。</p>
          </PaperModal>
        )}
      </ConfigProvider>
    </PaperModal>
  );
}
