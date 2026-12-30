import { useId, useRef } from 'react';
import { fromBeijingPicker } from '@artzoo/domain';
import { formatPreviewDateTime } from '../preview-format';
import { openDetail } from '../list-navigation';
import { usePreviewAccount } from '../profile/preview-account';
import { activityLocation, type PreviewActivity } from './activities-preview-data';
import PreviewActivityStatusTag from './preview-activity-status-tag';
import styles from './activities-preview.module.css';

export function WeekStrip({
  days,
  selected,
  today,
  events,
  choose,
  expand
}: {
  days: string[];
  selected: string;
  today: string;
  events: Map<string, PreviewActivity[]>;
  choose: (day: string) => void;
  expand: () => void;
}) {
  const weekId = useId();
  const touch = useRef<{ x: number; y: number } | null>(null);
  const date = formatPreviewDateTime(fromBeijingPicker(selected + 'T00:00'));
  function move(offset: number) {
    const next = new Date(selected);
    next.setUTCDate(next.getUTCDate() + offset);
    choose(next.toISOString().slice(0, 10));
  }
  return (
    <section className={styles.week} aria-label="活动周历">
      <div className={styles.weekHeader}>
        <strong>
          {date.date} <small>周{date.weekday}</small>
        </strong>
        {selected !== today && (
          <button type="button" onClick={() => choose(today)}>
            今天
          </button>
        )}
        <button type="button" aria-label="上一周" onClick={() => move(-7)}>
          ‹
        </button>
        <button type="button" aria-label="下一周" onClick={() => move(7)}>
          ›
        </button>
        <button type="button" onClick={expand} aria-expanded={false}>
          月历 ⌄
        </button>
      </div>
      <div
        className={styles.weekDays}
        onTouchStart={(e) => {
          const finger = e.touches[0];
          touch.current = finger && e.touches.length === 1 ? { x: finger.clientX, y: finger.clientY } : null;
        }}
        onTouchCancel={() => {
          touch.current = null;
        }}
        onTouchEnd={(e) => {
          const start = touch.current;
          touch.current = null;
          const end = e.changedTouches[0];
          if (!start || !end) return;
          const dx = end.clientX - start.x;
          if (Math.abs(dx) > Math.max(45, Math.abs(end.clientY - start.y))) move(dx < 0 ? 7 : -7);
        }}
      >
        {days.map((key) => {
          const d = new Date(key),
            info = formatPreviewDateTime(fromBeijingPicker(key + 'T00:00'));
          const dayLabel = d.getUTCDate() === 1 ? d.getUTCMonth() + 1 + '/1' : d.getUTCDate();
          const items = events.get(key);
          return (
            <button
              key={key}
              type="button"
              aria-pressed={key === selected}
              aria-current={key === today ? 'date' : undefined}
              aria-describedby={weekId + key}
              data-event={items ? '' : undefined}
              onClick={() => choose(key)}
            >
              <small>{info.weekday}</small>
              <span>{dayLabel}</span>
              <small id={weekId + key} hidden>
                {info.date +
                  ' 周' +
                  info.weekday +
                  (items ? '，' + items.map((a) => a.title).join('、') : '')}
              </small>
            </button>
          );
        })}
      </div>
    </section>
  );
}

export function AgendaRows({ items, history = false }: { items: PreviewActivity[]; history?: boolean }) {
  const { access } = usePreviewAccount();
  if (!items.length) return null;
  return (
    <section className={styles.agenda} data-history={history || undefined}>
      <h2>{history ? '近期记录' : '后续活动'}</h2>
      {items.map((a) => {
        const { date, time, weekday } = formatPreviewDateTime(a.startsAt);
        const end = formatPreviewDateTime(Date.parse(a.startsAt) + a.durationMinutes * 60000);
        return (
          <button
            key={a.id}
            type="button"
            aria-haspopup="dialog"
            onClick={() => openDetail('/activities/' + encodeURIComponent(a.id))}
          >
            <time dateTime={a.startsAt}>
              <strong>{date}</strong>周{weekday}
            </time>
            <span className={styles.rowInfo}>
              <span>
                <PreviewActivityStatusTag activity={a} registeredCount={a.registeredCount} />
                {time} – {end.date === date ? '' : end.date + ' '}
                {end.time}
              </span>
              <strong>{a.title}</strong>
              <span>
                {activityLocation(a, access.signed)}
                {!history &&
                  '　' + a.registeredCount + (a.capacity === null ? ' 人已报名' : ' / ' + a.capacity + ' 人')}
              </span>
            </span>
            <span aria-hidden="true">›</span>
          </button>
        );
      })}
    </section>
  );
}
