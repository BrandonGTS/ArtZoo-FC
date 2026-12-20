import type { Lottery, Prisma, Tx } from './astra-client.js';

const eligibility = {
  id: true,
  createdAt: true,
  version: true,
  membership: true,
  disabledAt: true,
  eligibilityUpdates: true,
  origin: true,
  transitions: { orderBy: [{ at: 'asc' }, { seq: 'asc' }] }
} as const satisfies Prisma.AccountSelect;
type Identity = Prisma.AccountGetPayload<{ select: typeof eligibility }>;
type Enrolled = { accountId: string; joinedAt: Date; count: number | null };
function incomplete(): never {
  throw new Error('LOTTERY_ELIGIBILITY_INCOMPLETE');
}

// Check the whole chain, including changes after the scheduled instant. An
// unlogged change followed by a reversal is detected by the independent count.
function membershipAt(person: Identity, cutoff: Date) {
  const { origin, transitions } = person;
  if (
    !origin ||
    origin.createdAt.getTime() !== person.createdAt.getTime() ||
    transitions.length !== person.eligibilityUpdates
  )
    incomplete();
  let { membership, disabled } = origin;
  let atCutoff = disabled ? null : membership;
  let version = 0,
    seq = 0n;
  for (const change of transitions) {
    if (
      change.beforeMembership !== membership ||
      change.wasDisabled !== disabled ||
      change.at < origin.createdAt ||
      change.seq <= seq ||
      change.version <= version ||
      change.version > person.version
    )
      incomplete();
    ({ membership, disabled, version, seq } = change);
    if (change.at <= cutoff) atCutoff = disabled ? null : membership;
  }
  if (membership !== person.membership || disabled !== !!person.disabledAt) incomplete();
  return atCutoff;
}
async function candidates(tx: Tx, lottery: Lottery): Promise<Enrolled[]> {
  const { id: lotteryId, month, minDays, drawAt, createdAt } = lottery;
  if (!month || !minDays) {
    const entries = await tx.lotteryEntry.findMany({
      where: { lotteryId, joinedAt: { lt: drawAt }, OR: [{ leftAt: null }, { leftAt: { gte: drawAt } }] },
      orderBy: { accountId: 'asc' },
      select: { accountId: true, joinedAt: true }
    });
    return entries.map((row) => ({ ...row, count: null }));
  }
  const withdrawn = await tx.lotteryEntry.findMany({
    where: { lotteryId, leftAt: { lt: drawAt } },
    select: { accountId: true }
  });
  const excluded = new Set(withdrawn.map((x) => x.accountId));
  const checkins = await tx.checkin.findMany({
    where: { day: { gte: month + '-01', lte: month + '-31' }, at: { lt: drawAt } },
    orderBy: [{ accountId: 'asc' }, { at: 'asc' }],
    select: { at: true, accountId: true }
  });
  const byAccount = new Map<string, Date[]>();
  for (const { accountId, at } of checkins) {
    if (excluded.has(accountId)) continue;
    const entries = byAccount.get(accountId) ?? [];
    entries.push(at);
    byAccount.set(accountId, entries);
  }
  const people: Enrolled[] = [];
  for (const [accountId, days] of byAccount) {
    const achieved = days[minDays - 1];
    if (achieved)
      people.push({
        accountId,
        count: days.length,
        joinedAt: new Date(Math.max(achieved.getTime(), createdAt.getTime()))
      });
  }
  return people;
}
export async function drawRoster(tx: Tx, lottery: Lottery) {
  const enrolled = await candidates(tx, lottery);
  const eligible: (Enrolled & { membership: Identity['membership'] })[] = [];
  for (let index = 0; index < enrolled.length; index += 500) {
    const chunk = enrolled.slice(index, index + 500);
    const people = await tx.account.findMany({
      where: { id: { in: chunk.map((e) => e.accountId) } },
      select: eligibility
    });
    const byId = new Map(people.map((p) => [p.id, p]));
    for (const entry of chunk) {
      const person = byId.get(entry.accountId);
      if (!person) incomplete();
      if (person.createdAt >= lottery.drawAt) continue;
      const membership = membershipAt(person, lottery.drawAt);
      if (!membership || (lottery.audience === 'MEMBER' && membership !== 'MEMBER')) continue;
      eligible.push({ ...entry, membership });
    }
  }
  return eligible;
}
