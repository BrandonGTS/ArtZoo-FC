import { deskPage, queueStatus } from '../management/desk';
import {
  activeCount,
  ledger,
  ledgerFields,
  ledgerOrder,
  replayScores,
  type Appeal,
  type Prisma,
  type Tx
} from '@artzoo/db/astra';
import { authorize, choice, id, missing, signed, type Actor, type Context, type Registry } from '../contract';
import { calendar } from '../activities/gate';
import { describe } from '../activities/projection';
import { appealInfo, batch, collection, recordInclude, recordView } from './read';

const identity = { select: { name: true, disabledAt: true } } as const;
export const reviewInclude = {
  applicant: { select: { ...identity.select, avatar: true } },
  handler: identity,
  event: { include: recordInclude },
  registration: { include: { activity: { include: activeCount }, attendance: true } }
} as const;
type Case = Prisma.AppealGetPayload<{ include: typeof reviewInclude }>;
type History = Awaited<ReturnType<typeof ledger>>;
function mayReadOthers(actor: Actor) {
  return actor.role === 'ADMIN' || actor.role === 'SUPER_ADMIN';
}
export function mayDecide(row: Appeal, actor: Actor) {
  return (
    mayReadOthers(actor) &&
    row.status === 'PENDING' &&
    row.applicantId !== actor.id &&
    row.originalRecorderId !== actor.id
  );
}

// Approval is a replacement in the timeline, not a flat change to today's
// balance. A new event sorts after earlier events with the same timestamp.
export function estimate(row: Case, history: History, now: Date) {
  if (row.pointsBefore !== null && row.pointsAfter !== null)
    return { points: row.pointsBefore, next: row.pointsAfter };
  const points = replayScores(history, now).points;
  const corrected = history.filter((item) =>
    row.eventId ? item.id !== row.eventId : item.registrationId !== row.registrationId
  );
  if (row.registration) {
    corrected.push({
      id: row.id,
      registrationId: row.registrationId,
      occurredAt: row.registration.activity.endsAt,
      delta: row.requested === 'PRESENT' ? -1 : 2,
      revokedAt: null
    });
    corrected.sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime());
  }
  return { points, next: replayScores(corrected, now).points };
}

function reviewView(row: Case, viewer: Actor, history: History, now: Date) {
  const r = row.registration;
  const record = r
    ? {
        id: r.id,
        seat: r.seatNumber,
        from: row.original,
        requested: row.requested,
        activity: {
          ...describe(r.activity, viewer, r.activity._count.registrations),
          initialRegistration: { scene: 'GAME', seatNumber: r.seatNumber, ...(r.job && { job: r.job }) }
        }
      }
    : row.event
      ? recordView(row.event, viewer, now)
      : missing();
  return {
    id: row.id,
    member: row.applicantId,
    ...(mayReadOthers(viewer) && !row.applicant.disabledAt && { memberAvatar: row.applicant.avatar }),
    memberName: row.applicant.disabledAt ? '已停用成员' : row.applicant.name,
    record,
    appeal: appealInfo(row),
    version: row.version,
    canDecide: mayDecide(row, viewer),
    ...estimate(row, history, now),
    ...(row.handler && { handler: row.handler.disabledAt ? '已停用管理员' : row.handler.name }),
    ...(row.decidedAt && { notifiedAt: row.decidedAt.getTime() })
  };
}
async function review(tx: Tx, ctx: Context) {
  const now = await calendar(tx, ctx);
  const actor = signed(ctx);
  const row = await tx.appeal.findFirst({
    where: { id: id(ctx.query.get('id')), ...(!mayReadOthers(actor) && { applicantId: actor.id }) },
    include: reviewInclude
  });
  if (!row) missing();
  const info = reviewView(row, actor, row.decidedAt ? [] : await ledger(tx, row.applicantId), now);
  if (ctx.query.get('previous') !== '1' || !mayReadOthers(actor)) return info;
  const previous = await tx.appeal.findFirst({
    where: {
      applicantId: row.applicantId,
      registrationId: row.registrationId,
      eventId: row.eventId,
      seq: { lt: row.seq }
    },
    orderBy: { seq: 'desc' }
  });
  return previous ? { ...info, earlier: appealInfo(previous) } : info;
}
async function reviews(tx: Tx, ctx: Context) {
  const now = await calendar(tx, ctx);
  const scope = choice(ctx.query.get('scope'), ['mine', 'admin'] as const, 'scope');
  const actor = signed(ctx);
  if (scope === 'admin') authorize(ctx, 'admin');
  let section;
  if (scope === 'admin' && (ctx.query.has('page') || ctx.query.has('status'))) {
    const done = queueStatus(ctx);
    const waiting = await tx.appeal.count({ where: { status: 'PENDING' } });
    const handled = await tx.appeal.count({ where: { status: { not: 'PENDING' } } });
    section = { done, waiting, handled, ...deskPage(ctx, done ? handled : waiting) };
  }
  const rows = await tx.appeal.findMany({
    where: section
      ? { status: section.done ? { not: 'PENDING' } : 'PENDING' }
      : scope === 'admin'
        ? {}
        : { applicantId: actor.id },
    ...(section ? { ...section.range, orderBy: { seq: 'desc' as const } } : batch(ctx)),
    include: reviewInclude
  });
  const page = rows.slice(0, 50);
  const ids = Array.from(new Set(page.filter((r) => !r.decidedAt).map((r) => r.applicantId)));
  const histories = new Map<string, History>();
  if (ids.length) {
    const events = await tx.scoreEvent.findMany({
      where: { accountId: { in: ids } },
      select: { ...ledgerFields, accountId: true },
      orderBy: ledgerOrder
    });
    for (const { accountId, ...event } of events) {
      const items = histories.get(accountId) ?? [];
      items.push(event);
      histories.set(accountId, items);
    }
  }
  const items = page.map((row) => reviewView(row, actor, histories.get(row.applicantId) ?? [], now));
  return section
    ? { items, waiting: section.waiting, handled: section.handled, page: section.page }
    : collection(items, rows.length > 50);
}

export const reviewReads: Registry = {
  'scores/reviews': { access: 'user', run: reviews },
  'scores/review': { access: 'user', run: review }
};
