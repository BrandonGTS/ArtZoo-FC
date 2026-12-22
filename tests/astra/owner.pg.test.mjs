import assert from 'node:assert/strict';
import { randomBytes, randomInt } from 'node:crypto';
import test from 'node:test';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import { accountData, matches } from '../../apps/web/server/astra/auth/password.ts';
import { checkOwnerSetup, initializeOwner } from '../../apps/web/server/astra/owner/service.ts';

process.env.ARTZOO_DEPLOYMENT_ENV = 'local';
process.env.ARTZOO_PUBLIC_ORIGIN = 'http://127.0.0.1:3414';
process.env.ASTRA_SIGNING_KEY = randomBytes(32).toString('hex');
process.env.ASTRA_PHONE_KEY = randomBytes(32).toString('hex');

function registration(membership = 'MEMBER') {
  const password = randomBytes(12).toString('hex');
  return {
    phone: '13' + randomInt(1e9).toString().padStart(9, '0'),
    password,
    confirmPassword: password,
    name: '验证' + randomBytes(6).toString('hex'),
    location: ['陆行鸟', '拉诺西亚'],
    membership
  };
}

async function isolated(run) {
  const database = await createAstraDatabase();
  try {
    await run(database);
  } finally {
    await database.close();
  }
}

test('only one simultaneous initialization succeeds, with one audit and no active session', () =>
  isolated(async ({ db }) => {
    await checkOwnerSetup();
    const first = registration();
    const inputs = [first, first, registration(), registration()];
    const attempts = await Promise.allSettled(inputs.map(initializeOwner));
    const winner = attempts.findIndex((item) => item.status === 'fulfilled');
    assert.ok(winner >= 0);
    for (const [index, item] of attempts.entries())
      if (index !== winner) assert.ok(item.status === 'rejected' && item.reason.code === 'CONFLICT');
    const chosen = inputs[winner];
    const { accountId } = attempts[winner].value;
    assert.equal(await db.account.count(), 1);
    const row = await db.account.findUniqueOrThrow({ where: { id: accountId } });
    assert.ok(row.role === 'SUPER_ADMIN' && row.membership === 'MEMBER' && row.name === chosen.name);
    assert.ok(row.region === chosen.location[0] && row.world === chosen.location[1]);
    assert.ok(row.phoneTail === chosen.phone.slice(-4) && !row.phoneCipher.includes(chosen.phone));
    assert.ok(row.passwordHash !== chosen.password && (await matches(chosen.password, row.passwordHash)));
    assert.equal(await db.session.count(), 0);
    const audits = await db.audit.findMany({
      select: { actorId: true, targetId: true, action: true, reason: true }
    });
    assert.equal(audits.length, 1);
    const [audit] = audits;
    assert.ok(audit.actorId === accountId && audit.targetId === accountId);
    assert.equal(audit.action, 'OWNER_INITIALIZED');
    assert.equal(audit.reason, '本机首次初始化');
    await assert.rejects(checkOwnerSetup, { code: 'CONFLICT' });
    await assert.rejects(() => initializeOwner(registration()), { code: 'CONFLICT' });
    assert.equal(await db.audit.count(), 1);
  }));

test('an ordinary account prevents setup even for another phone, without elevation or replacement', () =>
  isolated(async ({ db }) => {
    const existing = registration('FRIEND');
    const { id } = await db.account.create({ data: await accountData(existing), select: { id: true } });
    await assert.rejects(checkOwnerSetup, { code: 'CONFLICT' });
    for (const input of [registration(), { ...registration(), phone: existing.phone }])
      await assert.rejects(() => initializeOwner(input), { code: 'CONFLICT' });
    const saved = await db.account.findUniqueOrThrow({ where: { id } });
    assert.ok(saved.role === 'NONE' && saved.membership === 'FRIEND' && saved.name === existing.name);
    assert.ok(await matches(existing.password, saved.passwordHash));
    assert.equal(await db.account.count(), 1);
    assert.equal(await db.audit.count(), 0);
  }));

test('invalid input, unavailable readiness marker and a rejected audit leave no owner', () =>
  isolated(async ({ db, pool }) => {
    const input = registration();
    for (const patch of [
      { membership: 'FRIEND' },
      { membership: 'SUPER_ADMIN' },
      { location: ['陆行鸟', '延夏'] },
      { confirmPassword: 'mismatch' }
    ])
      await assert.rejects(() => initializeOwner({ ...input, ...patch }), { code: 'VALIDATION_ERROR' });
    // A sequence survives rollback and proves it was the audit write that failed.
    await pool.query(`CREATE SEQUENCE owner_audit_attempt;
      ALTER TABLE "Audit" ADD CONSTRAINT "deny_owner_test" CHECK (nextval('owner_audit_attempt') < 0)`);
    await assert.rejects(() => initializeOwner(input));
    assert.equal((await pool.query('SELECT is_called FROM owner_audit_attempt')).rows[0].is_called, true);
    assert.equal(await db.account.count(), 0);
    assert.equal(await db.audit.count(), 0);
    await db.astraSystem.delete({ where: { marker: 'astra' } });
    await assert.rejects(checkOwnerSetup, { code: 'SERVICE_UNAVAILABLE' });
    await assert.rejects(() => initializeOwner(input), { code: 'SERVICE_UNAVAILABLE' });
    assert.equal(await db.account.count(), 0);
  }));
