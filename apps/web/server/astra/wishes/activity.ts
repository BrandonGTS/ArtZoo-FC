import { lock, type Activity, type Tx } from '@artzoo/db/astra';
import {
  assertVersion,
  conflict,
  forbidden,
  id,
  integer,
  missing,
  signed,
  type Actor,
  type Context
} from '../contract';
import { notifyAll, type EventNotice } from '../messages/deliver';

// All callers take the calendar lock before claiming a wish. Interest changes
// serialize on this same wish id, even if the actor has another session open.
export async function claimWish(tx: Tx, ctx: Context) {
  const { wishId, wishVersion } = ctx.body;
  if (wishId === undefined && wishVersion === undefined) return;
  const key = id(wishId, 'wishId');
  const expected = integer(wishVersion, 'wishVersion', 1, 2147483647);
  await lock(tx, 'wish:' + key);
  const row = await tx.wish.findUnique({
    where: { id: key },
    select: { authorId: true, version: true, deletedAt: true, link: { select: { activityId: true } } }
  });
  if (!row || row.deletedAt) missing();
  if (signed(ctx).id !== row.authorId) forbidden();
  if (row.link) conflict('这张心愿已有相关活动。');
  assertVersion(expected, row.version);
  await lock(tx, 'wish-board');
  return key;
}

export function linkedNotice(
  wishId: string,
  actorId: string,
  recipientId: string,
  createdAt: Date
): EventNotice {
  return {
    recipientId,
    actorId,
    createdAt,
    eventKey: 'wish-activity:' + wishId,
    source: 'wish-activity',
    subjectId: wishId,
    type: '心愿'
  };
}

export async function bindWish(tx: Tx, ctx: Context, wishId: string, activityId: string) {
  const now = ctx.now;
  await tx.wishActivity.create({ data: { wishId, activityId, createdAt: now } });
  const { version, authorId } = await tx.wish.update({
    where: { id: wishId },
    data: { version: { increment: 1 } },
    select: { version: true, authorId: true }
  });
  const audience = await tx.wishInterest.findMany({
    where: { wishId, account: { disabledAt: null } },
    select: { accountId: true }
  });
  await notifyAll(
    tx,
    audience.map((r) => linkedNotice(wishId, authorId, r.accountId, now))
  );
  return { wishId, wishVersion: version };
}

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
