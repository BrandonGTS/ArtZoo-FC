import type { Tx } from '@artzoo/db/astra';
import type { Actor } from '../contract';

type Notice = { subjectId: string | null };
export async function scorePreview(tx: Tx, viewer: Actor, { subjectId }: Notice) {
  if (!subjectId) return null;
  const change = await tx.scoreChange.findFirst({ where: { id: subjectId, accountId: viewer.id } });
  if (!change) return null;
  const { before, after, reason } = change;
  const transition =
    after >= 3 && before < 3
      ? '，开始限制游戏活动报名和发起'
      : before >= 3 && after < 3
        ? '，已解除游戏活动限制'
        : '';
  return {
    name: '活动点数',
    icon: 'calendar' as const,
    text: reason + '，' + before + ' 点 → ' + after + ' 点' + transition + '。'
  };
}

export async function outcomePreview(tx: Tx, viewer: Actor, { subjectId }: Notice) {
  if (!subjectId) return null;
  const appeal = await tx.appeal.findFirst({
    where: { id: subjectId, applicantId: viewer.id, decidedAt: { not: null } },
    select: {
      status: true,
      registration: { select: { activity: { select: { title: true } } } },
      event: { select: { activity: { select: { title: true } } } }
    }
  });
  if (!appeal) return null;
  const attendance = !!appeal.registration;
  const summary = appeal.registration?.activity.title ?? appeal.event?.activity.title;
  if (!summary) return null;
  return {
    name: attendance ? '到场申诉' : '处罚申诉',
    icon: 'calendar' as const,
    target: 'appeal',
    subjectId,
    summary,
    text: appeal.status === 'REJECTED' ? '已驳回' : attendance ? '已更正' : '已撤销'
  };
}
