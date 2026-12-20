'use client';

import { useListState } from '../list-history';
import { closeDetail, openDetail } from '../list-navigation';
import { beijingDateKey, fromBeijingPicker, toBeijingParts } from '@artzoo/domain';
import {
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
  useCallback,
  useId,
  useMemo,
  useRef,
  useState
} from 'react';
import { artzooTheme } from '../../../components/astra-theme';
import CardCarousel from '../home/card-carousel';
import homeStyles from '../home/home-preview.module.css';
import { formatPreviewDateTime } from '../preview-format';
import { previewWeekdays, type PreviewActivity } from './activities-preview-data';
import ActivityCardInfo from './activity-card-info';
import ActivityDetailDialog from './activity-detail-dialog';
import styles from './activities-preview.module.css';
import { usePreviewAccount } from '../profile/preview-account';
import CreateActivityDialog from './create-activity-dialog';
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

function todayCalendar(activities: readonly PreviewActivity[], now: number) {
  const { year, month } = toBeijingParts(now);
  const upcoming = activities
    .filter((item) => !item.canceled && Date.parse(item.startsAt) >= now)
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
  return {
    month: new Date(Date.UTC(year, month - 1, 1)),
    selectedDay: beijingDateKey(now),
    focusedActivityId: upcoming[0]?.id
  };
}

function calendarWeeks(month: Date) {
  const mondayOffset = (month.getUTCDay() + 6) % 7;
  return Array.from({ length: 6 }, (_, weekIndex) =>
    previewWeekdays.map((_, weekdayIndex) => {
      const date = new Date(month);
      date.setUTCDate(1 - mondayOffset + weekIndex * 7 + weekdayIndex);
      return date;
    })
  );
}

function ActivitySlide({ activity }: { activity: PreviewActivity }) {
  return (
    <>
      <div
        className={styles.activityCover}
        style={activity.artwork ? { backgroundImage: `url("${activity.artwork}")` } : undefined}
      >
        <ActivityDetailDialog activity={activity} triggerClassName={styles.detailTrigger} />
      </div>
      <div className={styles.activityDetails}>
        <ActivityCardInfo activity={activity} heading="h3" showStatus />
      </div>
    </>
  );
}

