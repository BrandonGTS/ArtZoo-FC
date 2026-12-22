import { lotteryPreview } from '../lotteries/notices';
import { scorePreview, outcomePreview } from '../scores/notices';
import { activityPreview, activitySources } from '../activities/notices';
import { linkedPreview } from '../wishes/activity';
import { wishPreview } from '../wishes/preview';
import { dailyPreview } from '../daily/preview';
import { contactPreview } from '../management/contacts';
import { greetingPreview } from '../greetings';
import type { Prisma, Tx } from '@artzoo/db/astra';
import { beijingDateKey, toBeijingParts } from '@artzoo/domain';
import { missing, type Actor } from '../contract';
import { notificationTypes } from './scope';

export const noticeFields = {
  id: true,
  recipientId: true,
  type: true,
  source: true,
  actorId: true,
  subjectId: true,
  replyId: true,
  createdAt: true,
  readAt: true,
  deletedAt: true
} as const satisfies Prisma.NotificationSelect;

type Row = Prisma.NotificationGetPayload<{ select: typeof noticeFields }>;
type Content = {
  name: string;
  text: string;
  icon?: 'bell' | 'mail' | 'reply' | 'calendar' | 'heart' | 'ticket';
  avatar?: string;
  subjectId?: string;
  stickerLabel?: string;
  canRespond?: boolean;
  target?: string;
  processed?: boolean;
  replyId?: string;
  summary?: string;
  picture?: string;
  answer?: string;
};
type Resolver = (tx: Tx, actor: Actor, row: Row, now: Date) => Promise<Content | null>;

// Each resolver must re-read its source and check current access before returning
// any names, image URLs or navigation ids. Null also covers a missing source.
const sources = new Map<string, Resolver>([
  ...activitySources.map((source): [string, Resolver] => [source, activityPreview]),
  ['lottery-canceled', lotteryPreview],
  ['lottery-drawn', lotteryPreview],
  ['score-change', scorePreview],
  ['appeal-result', outcomePreview],
  ['wish-activity', linkedPreview],
  ['wish-interest', wishPreview],
  ['wish-comment', wishPreview],
  ['wish-mention', wishPreview],
  ['daily-comment', dailyPreview],
  ['daily-mention', dailyPreview],
  ['daily-like', dailyPreview],
  ['contact', contactPreview],
  ['greeting', greetingPreview],
  ['greeting-reply', greetingPreview],
  ['system', async () => ({ name: '系统通知', text: '你收到了一条系统消息。', icon: 'bell' })]
]);
const unavailable: Content = { name: '消息提醒', text: '关联内容已移除或暂时无法查看。', icon: 'bell' };

function timestamp(at: Date, now: Date) {
  const createdAt = at.getTime();
  const date = beijingDateKey(at);
  const day = date === beijingDateKey(now) ? 0 : date === beijingDateKey(now.getTime() - 86_400_000) ? 1 : 2;
  const minutes = Math.floor((now.getTime() - createdAt) / 60_000);
  const { month, day: number, hour, minute } = toBeijingParts(at);
  const clock = String(hour).padStart(2, '0') + ':' + String(minute).padStart(2, '0');
  const time =
    minutes < 1 ? '刚刚' : minutes < 60 ? minutes + ' 分钟前' : month + '月' + number + '日 ' + clock;
  return { createdAt, day, time };
}

export async function projectNotice(tx: Tx, actor: Actor, row: Row, now: Date) {
  if (row.recipientId !== actor.id || row.deletedAt) missing();
  const type = notificationTypes.find((value) => value === row.type);
  const resolve = type && sources.get(row.source);
  const content = await resolve?.(tx, actor, row, now);
  return {
    id: row.id,
    type: type ?? '系统',
    fresh: row.readAt === null,
    ...timestamp(row.createdAt, now),
    ...(content ?? unavailable)
  };
}
