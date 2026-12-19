import {
  activityCancellationPenalty,
  activityWithdrawalPenalty,
  penaltyAppealDeadline,
  penaltyAppealWindowOpen,
  type PenaltyAppeal
} from '@artzoo/domain';
import { previewActivities, type PreviewSingleGameActivity } from '../activities/activities-preview-data';

// Like the calendar samples, this preview uses a fixed Beijing clock.
export const previewNow = new Date('2026-12-13T10:30:00+08:00');
export const categories = ['全部', '可申诉', '已申诉'].map((key) => ({ key, label: key }));
export type Appeal = Pick<PenaltyAppeal, 'status' | 'createdAt' | 'reason' | 'decidedAt' | 'decisionReason'>;
type Submissions = Record<string, Appeal>;

export function previewScenario(state: string | null) {
  return state === 'restricted' || state === 'empty' ? state : 'normal';
}
export type Scenario = ReturnType<typeof previewScenario>;

function example(id: string, day: string, start: string, recorded: string, appeal?: Appeal) {
  const source = previewActivities.find(
    (a): a is PreviewSingleGameActivity => a.id === id && a.mode === 'SINGLE' && a.scene === 'GAME'
  );
  if (!source) throw new Error('Missing penalty activity');
  const canceled = id === 'treasure-maps';
  const startsAt = new Date(day + 'T' + start + ':00+08:00');
  const createdAt = new Date(day + 'T' + recorded + ':00+08:00');
  const ahead = (startsAt.getTime() - createdAt.getTime()) / 60000;
  // Historical snapshots never mutate the calendar or use a live activity's registration.
  const activity: PreviewSingleGameActivity = {
    ...source,
    id: 'penalty-' + id,
    title: id === 'raid-workshop' ? '天狱篇练习' : source.title,
    startsAt: startsAt.toISOString(),
    registrationClosesAt: new Date(startsAt.getTime() - 30 * 60000).toISOString(),
    registrationPreviewTime: previewNow.toISOString(),
    initialRegistration: undefined,
    initiallyWithdrawn: canceled ? undefined : true,
    canceled
  };
  const points = canceled
    ? activityCancellationPenalty(startsAt, createdAt, source.registeredCount, source.capacity, false)
    : activityWithdrawalPenalty(startsAt, createdAt, false);
  return {
    activity,
    createdAt,
    points,
    appeal,
    deadline: penaltyAppealDeadline(createdAt),
    reason: canceled ? '临近取消' : '临近退出',
    description:
      '开场前 ' +
      (ahead >= 60 ? Math.floor(ahead / 60) + ' 小时 ' : '') +
      (ahead % 60 ? (ahead % 60) + ' 分钟' : '') +
      (canceled ? '取消' : '退出')
  };
}

const fishing = example('fishing', '2026-12-12', '20:30', '20:10');
const house = example('house-decor', '2026-12-10', '21:00', '19:45', {
  status: 'PENDING',
  createdAt: '2026-12-10T20:16:00+08:00',
  reason: '集合时间临时调整，和之前的排期冲突。我已经在群里和发起人确认退出，请帮忙核对。',
  decidedAt: null,
  decisionReason: null
});
const reversed = example('treasure-maps', '2026-12-05', '21:30', '19:10', {
  status: 'APPROVED',
  createdAt: '2026-12-05T19:36:00+08:00',
  reason: '当晚服务器临时维护，征得队员同意后取消了活动。',
  decidedAt: '2026-12-06T10:20:00+08:00',
  decisionReason: '已核对维护公告和活动时间，撤销本次记点。'
});
const rejected = example('treasure-maps', '2026-12-08', '21:30', '19:10', {
  status: 'REJECTED',
  createdAt: '2026-12-08T19:35:00+08:00',
  reason: '参与人数临时不足，所以取消了活动。',
  decidedAt: '2026-12-09T11:06:00+08:00',
  decisionReason: '当时尚未到报名截止时间。若有其他情况，请补充具体原因。'
});
const raid = example('raid-workshop', '2026-11-28', '21:00', '20:15');

export function penalties(scenario: Scenario, submissions: Submissions, pendingExample = true) {
  const samples =
    scenario === 'empty' ? [] : [fishing, house, scenario === 'restricted' ? rejected : reversed, raid];
  const items = samples.map((sample) => {
    const id = scenario + ':' + sample.activity.id;
    const previous = sample.appeal;
    const appeal =
      submissions[id] ?? (!pendingExample && previous?.status === 'PENDING' ? undefined : previous);
    const canAppeal =
      (!appeal || appeal.status === 'REJECTED') && penaltyAppealWindowOpen(sample.createdAt, previewNow);
    const status = appeal
      ? ({ PENDING: '申诉中', APPROVED: '已撤销', REJECTED: '已驳回' } as const)[appeal.status]
      : canAppeal
        ? '发起申诉'
        : '已过期';
    return { ...sample, id, scenario, appeal, status, canAppeal } as const;
  });
  const total = items.reduce((sum, item) => sum + item.points, 0);
  const revoked = items.reduce(
    (sum, item) => sum + (item.appeal?.status === 'APPROVED' ? item.points : 0),
    0
  );
  const completed = samples.length ? 1 : 0;
  const points = total - revoked - completed;
  return { items, total, revoked, completed, points, restricted: points >= 3 };
}

export type Standing = ReturnType<typeof penalties> & { adjustment?: number };
export type RecordItem = Standing['items'][number];

export function filterRecords(items: RecordItem[], category: string) {
  if (category === '可申诉') return items.filter((item) => item.canAppeal);
  if (category === '已申诉') return items.filter((item) => item.appeal);
  return items;
}

export function reasonError(item: RecordItem, reason: string) {
  if (!item.canAppeal) return '当前记录无法申诉';
  if (!validExplanation(reason)) return '请填写 1 至 1000 字的申诉理由';
  if (item.appeal?.reason.trim() === reason.trim()) return '请补充与上次不同的理由';
}

export function validExplanation(reason: string) {
  return !!reason.trim() && reason.length <= 1000 && !/[\p{Cc}\p{Cf}]/u.test(reason.replace(/\r?\n/g, ''));
}

export function pendingAppeal(reason: string): Appeal {
  return {
    reason: reason.trim(),
    status: 'PENDING',
    createdAt: previewNow.toISOString(),
    decidedAt: null,
    decisionReason: null
  };
}

export function submitAppeal(current: Submissions, item: RecordItem, reason: string): Submissions {
  if ((current[item.id] && current[item.id] !== item.appeal) || reasonError(item, reason)) return current;
  return { ...current, [item.id]: pendingAppeal(reason) };
}
