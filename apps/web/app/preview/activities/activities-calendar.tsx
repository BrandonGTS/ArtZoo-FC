'use client';

import { WeekStrip, AgendaRows } from './mobile-agenda';
import { usePathname } from 'next/navigation';
import { useListState } from '../list-history';
import { openDetail } from '../list-navigation';
import { beijingDateKey, fromBeijingPicker } from '@artzoo/domain';
import {
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
  useCallback,
  useId,
  useEffect,
  useMemo,
  useRef,
  useState
} from 'react';
import CardCarousel from '../home/card-carousel';
import homeStyles from '../home/home-preview.module.css';
import { formatPreviewDateTime } from '../preview-format';
import { previewWeekdays, type PreviewActivity } from './activities-preview-data';
import ActivityCardInfo from './activity-card-info';
import ActivityDetailDialog from './activity-detail-dialog';
import styles from './activities-preview.module.css';
import { usePreviewAccount } from '../profile/preview-account';
import { useActivityRead } from './activity-client';
import {
  activeCalendarItem,
  calendarItems,
  calendarSelection,
  calendarWindow,
  weekWindow,
  mobileAgenda,
  moveDate,
  type ActivityList,
  type CalendarSelection
} from './activity-calendar';
import { usePreviewActivityPlanning } from './preview-activity-planning';

const monthNames = [
  '一月',
  '二月',
  '三月',
  '四月',
  '五月',
  '六月',
  '七月',
  '八月',
  '九月',
  '十月',
  '十一月',
  '十二月'
];

function ActivitySlide({ activity, initial }: { activity: PreviewActivity; initial: boolean }) {
  const cover = useRef<HTMLDivElement>(null);
  const [seen, show] = useState(initial);
  useEffect(() => {
    if (!cover.current || !activity.artwork || seen) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return;
      show(true);
      observer.disconnect();
    });
    observer.observe(cover.current);
    return () => observer.disconnect();
  }, [activity.artwork, seen]);
  return (
    <>
      <div
        className={styles.activityCover}
        ref={cover}
        data-activity={activity.id}
        style={
          (seen || initial) && activity.artwork
            ? { backgroundImage: `url("${activity.artwork}")` }
            : undefined
        }
      >
        <ActivityDetailDialog activity={activity} triggerClassName={styles.detailTrigger} />
      </div>
      <div className={styles.activityDetails}>
        <ActivityCardInfo activity={activity} heading="h3" showStatus />
      </div>
    </>
  );
}

function ActivityEntry({
  date,
  message,
  onCreate,
  retry
}: {
  date: ReactNode;
  message?: string;
  onCreate(): void;
  retry?: () => void;
}) {
  const {
    access: { canHost }
  } = usePreviewAccount();
  return (
    <div className={styles.activityEntry}>
      <span className={styles.activityEntryIcon} aria-hidden="true" />
      {date}
      {message && <p role={retry ? 'alert' : 'status'}>{message}</p>}
      {retry && (
        <button type="button" className={styles.createActivityButton} onClick={retry}>
          重试
        </button>
      )}
      {date && canHost && (
        <button
          className={styles.createActivityButton}
          type="button"
          aria-haspopup="dialog"
          onClick={onCreate}
        >
          创建一个活动
        </button>
      )}
    </div>
  );
}

