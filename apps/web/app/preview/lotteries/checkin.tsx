import { beijingDateKey, beijingMonthKey, monthBounds, toBeijingParts } from '@artzoo/domain';
import { Button } from 'antd';
import { createContext, useContext, useState } from 'react';
import PaperModal from '../../../components/ui/paper-modal';
import { menuDialogKeys, profileDialog } from '../profile/profile-dialog';
import s from './checkin.module.css';
import { useAstra } from '../client';
import { useOffline } from '../use-offline';
import { checkinPath, readCheckins, type Checkins } from './checkin-client';
import { useLotteryRefresh } from './lottery-signals';

type Calendar = {
  today: string;
  done: boolean;
  ready: boolean;
  busy: boolean;
  open: boolean;
  data?: Checkins;
  loading: boolean;
  error?: string;
  refresh(): void;
  show(): void;
  sign(): void;
};
export const Checkin = createContext<Calendar | null>(null);
export const useCheckin = () => useContext(Checkin)!;

export function SignInCalendar({ viewer, close }: { viewer: string; close(): void }) {
  const calendar = useCheckin();
  const offline = useOffline();
  const [open, setOpen] = useState(true);
  const dismiss = () => setOpen(false);
  const current = calendar.today.slice(0, 7);
  const [selected, select] = useState<string>();
  const past = !!selected && selected !== current;
  const history = useAstra(past ? checkinPath(viewer, selected) : null, viewer, 0, readCheckins);
  useLotteryRefresh(past, history.refresh);
  const record = past ? history : calendar;
  return (
    <PaperModal
      {...profileDialog}
      open={open}
      title="签到记录"
      zIndex={1150}
      width={478}
      closable={{ 'aria-label': '关闭' }}
      wrapProps={menuDialogKeys(dismiss)}
      onCancel={dismiss}
      afterClose={close}
      footer={
        <>
          <Button onClick={dismiss}>关闭</Button>
          {past ? (
            <Button type="primary" onClick={() => select(undefined)}>
              回到本月
            </Button>
          ) : (
            record.data && (
              <Button
                type="primary"
                loading={calendar.busy}
                disabled={calendar.done || !calendar.ready}
                onClick={calendar.sign}
              >
                {calendar.done ? '今日已签到' : '点击签到'}
              </Button>
            )
          )}
        </>
      }
    >
      <div className={s.calendar} data-pause-page-wheel="">
        {offline && <p role="status">网络已断开，联网后可继续签到。</p>}
        {record.error ? (
          <p role="alert">
            {record.error}{' '}
            <Button disabled={offline} onClick={record.refresh}>
              重试
            </Button>
          </p>
        ) : record.data ? (
          <Month record={record.data} select={select} />
        ) : (
          <p role="status">正在读取签到记录…</p>
        )}
      </div>
    </PaperModal>
  );
}

function Month({ record, select }: { record: Checkins; select(month: string): void }) {
  const { today, days, month, earliest, joined } = record;
  const current = today.slice(0, 7);
  const { days: length, start, end } = monthBounds(month);
  const offset = (toBeijingParts(start).weekday + 6) % 7;
  const marks = new Set(days.map((time) => beijingDateKey(time)));
  const previous = beijingMonthKey(start.getTime() - 1);
  return (
    <>
      <div className={s.month}>
        <Button
          shape="circle"
          aria-label="上个月"
          disabled={month <= earliest}
          onClick={() => select(previous)}
        >
          ‹
        </Button>
        <strong aria-live="polite">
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
      {joined > 0 && (
        <p role="status" className={s.joined}>
          已自动参加 {joined} 场签到抽奖
        </p>
      )}
    </>
  );
}
