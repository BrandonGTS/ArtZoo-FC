import type { Tx } from '@artzoo/db/astra';
import type { Actor } from '../contract';

const messages = new Map([
  ['activity-joined', '报名了你的活动'],
  ['activity-withdrawn', '退出了你的活动'],
  ['activity-disabled', '有成员退出，请核对活动名单'],
  ['activity-formed', '已确认成团，名单已经同步至每期'],
  ['activity-remind', '首期已满员，请在开场前确认成团'],
  ['activity-enrolled', '你已成功报名'],
  ['activity-updated', '更新了活动时间、安排或集合信息，请查看'],
  ['activity-canceled', '已取消活动'],
  ['activity-auto', '报名未满且未选择继续举行，活动已自动取消']
]);

export const activitySources = [...messages.keys()];

export async function activityPreview(
  tx: Tx,
  viewer: Actor,
  notice: { subjectId: string | null; actorId: string | null; source: string }
) {
  const { actorId, subjectId, source } = notice;
  const copy = messages.get(source);
  if (!subjectId || !copy) return null;
  const row = await tx.activity.findUnique({
    where: { id: subjectId },
    select: { creatorId: true, title: true, seriesId: true }
  });
  if (!row) return null;
  if (
    viewer.id !== row.creatorId &&
    !(await tx.registration.findFirst({
      where: { activityId: subjectId, accountId: viewer.id },
      select: { id: true }
    }))
  )
    return null;
  const sender = actorId
    ? await tx.account.findUnique({
        where: { id: actorId },
        select: { name: true, disabledAt: true, avatar: true }
      })
    : null;
  return {
    name: sender ? (sender.disabledAt ? '已停用成员' : sender.name) : '活动提醒',
    ...(sender && !sender.disabledAt ? { avatar: sender.avatar } : {}),
    text:
      (source === 'activity-disabled' && row.seriesId
        ? '有成员退出，请协调本期空位'
        : source === 'activity-auto' && row.seriesId
          ? '长期活动未成团，已自动取消'
          : copy) +
      '「' +
      row.title +
      '」',
    icon: 'calendar' as const,
    subjectId,
    target: 'activity'
  };
}