function ActivityCard({
  compact = false,
  day,
  items = [],
  focusedActivityId,
  readState,
  retry,
  cardRef,
  onCreate
}: {
  compact?: boolean;
  day?: string;
  items?: readonly PreviewActivity[];
  focusedActivityId?: string;
  readState?: string;
  retry?: () => void;
  cardRef: Ref<HTMLDivElement>;
  onCreate(): void;
}) {
  const { access } = usePreviewAccount();
  const headingId = useId();
  const createSlide = access.canHost && !compact;
  const [firstActivity] = items;
  const firstIndex = Math.max(
    0,
    items.findIndex(({ id }) => id === focusedActivityId)
  );
  const emptyMessage = day ? '当天暂无活动' : '本月暂无活动';
  const date = day ? formatPreviewDateTime(fromBeijingPicker(day + 'T00:00')) : undefined;
  const dateCaption = date ? (
    <time dateTime={day}>
      {date.date} · 周{date.weekday}
    </time>
  ) : null;
  const createEntry = (
    <ActivityEntry
      key="new"
      date={dateCaption}
      message={readState ?? (date && !firstActivity ? emptyMessage : undefined)}
      retry={retry}
      onCreate={onCreate}
    />
  );
  return (
    <div className={styles.activityCard} ref={cardRef}>
      <h2 className={styles.activityCardHeading} id={headingId}>
        {date ? `${date.date} · 当天活动` : readState ? '当天活动' : emptyMessage}
      </h2>
      <span className={homeStyles.cardAssistiveText} role="status">
        {firstActivity
          ? `当天共 ${items.length} 场活动，第一场是${firstActivity.title}`
          : readState
            ? ''
            : emptyMessage}
      </span>
      {firstActivity ? (
        <CardCarousel
          key={`${day}:${focusedActivityId ?? ''}`}
          headingId={headingId}
          cardName="当天活动"
          slideClassName={styles.activitySlide}
          initialSlide={firstIndex}
          markerLabels={
            compact && items.length === 1
              ? undefined
              : [
                  ...items.map(
                    (activity, index) => `显示第 ${index + 1} 场，共 ${items.length} 场，${activity.title}`
                  ),
                  ...(createSlide ? ['显示创建活动卡片'] : [])
                ]
          }
        >
          {items
            .map((activity, i) => (
              <ActivitySlide key={activity.id} activity={activity} initial={i === firstIndex} />
            ))
            .concat(createSlide ? [createEntry] : [])}
        </CardCarousel>
      ) : (
        createEntry
      )}
    </div>
  );
}

export type CalendarForm = {
  day: string;
  calendarCard: HTMLDivElement | null;
  referenceHasActivities: boolean;
  onPublished(result: { id: string; startsAt: string }): void;
};

