import type { Tx } from '@artzoo/db/astra';
import type { Actor } from '../contract';
export async function lotteryPreview(
  tx: Tx,
  _actor: Actor,
  notice: { subjectId: string | null; source: string }
) {
  if (!notice.subjectId) return null;
  const row = await tx.lottery.findFirst({
    where: { id: notice.subjectId, removedAt: null },
    select: { state: true, title: true, id: true }
  });
  if (!row || row.state !== 'CANCELLED' || notice.source !== 'lottery-canceled') return null;
  return {
    name: '抽奖通知',
    text: '你参加的「' + row.title + '」已由发起人取消。',
    icon: 'ticket' as const,
    target: 'lottery',
    subjectId: row.id
  };
}
