import { type Account, type Prisma, type Tx } from '@artzoo/db/astra';
import { fingerprint } from '../service';

const person = { select: { id: true, name: true } } as const;
const relations = {
  creator: person,
  series: { select: { confirmedAt: true } },
  registrations: {
    where: { endedAt: null },
    orderBy: { id: 'asc' as const },
    select: {
      id: true,
      accountId: true,
      account: person,
      version: true,
      seatNumber: true,
      attendance: { select: { status: true, version: true, settledAt: true } }
    }
  }
} as const;
type Event = Prisma.ActivityGetPayload<{ include: typeof relations }>;
export type EventRegistration = Event['registrations'][number];
export function unsettledAbsence(record: EventRegistration) {
  return record.attendance?.status === 'ABSENT' && !record.attendance.settledAt;
}
export function affectedRegistrations(row: Event, targetId: string) {
  return row.creatorId === targetId
    ? row.registrations
    : row.registrations.filter((r) => r.accountId === targetId);
}
function item(row: Event, targetId: string, now: Date) {
  const hosted = row.creatorId === targetId;
  const affected = affectedRegistrations(row, targetId);
  const people = hosted
    ? affected.filter((r) => r.accountId !== targetId).map((r) => r.account)
    : [row.creator];
  const seatNumber = hosted ? null : affected[0]?.seatNumber;
  return {
    id: row.id,
    title: row.title,
    startsAt: row.startsAt.toISOString(),
    endsAt: row.endsAt.toISOString(),
    scene: row.kind === 'offline' ? 'OFFLINE' : 'GAME',
    ...(row.periodNumber && { periodNumber: row.periodNumber }),
    formed: !!row.series?.confirmedAt,
    started: row.startsAt <= now,
    ...(seatNumber && { seatNumber }),
    people,
    reversed: affected.filter(unsettledAbsence).length * 2
  };
}
type Target = Pick<Account, 'id' | 'version' | 'disabledAt' | 'authVersion'>;
// Called with the target account and activity calendar locked. Only the
// fingerprint binds internal session hashes, versions and attendance ids.
// No cookie or internal registration record is copied to the preview or audit.
export async function impact(tx: Tx, target: Target, actorId: string, now: Date) {
  const { id, version, authVersion } = target;
  const disabled = !!target.disabledAt;
  const sessions = disabled
    ? []
    : await tx.session.findMany({
        where: { accountId: id, authVersion, revokedAt: null, expiresAt: { gt: new Date() } },
        select: { tokenHash: true },
        orderBy: { tokenHash: 'asc' }
      });
  const rows = disabled
    ? []
    : await tx.activity.findMany({
        where: {
          endsAt: { gt: now },
          canceledAt: null,
          OR: [{ creatorId: id }, { registrations: { some: { accountId: id, endedAt: null } } }]
        },
        include: relations,
        orderBy: [{ startsAt: 'asc' }, { id: 'asc' }]
      });
  const hosted: ReturnType<typeof item>[] = [];
  const joined: ReturnType<typeof item>[] = [];
  const recipients = new Set<string>();
  for (const row of rows) {
    const detail = item(row, id, now);
    (row.creatorId === id ? hosted : joined).push(detail);
    for (const person of detail.people) recipients.add(person.id);
  }
  const bindings = disabled
    ? []
    : await tx.qqBinding.findMany({
        where: { accountId: id, revokedAt: null },
        select: { id: true, version: true },
        orderBy: { id: 'asc' }
      });
  const codes = disabled
    ? []
    : await tx.qqCode.findMany({
        where: {
          accountId: id,
          usedAt: null,
          canceledAt: null,
          expiresAt: { gt: now },
          sessionHash: { in: sessions.map((s) => s.tokenHash) }
        },
        select: { id: true },
        orderBy: { id: 'asc' }
      });
  const data = {
    ...(bindings.length ? { qqBindings: bindings.length } : {}),
    ...(codes.length ? { qqCodes: codes.length } : {}),
    id,
    version,
    disabled,
    sessions: sessions.length,
    hosted,
    joined,
    affected: recipients.size
  };
  const facts = rows.map((row) => [
    row.id,
    row.rosterVersion,
    row.scheduleVersion,
    row.registrationClosesAt <= now,
    row.registrations.map((r) => [r.id, r.version, r.accountId, r.seatNumber, r.attendance?.version])
  ]);
  const signature = fingerprint(
    'lifecycle:' + JSON.stringify([actorId, data, facts, sessions, authVersion, bindings, codes])
  );
  return { rows, data, signature };
}
export type Impact = Awaited<ReturnType<typeof impact>>;
