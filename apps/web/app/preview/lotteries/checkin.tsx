import {
  beijingDateKey,
  beijingMonthKey,
  monthBounds,
  toBeijingParts,
  type LotteryView
} from '@artzoo/domain';
import { Button } from 'antd';
import { createContext, useContext, useState } from 'react';
import PaperModal from '../../../components/ui/paper-modal';
import { profileDialog } from '../profile/profile-dialog';
import { stamps } from './ticket-session';
import s from './checkin.module.css';

type Calendar = { today: string; done: boolean; show(): void; sign(): void };
export const Checkin = createContext<Calendar | null>(null);
export const useCheckin = () => useContext(Checkin)!;

export function SignInCalendar({
  days,
  tickets,
  close
}: {
  days: number[];
  tickets: LotteryView[];
  close(): void;
}) {
  const { today, done, sign } = useCheckin();
  const [open, setOpen] = useState(true);
  const dismiss = () => setOpen(false);
  const current = today.slice(0, 7);
  const [selected, select] = useState<string>();
  const month = selected ?? current;
  const { days: length, start, end } = monthBounds(month);
  const offset = (toBeijingParts(start).weekday + 6) % 7;
  const marks = new Set(stamps(days, month).map((time) => beijingDateKey(time)));
  const previous = beijingMonthKey(start.getTime() - 1);
  const earliest = days.length ? beijingMonthKey(days[0]!) : current;
  const joined = tickets.filter(
    ({ month: period, state, mine }) =>
      period === month && state === 'OPEN' && mine.eligible && mine.state === 'ACTIVE'
  );
  return (
    <PaperModal
      {...profileDialog}
      open={open}
      title="签到记录"
      width={478}
      onCancel={dismiss}
      afterClose={close}
      footer={
        <>
          <Button onClick={dismiss}>关闭</Button>
          {month === current ? (
            <Button type="primary" onClick={sign} disabled={done}>
              {done ? '今日已签到' : '今日签到'}
            </Button>
          ) : (
            <Button type="primary" onClick={() => select(undefined)}>
              回到本月
            </Button>
          )}
        </>
      }
    >
      <div className={s.calendar} data-pause-page-wheel="">
        <div className={s.month}>
          <Button
            shape="circle"
            aria-label="上个月"
            disabled={month <= earliest}
            onClick={() => select(previous)}
          >
            ‹
          </Button>
          <strong>
            {month.slice(0, 4)} 年 {Number(month.slice(5))} 月
          </strong>
          <Button
            shape="circle"
            aria-label="下个月"
            disabled={month >= current}
            onClick={() => select(beijingMonthKey(end))}
          >
            ›
          </Button>
        </div>
        <div className={s.days} aria-label="签到日历">
          {Array.from('一二三四五六日', (week) => (
            <span key={week}>{week}</span>
          ))}
          {Array.from({ length }, (_, i) => {
            const key = month + '-' + String(i + 1).padStart(2, '0');
            const marked = marks.has(key);
            return (
              <time
                key={key}
                dateTime={key}
                style={i === 0 ? { gridColumnStart: offset + 1 } : undefined}
                aria-current={key === today ? 'date' : undefined}
                data-marked={marked || undefined}
                data-future={key > today || undefined}
                aria-label={i + 1 + ' 日' + (marked ? '，已签到' : key <= today ? '，未签到' : '')}
              >
                {i + 1}
              </time>
            );
          })}
        </div>
        <div className={s.total} role="status">
          <span>
            {current === month ? '本月' : '当月'}已签到 <strong>{marks.size}</strong> 天
          </span>
          <span>按北京时间计算</span>
        </div>
        {joined.length > 0 && (
          <p role="status" className={s.joined}>
            {joined.length === 1
              ? '已自动参加「' + joined[0]!.title + '」'
              : '已自动参加 ' + joined.length + ' 场签到抽奖'}
          </p>
        )}
      </div>
    </PaperModal>
  );
}
