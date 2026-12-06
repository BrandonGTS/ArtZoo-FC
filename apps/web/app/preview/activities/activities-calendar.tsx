'use client';

import { beijingDateKey, toBeijingParts } from '@artzoo/domain';
import {
  type CSSProperties,
  type ReactNode,
  type Ref,
  useCallback,
  useId,
  useMemo,
  useRef,
  useState
} from 'react';
import { artzooTheme } from '../../../components/providers';
import CardCarousel from '../home/card-carousel';
import homeStyles from '../home/home-preview.module.css';
import { formatPreviewDateTime } from '../preview-format';
import {
  previewToday,
  previewWeekdays,
  selectNextPreviewActivity,
  type PreviewActivity
} from './activities-preview-data';
import ActivityCardInfo from './activity-card-info';
import ActivityDetailDialog from './activity-detail-dialog';
import styles from './activities-preview.module.css';
import CreateActivityDialog from './create-activity-dialog';
import { usePreviewActivityPlanning } from './preview-activity-planning';
import { previewRegistrationTime } from './preview-activity-registrations';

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

const previewTodayDay = beijingDateKey(previewToday);
const { year: previewYear, month: previewMonth } = toBeijingParts(previewToday);

function todayCalendar(activities: readonly PreviewActivity[]) {
  return {
    month: new Date(Date.UTC(previewYear, previewMonth - 1, 1)),
    selectedDay: previewTodayDay,
    focusedActivityId: selectNextPreviewActivity(activities).activity?.id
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

function ActivitySlide({
  activity,
  onEdit
}: {
  activity: PreviewActivity;
  onEdit(activity: PreviewActivity): void;
}) {
  return (
    <>
      <div
        className={styles.activityCover}
        style={activity.artwork ? { backgroundImage: `url("${activity.artwork}")` } : undefined}
      >
        <ActivityDetailDialog activity={activity} triggerClassName={styles.detailTrigger} onEdit={onEdit} />
      </div>
      <div className={styles.activityDetails}>
        <ActivityCardInfo activity={activity} heading="h3" showStatus />
      </div>
    </>
  );
}

function ActivityEntry({ date, message, onCreate }: { date: ReactNode; message?: string; onCreate(): void }) {
  return (
    <div className={styles.activityEntry}>
      <span className={styles.activityEntryIcon} aria-hidden="true" />
      {date}
      {message && <p>{message}</p>}
      {date && (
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
  day,
  items = [],
  focusedActivityId,
  cardRef,
  onCreate,
  onEdit
}: {
  day?: string;
  items?: readonly PreviewActivity[];
  focusedActivityId?: string;
  cardRef: Ref<HTMLDivElement>;
  onCreate(): void;
  onEdit(activity: PreviewActivity): void;
}) {
  const headingId = useId();
  const [firstActivity] = items;
  const emptyMessage = day ? '当天暂无活动' : '本月暂无活动';
  const date = day ? formatPreviewDateTime(`${day}T00:00:00+08:00`) : undefined;
  const dateCaption = date ? (
    <time dateTime={day}>
      {date.date} · 周{date.weekday}
    </time>
  ) : null;
  const createEntry = (
    <ActivityEntry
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
            '显示创建活动卡片'
          ]}
        >
          {items.map((activity) => (
            <ActivitySlide key={activity.id} activity={activity} onEdit={onEdit} />
          ))}
          {createEntry}
        </CardCarousel>
      ) : (
        createEntry
      )}
    </div>
  );
}

export default function ActivitiesCalendar() {
  const { activities, saveActivities } = usePreviewActivityPlanning();
  const [{ month, selectedDay, focusedActivityId }, setCalendar] = useState<{
    month: Date;
    selectedDay?: string;
    focusedActivityId?: string;
  }>(() => todayCalendar(activities));
  const [creation, setCreation] = useState<{
    day: string;
    open: boolean;
    card: HTMLDivElement | null;
    editing?: PreviewActivity;
    editSession?: number;
  }>();
  const calendarCardRef = useRef<HTMLDivElement>(null);
  const editSession = useRef(0);
  const restoreDayFocus = useRef(false);
  const focusSelectedDayButton = useCallback((button: HTMLButtonElement | null) => {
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
  const monthNumber = month.getUTCMonth();
  const year = month.getUTCFullYear();

  function selectDay(date: Date, key: string) {
    if (date.getUTCMonth() === monthNumber) {
      setCalendar({ month, selectedDay: key });
      return;
    }
    restoreDayFocus.current = true;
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
    setCreation((current) => current && { ...current, open: false });
  }

  function focusActivity(activity: PreviewActivity) {
    const { year, month } = toBeijingParts(activity.startsAt);
    setCalendar({
      month: new Date(Date.UTC(year, month - 1, 1)),
      selectedDay: beijingDateKey(activity.startsAt),
      focusedActivityId: activity.id
    });
  }

  function editActivity(activity: PreviewActivity) {
    setCreation({
      day: beijingDateKey(activity.startsAt),
      open: true,
      card: calendarCardRef.current,
      editing: activity,
      editSession: ++editSession.current
    });
  }

  function publishActivities(items: PreviewActivity[]) {
    const first = items[0];
    if (!first) return;
    const editingSeries = creation?.editing?.mode === 'SERIES' ? creation.editing : undefined;
    const changesSeriesDescription =
      editingSeries &&
      (first.requirements !== editingSeries.requirements ||
        first.agenda.length !== editingSeries.agenda.length ||
        first.agenda.some(
          (entry, index) =>
            entry.minutesAfterStart !== editingSeries.agenda[index]?.minutesAfterStart ||
            entry.description !== editingSeries.agenda[index]?.description
        ));
    if (changesSeriesDescription) {
      saveActivities([
        first,
        ...activities.flatMap((activity) =>
          activity.id !== first.id &&
          activity.mode === 'SERIES' &&
          activity.period.seriesId === editingSeries.period.seriesId &&
          !activity.canceled &&
          Date.parse(activity.startsAt) > previewRegistrationTime(editingSeries)
            ? [{ ...activity, agenda: first.agenda, requirements: first.requirements }]
            : []
        )
      ]);
    } else saveActivities(items);
    focusActivity(first);
    closeCreation();
  }

  function goToToday() {
    setCalendar(todayCalendar(activities));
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
        <table className={styles.monthTable} aria-label={`${year}年${monthNumber + 1}月活动月历`}>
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
            {calendarWeeks(month).map((week, weekIndex) => (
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
                        ref={isSelected ? focusSelectedDayButton : undefined}
                        className={
                          dayActivities ? `${styles.calendarDay} ${styles.eventDay}` : styles.calendarDay
                        }
                        type="button"
                        aria-label={`${dayMonth + 1}月${day}日，${dayActivities?.map(({ title }) => title).join('、') ?? '无活动'}`}
                        aria-current={key === previewTodayDay ? 'date' : undefined}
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
        cardRef={calendarCardRef}
        onEdit={editActivity}
        onCreate={() =>
          selectedDay && setCreation({ day: selectedDay, open: true, card: calendarCardRef.current })
        }
      />
      {creation && (
        <CreateActivityDialog
          key={creation.editing ? 'edit-' + creation.editSession : creation.day}
          day={creation.day}
          open={creation.open}
          calendarCard={creation.card}
          referenceHasActivities={Boolean(activitiesByDay.get(creation.day)?.length)}
          editing={creation.editing}
          onClose={closeCreation}
          onPublish={publishActivities}
        />
      )}
    </div>
  );
}
