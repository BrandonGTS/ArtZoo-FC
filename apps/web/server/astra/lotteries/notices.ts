import type { Tx } from '@artzoo/db/astra';
import type { Actor } from '../contract';
export async function lotteryPreview(
  tx: Tx,
  actor: Actor,
  notice: { subjectId: string | null; source: string }
) {
  if (!notice.subjectId) return null;
  const row = await tx.lottery.findFirst({
    where: { id: notice.subjectId, removedAt: null },
    select: { state: true, title: true, id: true }
  });
  if (!row) return null;
  const base = { name: '抽奖通知', icon: 'ticket' as const, target: 'lottery', subjectId: row.id };
  if (row.state === 'CANCELLED' && notice.source === 'lottery-canceled')
    return { ...base, text: '你参加的「' + row.title + '」已由发起人取消。' };
  if (row.state !== 'DRAWN' || notice.source !== 'lottery-drawn') return null;
  const ticket = await tx.lotteryTicket.findUnique({
    where: { lotteryId_accountId: { lotteryId: row.id, accountId: actor.id } },
    select: { id: true }
  });
  return ticket ? { ...base, text: '「' + row.title + '」已开奖，你的奖券待揭晓。' } : null;
}
