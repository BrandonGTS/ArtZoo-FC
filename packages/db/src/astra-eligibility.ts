import type { Account, Tx } from './astra-client.js';

// Identity writers take the account lock first, then this lock. Timed draws
// read under the same barrier without trying to acquire each account lock.
export const eligibilityKey = 'eligibility-timeline';
type Status = Pick<Account, 'membership' | 'disabledAt' | 'version'>;
export async function recordEligibility(tx: Tx, accountId: string, before: Status, after: Status, at: Date) {
  if (before.membership === after.membership && !!before.disabledAt === !!after.disabledAt) return;
  await tx.accountTransition.create({
    data: {
      accountId,
      at,
      version: after.version,
      beforeMembership: before.membership,
      membership: after.membership,
      wasDisabled: !!before.disabledAt,
      disabled: !!after.disabledAt
    }
  });
}
