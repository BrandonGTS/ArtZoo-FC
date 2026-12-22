import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { runMaintenance } from '../../apps/worker/src/maintenance.ts';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import { member } from '../_shared/astra-api.mjs';

test('two sweeps only purge sessions and challenges past the retention window', async (t) => {
  const isolated = await createAstraDatabase();
  t.after(() => isolated.close());
  const { db } = isolated;
  const { account } = await member(db);
  const day = 86400000;
  const ago = (n) => new Date(Date.now() - n * day);
  const random = () => randomBytes(32).toString('hex');
  for (const n of [8, 6]) {
    for (const stale of [true, false]) {
      const times = { createdAt: ago(10), expiresAt: ago(stale ? n : -8) };
      await db.session.create({
        data: {
          ...times,
          tokenHash: random(),
          authVersion: 1,
          accountId: account.id,
          revokedAt: stale ? null : ago(n)
        }
      });
      await db.smsCode.create({
        data: {
          ...times,
          phoneHash: account.phoneHash,
          codeHash: random(),
          purpose: 'reset',
          consumedAt: stale ? null : ago(n)
        }
      });
    }
  }
  const clean = () => runMaintenance(db, new AbortController().signal);
  assert.deepEqual(await Promise.all([clean(), clean()]), [[], []]);
  assert.equal(await db.session.count(), 3);
  assert.equal(await db.smsCode.count(), 2);
  assert.equal(await db.account.count(), 1);
});
