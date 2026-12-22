import type { Activity, Tx } from '@artzoo/db/astra';
import type { Actor } from '../contract';

// Historical links and their original notices stay readable after publishing was retired.
export async function originWish(tx: Tx, row: Activity) {
  const ref = await tx.wishActivity.findFirst({
    where: {
      ...(row.seriesId ? { activity: { seriesId: row.seriesId, periodNumber: 1 } } : { activityId: row.id }),
      detachedAt: null,
      wish: { deletedAt: null }
    },
    select: { wish: { select: { id: true, title: true } } }
  });
  return ref?.wish;
}

export async function linkedPreview(
  tx: Tx,
  viewer: Actor,
  row: { subjectId: string | null; actorId: string | null; type: string }
) {
  if (!row.subjectId || !row.actorId || row.type !== '心愿' || row.actorId === viewer.id) return null;
  const link = await tx.wishActivity.findFirst({
    where: { wishId: row.subjectId, detachedAt: null, wish: { authorId: row.actorId, deletedAt: null } },
    select: {
      activity: { select: { id: true, canceledAt: true, title: true } },
      wish: { select: { title: true } }
    }
  });
  if (!link) return null;
  return {
    name: '心愿提醒',
    icon: 'calendar' as const,
    text: link.activity.canceledAt ? '相关活动已取消' : '心愿已有相关活动',
    summary: '「' + link.wish.title + '」 · ' + link.activity.title,
    target: 'activity',
    subjectId: link.activity.id
  };
}