export default function ActivitiesCalendar({ children }: { children?(form: CalendarForm): ReactNode }) {
  const { now } = usePreviewActivityPlanning();
  const [{ month, selectedDay: explicitDay, focusedActivityId, firstAfter }, setCalendar] =
    useListState<CalendarSelection>('calendar', () => calendarSelection(now));
  const windowDays = useMemo(() => calendarWindow(month), [month]);
  const [phone, setPhone] = useState(() => window.matchMedia('(width < 37.5rem)').matches);
  const [expanded, setExpanded] = useState(false);
  const compact = phone && !expanded;
  useEffect(() => {
    const media = window.matchMedia('(width < 37.5rem)');
    const update = () => setPhone(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  const localToday = beijingDateKey(now);
  const automatic = firstAfter !== undefined;
  const weekDay = automatic ? localToday : (explicitDay ?? month.toISOString().slice(0, 10));
  const week = useMemo(() => weekWindow(localToday, weekDay), [localToday, weekDay]);
  const range = compact ? week : windowDays;
  const list = useActivityRead<ActivityList>(range.path);
  const today = beijingDateKey(list.data?.now ?? now);
  const [calendarCard, setCalendarCard] = useState<HTMLDivElement | null>(null);
  const restoreDayFocus = useRef(false);
  const [publishedId, publishFocus] = useState<string>();
  const pathname = usePathname();
  // Arrow keys move focus only. Enter, Space or a click commits the date.
  const [cursor, setCursor] = useState<Date>();
  const focusDayButton = useCallback((button: HTMLButtonElement | null) => {
    if (!button || !restoreDayFocus.current) return;
    restoreDayFocus.current = false;
    button.focus();
  }, []);
  const activitiesByDay = useMemo(() => calendarItems(range.keys, list.data?.items), [range, list.data]);
  const selectedDay = compact
    ? weekDay
    : (explicitDay ??
      windowDays.keys.find(
        (day) => day.startsWith(month.toISOString().slice(0, 7)) && activitiesByDay.has(day)
      ));
  const year = (cursor ?? month).getUTCFullYear();
  const monthNumber = (cursor ?? month).getUTCMonth();
  const focusMonth = Date.UTC(year, monthNumber, 1);
  // Crossing a month boundary with the keyboard previews the new grid without changing the chosen card.
  const other = useMemo(
    () => (focusMonth !== month.getTime() ? calendarWindow(new Date(focusMonth)) : null),
    [focusMonth, month]
  );
  const preview = useActivityRead<ActivityList>(other?.path ?? null);
  const visibleItems = useMemo(
    () => (other ? calendarItems(other.keys, preview.data?.items) : activitiesByDay),
    [other, preview.data, activitiesByDay]
  );
  const visible = other ? preview : list;
  const tabStop = cursor?.toISOString().slice(0, 10) ?? selectedDay ?? month.toISOString().slice(0, 10);
  const activeItems = selectedDay ? activitiesByDay.get(selectedDay) : undefined;
  const readState = list.error ?? (!list.data ? '正在读取活动…' : undefined);
  useEffect(() => {
    const id = publishedId;
    if (pathname !== '/activities' || !id || !calendarCard || !activeItems?.some((item) => item.id === id))
      return;
    const frame = requestAnimationFrame(() => {
      const target = calendarCard.querySelector<HTMLButtonElement>(
        '[data-activity="' + CSS.escape(id) + '"] button'
      );
      if (target && location.pathname === '/activities') {
        publishFocus(undefined);
        target.focus({ preventScroll: true });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [pathname, calendarCard, activeItems, publishedId]);
  function moveDay(event: KeyboardEvent<HTMLButtonElement>, date: Date) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const next = moveDate(date, event.key);
    if (!next) return;
    event.preventDefault();
    if (next.getTime() === date.getTime()) return;
    restoreDayFocus.current = true;
    setCursor(next);
  }

  function selectDay(date: Date, key: string) {
    setExpanded(false);
    setCursor(undefined);
    restoreDayFocus.current = !phone && date.getUTCMonth() !== monthNumber;
    setCalendar({
      month: new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1)),
      selectedDay: key
    });
  }

  function navigateMonth(offset: number) {
    setCursor(undefined);
    setCalendar({ month: new Date(Date.UTC(year, monthNumber + offset, 1)) });
  }
  function goToToday() {
    setCursor(undefined);
    setCalendar(calendarSelection(list.data?.now ?? now));
  }
  function published(result: { id: string; startsAt: string }) {
    setCursor(undefined);
    setExpanded(false);
    publishFocus(result.id);
    setCalendar(calendarSelection(result.startsAt, result.id));
  }

  const agenda = compact
    ? mobileAgenda(activitiesByDay, weekDay, list.data?.now ?? now, automatic)
    : undefined;
  const fallback = agenda && agenda.focusDay !== weekDay;
  const hasCards = !!agenda?.cards.length;
  return (
    <div className={styles.activityLayout} data-compact={compact || undefined}>
      {compact ? (
        <WeekStrip
          days={week.week}
          events={activitiesByDay}
          today={today}
          selected={weekDay}
          choose={(key) => (key === today ? goToToday() : selectDay(new Date(key), key))}
          expand={() => {
            setCursor(undefined);
            setExpanded(true);
            setCalendar(
              automatic ? calendarSelection(now) : { month, selectedDay: weekDay, focusedActivityId }
            );
          }}
        />
      ) : (
        <>
          <section
            className={styles.calendar}
            style={{ '--calendar-theme-error': 'var(--artzoo-error)' } as CSSProperties}
          >
            <div className={styles.calendarHeader}>
              <h2>
                {monthNames[monthNumber]} <span>{year}</span>
              </h2>
              <div className={styles.monthControls}>
                <button type="button" aria-label="上一月" onClick={() => navigateMonth(-1)}>
                  <span className={styles.previous} aria-hidden="true" />
                </button>
                <button className={styles.today} type="button" aria-label="回到今天" onClick={goToToday}>
                  今天
                </button>
                <button type="button" aria-label="下一月" onClick={() => navigateMonth(1)}>
                  <span className={styles.next} aria-hidden="true" />
                </button>
              </div>
            </div>
            <table
              role="grid"
              aria-busy={visible.loading}
              className={styles.monthTable}
              aria-label={`${year}年${monthNumber + 1}月活动月历`}
              onBlur={(event) => {
                if (!restoreDayFocus.current && !event.currentTarget.contains(event.relatedTarget))
                  setCursor(undefined);
              }}
            >
              <thead>
                <tr>
                  {previewWeekdays.map((day) => (
                    <th key={day} scope="col" abbr={`周${day}`}>
                      {day}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {(other ?? windowDays).weeks.map((week, weekIndex) => (
                  <tr key={weekIndex}>
                    {week.map((date) => {
                      const key = date.toISOString().slice(0, 10);
                      const day = date.getUTCDate();
                      const dayMonth = date.getUTCMonth();
                      const dayActivities = visibleItems.get(key);
                      const description =
                        dayActivities?.map(({ title }) => title).join('、') ??
                        (visible.error ? '读取活动失败' : visible.data ? '无活动' : '正在读取活动');
                      const isSelected = selectedDay === key;
                      return (
                        <td className={dayMonth !== monthNumber ? styles.adjacentDay : undefined} key={key}>
                          <button
                            ref={tabStop === key ? focusDayButton : undefined}
                            tabIndex={tabStop === key ? 0 : -1}
                            onKeyDown={(event) => moveDay(event, date)}
                            className={
                              dayActivities ? `${styles.calendarDay} ${styles.eventDay}` : styles.calendarDay
                            }
                            type="button"
                            aria-label={`${dayMonth + 1}月${day}日，${description}`}
                            aria-current={key === today ? 'date' : undefined}
                            aria-pressed={isSelected}
                            onClick={() => selectDay(date, key)}
                          >
                            {day}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
            {other && preview.error && <p role="alert">相邻月份的活动暂时无法显示，请重新选择日期。</p>}
            <ul className={styles.legend} role="list" aria-label="日历图例">
              <li className={styles.legendEvent}>当天有活动</li>
              <li className={styles.legendToday}>今天</li>
            </ul>
          </section>
          {phone && (
            <button
              className={styles.collapse}
              type="button"
              aria-expanded="true"
              onClick={() => {
                setCursor(undefined);
                setExpanded(false);
                if (!explicitDay && selectedDay) selectDay(new Date(selectedDay), selectedDay);
              }}
            >
              收起月历 ⌃
            </button>
          )}
        </>
      )}
      {agenda && !readState && (
        <>
          {fallback && (
            <p className={styles.noToday}>
              {activeItems?.length ? '今天暂无后续活动' : '今天暂无活动'}
              <span>
                下一场在 {Math.round((Date.parse(agenda.focusDay) - Date.parse(weekDay)) / 86400000)} 天后
              </span>
            </p>
          )}
          {hasCards && (
            <h2 className={styles.featureTitle}>
              {fallback ? '即将开始' : automatic ? '今天的活动' : '当天活动'}
            </h2>
          )}
        </>
      )}
      <ActivityCard
        compact={compact}
        day={agenda?.focusDay ?? selectedDay}
        items={agenda?.cards ?? activeItems}
        readState={readState}
        retry={list.error ? list.refresh : undefined}
        focusedActivityId={focusedActivityId ?? activeCalendarItem(activeItems, firstAfter)}
        cardRef={setCalendarCard}
        onCreate={() => openDetail('/activities/new')}
      />
      {agenda && !readState && (
        <>
          <AgendaRows items={agenda.later} />
          <AgendaRows history items={agenda.history} />
        </>
      )}
      {children?.({
        calendarCard,
        day: selectedDay ?? today,
        referenceHasActivities: agenda ? hasCards : !!activeItems?.length,
        onPublished: published
      })}
    </div>
  );
}