function ActivityEntry({ date, message, onCreate }: { date: ReactNode; message?: string; onCreate(): void }) {
  const {
    access: { canHost }
  } = usePreviewAccount();
  return (
    <div className={styles.activityEntry}>
      <span className={styles.activityEntryIcon} aria-hidden="true" />
      {date}
      {message && <p>{message}</p>}
      {date && canHost && (
        <button
          className={styles.createActivityButton}
          data-guide="create"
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
  day,
  items = [],
  focusedActivityId,
  cardRef,
  onCreate
}: {
  day?: string;
  items?: readonly PreviewActivity[];
  focusedActivityId?: string;
  cardRef: Ref<HTMLDivElement>;
  onCreate(): void;
}) {
  const { access } = usePreviewAccount();
  const headingId = useId();
  const [firstActivity] = items;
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
      message={date && !firstActivity ? emptyMessage : undefined}
      onCreate={onCreate}
    />
  );
  return (
    <div className={styles.activityCard} ref={cardRef}>
      <h2 className={styles.activityCardHeading} id={headingId}>
        {date ? `${date.date} · 当天活动` : emptyMessage}
      </h2>
      <span className={homeStyles.cardAssistiveText} role="status">
        {firstActivity ? `当天共 ${items.length} 场活动，第一场是${firstActivity.title}` : emptyMessage}
      </span>
      {firstActivity ? (
        <CardCarousel
          key={`${day}:${focusedActivityId ?? ''}`}
          headingId={headingId}
          cardName="当天活动"
          slideClassName={styles.activitySlide}
          initialSlide={Math.max(
            0,
            items.findIndex(({ id }) => id === focusedActivityId)
          )}
          markerLabels={[
            ...items.map(
              (activity, index) => `显示第 ${index + 1} 场，共 ${items.length} 场，${activity.title}`
            ),
            ...(access.canHost ? ['显示创建活动卡片'] : [])
          ]}
        >
          {items
            .map((activity) => <ActivitySlide key={activity.id} activity={activity} />)
            .concat(access.canHost ? [createEntry] : [])}
        </CardCarousel>
      ) : (
        createEntry
      )}
    </div>
  );
}

export default function ActivitiesCalendar({
  create,
  editing
}: {
  create: boolean;
  editing?: PreviewActivity;
}) {
  const { access } = usePreviewAccount();
  const { activities, saveActivities, now } = usePreviewActivityPlanning();
  const today = beijingDateKey(now);
  const [{ month, selectedDay, focusedActivityId }, setCalendar] = useListState<{
    month: Date;
    selectedDay?: string;
    focusedActivityId?: string;
  }>('calendar', () => todayCalendar(activities, now));
  const [calendarCard, setCalendarCard] = useState<HTMLDivElement | null>(null);
  const formDay = editing ? beijingDateKey(editing.startsAt) : (selectedDay ?? today);
  const restoreDayFocus = useRef(false);
  // Arrow keys move focus only. Enter, Space or a click commits the date.
  const [cursor, setCursor] = useState<Date>();
  const focusDayButton = useCallback((button: HTMLButtonElement | null) => {
    if (!button || !restoreDayFocus.current) return;
    restoreDayFocus.current = false;
    button.focus();
  }, []);
  const activitiesByDay = useMemo(() => {
    const grouped = new Map<string, PreviewActivity[]>();
    for (const activity of [...activities].sort(
      (left, right) => Date.parse(left.startsAt) - Date.parse(right.startsAt)
    )) {
      const day = beijingDateKey(activity.startsAt);
      const items = grouped.get(day);
      if (items) items.push(activity);
      else grouped.set(day, [activity]);
    }
    return grouped;
  }, [activities]);
  const year = (cursor ?? month).getUTCFullYear();
  const monthNumber = (cursor ?? month).getUTCMonth();
  const visibleMonth = cursor ? new Date(Date.UTC(year, monthNumber, 1)) : month;
  const tabStop = cursor?.toISOString().slice(0, 10) ?? selectedDay ?? month.toISOString().slice(0, 10);

  function moveDay(event: KeyboardEvent<HTMLButtonElement>, date: Date) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const days: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    const step = days[event.key];
    if (!step) return;
    event.preventDefault();
    const next = new Date(date);
    next.setUTCDate(next.getUTCDate() + step);
    restoreDayFocus.current = true;
    setCursor(next);
  }

  function selectDay(date: Date, key: string) {
    setCursor(undefined);
    restoreDayFocus.current = date.getUTCMonth() !== monthNumber;
    setCalendar({
      month: new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1)),
      selectedDay: key
    });
  }

  function navigateMonth(offset: number) {
    setCalendar((current) => {
      const nextMonth = new Date(current.month);
      nextMonth.setUTCMonth(nextMonth.getUTCMonth() + offset);
      const monthKey = nextMonth.toISOString().slice(0, 7);
      const firstActivityDay = [...activitiesByDay.keys()].find((day) => day.startsWith(monthKey));
      return { month: nextMonth, selectedDay: firstActivityDay };
    });
  }

  function closeCreation() {
    closeDetail('/activities');
  }

  function publishActivities(items: PreviewActivity[]) {
    if (!saveActivities(items)) return false;
    closeCreation();
    return true;
  }

  function goToToday() {
    setCalendar(todayCalendar(activities, now));
  }

  return (
    <div className={styles.activityLayout}>
      <section
        className={styles.calendar}
        style={{ '--calendar-theme-error': artzooTheme.token?.colorError } as CSSProperties}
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
            {calendarWeeks(visibleMonth).map((week, weekIndex) => (
              <tr key={weekIndex}>
                {week.map((date) => {
                  const key = date.toISOString().slice(0, 10);
                  const day = date.getUTCDate();
                  const dayMonth = date.getUTCMonth();
                  const dayActivities = activitiesByDay.get(key);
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
                        aria-label={`${dayMonth + 1}月${day}日，${dayActivities?.map(({ title }) => title).join('、') ?? '无活动'}`}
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
        <ul className={styles.legend} role="list" aria-label="日历图例">
          <li className={styles.legendEvent}>当天有活动</li>
          <li className={styles.legendToday}>今天</li>
        </ul>
      </section>
      <ActivityCard
        day={selectedDay}
        items={selectedDay ? activitiesByDay.get(selectedDay) : undefined}
        focusedActivityId={focusedActivityId}
        cardRef={setCalendarCard}
        onCreate={() => openDetail('/activities/new')}
      />
      {access.canHost && (create || editing) && (
        <CreateActivityDialog
          key={access.accountId + ':' + (editing?.id ?? formDay)}
          day={formDay}
          open
          calendarCard={calendarCard}
          referenceHasActivities={Boolean(activitiesByDay.get(formDay)?.length)}
          editing={editing}
          onClose={closeCreation}
          onPublish={publishActivities}
        />
      )}
    </div>
  );
}
