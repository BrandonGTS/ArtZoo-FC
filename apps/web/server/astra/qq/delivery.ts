import { calendarKey, lock, qqKey, recoverQq, type QqGroup, type Tx } from '@artzoo/db/astra';
import { choice, conflict, forbidden, id, integer, missing, reject, type Input } from '../contract';
import { nativeMessage, only } from './commands';
import { messageHash } from './booking';
import { noticeTitle, renderQq } from './templates';

const minute = 60000;
const lease = (now: Date) => new Date(now.getTime() + 30000);

async function claim(tx: Tx, group: QqGroup, now: Date, clientId: string) {
  const groupId = group.id;
  await recoverQq(tx, now, groupId);
  const next = await tx.qqDelivery.findFirst({
    where: {
      groupId,
      generation: group.generation,
      state: 'PENDING',
      dueAt: { lte: now },
      expiresAt: { gt: now }
    },
    orderBy: [{ dueAt: 'asc' }, { kind: 'asc' }, { id: 'asc' }],
    select: { id: true, fence: true }
  });
  if (!next) return { item: null };
  const leaseUntil = lease(now);
  const item = { id: next.id, fence: next.fence + 1, leaseUntil: leaseUntil.getTime() };
  await tx.qqDelivery.update({
    where: { id: next.id, state: 'PENDING' },
    data: { clientId, fence: item.fence, leaseUntil, state: 'CLAIMED' }
  });
  return { item };
}

type Ticket = { id: string; clientId: string; fence: number };
async function begin(tx: Tx, group: QqGroup, now: Date, ticket: Ticket) {
  const groupId = group.id;
  const job = await tx.qqDelivery.findFirst({
    where: {
      ...ticket,
      groupId,
      generation: group.generation,
      state: 'CLAIMED',
      dueAt: { lte: now },
      expiresAt: { gt: now },
      leaseUntil: { gt: now }
    },
    include: {
      listing: {
        select: {
          code: true,
          activity: {
            select: {
              title: true,
              periodNumber: true,
              cancelCause: true,
              startsAt: true,
              registrationClosesAt: true,
              kind: true,
              composition: true,
              canceledAt: true,
              scheduleVersion: true,
              series: { select: { confirmedAt: true } }
            }
          }
        }
      }
    }
  });
  if (!job) conflict('领取凭据已过期或已处理。');
  const row = job.listing.activity;
  if (row.scheduleVersion !== job.scheduleVersion || !!row.canceledAt !== (job.kind === 'CANCELED'))
    conflict('活动状态已变化。');
  for (const [window, maximum] of [
    [minute, 3],
    [1440 * minute, 100]
  ] as const) {
    const count = await tx.qqDelivery.count({
      where: {
        groupId,
        startedAt: { gt: new Date(now.getTime() - window) }
      }
    });
    if (count >= maximum) reject('RATE_LIMITED', '本群通知已达到限额。', 429);
  }
  const text = renderQq(
    job.kind,
    {
      title: noticeTitle(job.kind, row),
      startsAt: row.startsAt,
      registrationClosesAt: row.registrationClosesAt,
      kind: row.kind,
      composition: row.composition
    },
    job.listing.code,
    now,
    !!row.series?.confirmedAt
  );
  const leaseUntil = lease(now);
  await tx.qqDelivery.update({
    where: { ...ticket, state: 'CLAIMED' },
    data: { state: 'DISPATCHING', startedAt: now, leaseUntil }
  });
  return { id: job.id, fence: job.fence, text, leaseUntil: leaseUntil.getTime() };
}

// Receipts may arrive after transport timeouts or administrative shutdown.
// A known result or human resolution can never be replaced by a new claim.
async function ack(tx: Tx, groupId: string, now: Date, ticket: Ticket, body: Input) {
  const outcome = choice(body.outcome, ['SENT', 'UNKNOWN', 'FAILED'] as const, 'outcome');
  if ((outcome === 'SENT') !== 'messageId' in body) reject('VALIDATION_ERROR', '请核对消息回执。');
  const hash = outcome === 'SENT' ? messageHash(groupId, nativeMessage(body.messageId)) : null;
  const row = await tx.qqDelivery.findFirst({ where: { ...ticket, groupId } });
  if (!row) conflict('投递凭据无效。');
  const result = { id: row.id, outcome };
  if (row.ack === outcome && row.messageHash === hash) return result;
  if (row.ack || row.resolvedAt || (row.state !== 'DISPATCHING' && row.state !== 'UNKNOWN'))
    conflict('该投递无法接收此结果。');
  if (
    hash &&
    (await tx.qqDelivery.findUnique({
      where: { groupId_messageHash: { groupId, messageHash: hash } },
      select: { id: true }
    }))
  )
    conflict('此消息回执已登记。');
  await tx.qqDelivery.update({
    where: { ...ticket, state: row.state },
    data: { state: outcome, ack: outcome, messageHash: hash, leaseUntil: null, finishedAt: now }
  });
  return result;
}

export async function delivery(tx: Tx, path: string, scope: string, body: Input, clock: () => Date) {
  const claiming = path === 'deliveries/claim',
    reporting = path === 'deliveries/ack';
  only(body, [
    'clientId',
    ...(claiming ? [] : ['id', 'fence']),
    ...(reporting ? ['outcome', 'messageId'] : [])
  ]);
  const clientId = id(body.clientId, 'clientId');
  if (!reporting) await lock(tx, calendarKey);
  await lock(tx, qqKey);
  const group = await tx.qqGroup.findUnique({ where: { scope } });
  if (!group) missing();
  if (!reporting && (!group.enabled || !group.notify)) forbidden();
  const now = clock();
  if (claiming) return claim(tx, group, now, clientId);
  const ticket = { clientId, id: id(body.id), fence: integer(body.fence, 'fence', 1, 2147483647) };
  return reporting ? ack(tx, group.id, now, ticket, body) : begin(tx, group, now, ticket);
}
