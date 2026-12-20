import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { beijingDateKey, toBeijingPicker } from '@artzoo/domain';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import {
  dataOf,
  login,
  makeAccount,
  member,
  randomPassword,
  randomPhone,
  request
} from '../_shared/astra-api.mjs';
import { phoneKey } from '../../apps/web/server/astra/auth/password.ts';
import { installTestSender } from '../../apps/web/server/astra/auth/sms.ts';
import { fingerprint } from '../../apps/web/server/astra/service.ts';

let db, isolated;
before(async () => {
  isolated = await createAstraDatabase();
  db = isolated.db;
});
after(async () => isolated?.close());

function receiver(t, deliver) {
  const messages = [];
  const restore = installTestSender(async (message) => {
    messages.push(message);
    await deliver?.(message);
  });
  t.after(restore);
  return messages;
}
const post = (path, body, cookie) => request(path, { body, cookie });
const send = (purpose, cookie, phone, token) => post('auth/code', { purpose, phone, token }, cookie);
const changeCode = (account) => send('change', account.cookie);
const resetCode = (phone) => send('reset', undefined, phone);
const update = (body, cookie) => post('auth/change', body, cookie);
const reset = (body) => post('auth/reset', body);
function replacement(code, phone) {
  const password = randomPassword();
  return { code, password, confirmPassword: password, phone, requestId: randomUUID() };
}
async function invitation() {
  const owner = await member(db, { role: 'SUPER_ADMIN' });
  return dataOf(
    await post(
      'management/invitations/create',
      { expires: toBeijingPicker(Date.now() + 86_400_000) },
      owner.cookie
    )
  );
}
const pending = (who) =>
  db.smsCode.findFirstOrThrow({ where: { phoneHash: who.account.phoneHash, consumedAt: null } });
const byId = (record) => db.smsCode.findUniqueOrThrow({ where: { id: record.id } });
async function sent(response) {
  const result = await dataOf(response);
  assert.ok(result.sent === true && Object.keys(result).length === 1, 'send response must not expose a code');
  return result;
}
async function failure(response, status, code) {
  const error = await dataOf(response, status);
  assert.ok(error.code === code, 'unexpected public error code');
  if (status === 429) assert.ok(Number(response.headers.get('retry-after')) > 0, 'missing retry interval');
}
// Move only recent counters backwards in this test file's private database.
// Previously aged samples must stay outside the shorter rolling windows.
function ageRates(seconds) {
  const createdAt = new Date(Date.now() - seconds * 1000);
  return db.rateSample.updateMany({ where: { createdAt: { gt: createdAt } }, data: { createdAt } });
}

test('without an injected delivery service all three purposes fail closed', async () => {
  const user = await member(db);
  const link = await invitation();
  const before = await db.smsCode.count();
  await failure(await changeCode(user), 503, 'SMS_UNAVAILABLE');
  await failure(await resetCode(user.phone), 503, 'SMS_UNAVAILABLE');
  await failure(await send('register', undefined, randomPhone(), link.token), 503, 'SMS_UNAVAILABLE');
  assert.equal(await db.smsCode.count(), before);
});

test('password recovery has the same public response, delay and quota for absent and registered numbers', async (t) => {
  const deliveries = receiver(t);
  const known = await makeAccount(db),
    absent = randomPhone();
  const outcomes = [];
  for (const phone of [known.phone, absent]) {
    const count = await db.rateSample.count();
    const start = performance.now();
    const body = await sent(await resetCode(phone));
    const elapsed = performance.now() - start;
    assert.ok(elapsed >= 1000, 'recovery response returned before one second');
    outcomes.push({ body, charged: (await db.rateSample.count()) - count });
    await failure(await resetCode(phone), 429, 'RATE_LIMITED');
  }
  assert.ok(
    outcomes[0].charged > 2 && JSON.stringify(outcomes[0]) === JSON.stringify(outcomes[1]),
    'distinguishable recovery paths'
  );
  assert.ok(
    deliveries.length === 1 &&
      deliveries[0].phone === '+86' + known.phone &&
      deliveries[0].purpose === 'reset'
  );
  const inactive = await db.smsCode.findFirstOrThrow({ where: { phoneHash: phoneKey('+86' + absent) } });
  assert.ok(inactive.consumedAt !== null && !inactive.codeHash);
  await failure(await reset(replacement(deliveries[0].code, absent)), 400, 'INVALID_CODE');
  assert.ok((await pending(known)).purpose === 'reset');
});

test('a change uses only the current account and cannot accept a code for another recipient or purpose', async (t) => {
  const deliveries = receiver(t);
  const me = await member(db),
    other = await member(db);
  await failure(await send('change'), 401, 'UNAUTHENTICATED');
  await failure(await send('change', me.cookie, other.phone), 400, 'VALIDATION_ERROR');
  assert.equal(deliveries.length, 0);
  await sent(await changeCode(me));
  const message = deliveries[0];
  assert.ok(
    message.phone === '+86' + me.phone && message.purpose === 'change' && /^\d{6}$/.test(message.code)
  );
  const body = replacement(message.code);
  await failure(await update(body), 401, 'UNAUTHENTICATED');
  await failure(await update({ ...body, phone: other.phone }, me.cookie), 400, 'VALIDATION_ERROR');
  await failure(await update(body, other.cookie), 400, 'INVALID_CODE');
  await failure(await reset({ ...body, phone: me.phone }), 400, 'INVALID_CODE');
  await failure(await resetCode(me.phone), 429, 'RATE_LIMITED');
  assert.equal((await pending(me)).attempts, 0);
  assert.equal(await db.smsCode.count({ where: { phoneHash: other.account.phoneHash } }), 0);
});

test('five incorrect attempts commit individually and even the right code then fails', async (t) => {
  const messages = receiver(t);
  const who = await member(db);
  await sent(await changeCode(who));
  const original = await pending(who);
  const code = messages[0].code;
  const wrong = String((Number(code) + 1) % 1000000).padStart(6, '0');
  for (let i = 1; i <= 5; i++) {
    await failure(await update(replacement(wrong), who.cookie), 400, 'INVALID_CODE');
    const saved = await byId(original);
    assert.equal(saved.attempts, i);
    assert.equal(saved.consumedAt !== null, i === 5);
  }
  await failure(await update(replacement(code), who.cookie), 400, 'INVALID_CODE');
  const session = await dataOf(await request('session', { cookie: who.cookie }));
  assert.ok(session.user.id === who.account.id);
});

test('resend invalidates the old challenge and a five-minute expiry cannot be reversed', async (t) => {
  const messages = receiver(t);
  const who = await member(db);
  await sent(await changeCode(who));
  const first = await pending(who);
  assert.equal(first.expiresAt.getTime() - first.createdAt.getTime(), 300_000);
  await failure(await changeCode(who), 429, 'RATE_LIMITED');
  await ageRates(61);
  await sent(await changeCode(who));
  const current = await pending(who);
  assert.ok(messages.length === 2 && first.id !== current.id && (await byId(first)).consumedAt !== null);
  if (messages[0].code !== messages[1].code)
    await failure(await update(replacement(messages[0].code), who.cookie), 400, 'INVALID_CODE');
  const end = Date.now() - 1000;
  await db.smsCode.update({
    where: { id: current.id },
    data: { createdAt: new Date(end - 300_000), expiresAt: new Date(end) }
  });
  await failure(await update(replacement(messages[1].code), who.cookie), 400, 'INVALID_CODE');
});

for (const purpose of ['change', 'reset']) {
  test(
    purpose + ' revokes all devices, changes the password once and persists no credentials in receipts',
    async (t) => {
      const messages = receiver(t);
      const who = await member(db);
      const second = await login(who);
      const changing = purpose === 'change';
      await sent(await (changing ? changeCode(who) : resetCode(who.phone)));
      const code = messages[0].code;
      const record = await pending(who);
      assert.ok(record.codeHash && record.codeHash !== code);
      const body = replacement(code, changing ? undefined : who.phone);
      const submit = (data) => (changing ? update(data, who.cookie) : reset(data));
      await dataOf(await submit({ ...body, confirmPassword: randomPassword() }), 400);
      assert.ok((await byId(record)).consumedAt === null);
      const response = await submit(body);
      assert.ok((await dataOf(response)).changed === true);
      if (changing) {
        assert.ok(response.headers.get('set-cookie')?.includes('Max-Age=0'));
        await failure(await submit(body), 401, 'UNAUTHENTICATED');
      } else {
        assert.ok((await dataOf(await submit(body))).changed === true);
        const altered = randomPassword();
        await dataOf(await submit({ ...body, password: altered, confirmPassword: altered }), 409);
        await failure(await submit({ ...body, requestId: randomUUID() }), 400, 'INVALID_CODE');
      }
      assert.ok((await byId(record)).consumedAt !== null);
      const account = await db.account.findUniqueOrThrow({ where: { id: who.account.id } });
      assert.equal(account.authVersion, who.account.authVersion + 1);
      assert.ok(account.passwordHash !== who.account.passwordHash && account.passwordHash !== body.password);
      assert.equal(await db.session.count({ where: { accountId: account.id, revokedAt: null } }), 0);
      for (const cookie of [who.cookie, second]) {
        const session = await dataOf(await request('session', { cookie }));
        assert.ok(session.user === null && session.interruption === 'expired');
      }
      const rows = await db.requestReceipt.findMany({ where: { requestId: body.requestId } });
      assert.ok(
        rows.length === 1 && rows[0].result.changed === true && Object.keys(rows[0].result).length === 1
      );
      const audit = await db.audit.findMany({ where: { targetId: account.id } });
      const stored = JSON.stringify([rows, audit]);
      assert.ok(
        [who.phone, body.password, who.password, who.cookie, second, JSON.stringify(code)].every(
          (secret) => !stored.includes(secret)
        ),
        'credentials must not be persisted in a receipt or audit'
      );
      await failure(
        await post('auth/login', { phone: who.phone, password: who.password }),
        401,
        'INVALID_CREDENTIALS'
      );
      assert.ok(await login({ phone: who.phone, password: body.password }));
    }
  );
}

test('a failed sender consumes quota and invalidates the reservation without leaking provider data', async (t) => {
  const who = await member(db);
  const known = await makeAccount(db);
  const token = (await invitation()).token;
  const candidate = randomPhone();
  let committed = 0,
    leak = false;
  const messages = receiver(t, async ({ phone, purpose, code }) => {
    const row = await db.smsCode.findFirst({
      where: { phoneHash: phoneKey(phone), purpose, consumedAt: null }
    });
    if (row && !row.codeHash) committed++;
    throw new Error('test-provider-private ' + phone + ' ' + code);
  });
  const original = console.error;
  console.error = (...args) => {
    const text = args.map((value) => String(value) + ' ' + JSON.stringify(value)).join(' ');
    leak ||=
      text.includes('test-provider-private') ||
      messages.some((m) => text.includes(m.phone) || text.includes(m.code));
  };
  try {
    await failure(await changeCode(who), 503, 'SMS_UNAVAILABLE');
    await failure(await send('register', undefined, candidate, token), 503, 'SMS_UNAVAILABLE');
    const start = performance.now();
    await sent(await resetCode(known.phone));
    assert.ok(performance.now() - start >= 1000);
  } finally {
    console.error = original;
  }
  assert.equal(leak, false);
  assert.equal(committed, 3);
  assert.equal(messages.length, 3);
  for (const { phone, purpose } of messages) {
    const row = await db.smsCode.findFirstOrThrow({ where: { phoneHash: phoneKey(phone), purpose } });
    assert.ok(row.consumedAt !== null && !row.codeHash);
  }
  await failure(await update(replacement(messages[0].code), who.cookie), 400, 'INVALID_CODE');
  await failure(await changeCode(who), 429, 'RATE_LIMITED');
  await failure(await resetCode(known.phone), 429, 'RATE_LIMITED');
  await failure(await send('register', undefined, candidate, token), 429, 'RATE_LIMITED');
  assert.equal(messages.length, 3);
});

test('rolling per-number hourly and daily limits include successful resends', async (t) => {
  const messages = receiver(t);
  const who = await member(db);
  async function five() {
    for (let i = 0; i < 5; i++) {
      await sent(await changeCode(who));
      await ageRates(61);
    }
  }
  await five();
  await failure(await changeCode(who), 429, 'RATE_LIMITED');
  assert.equal(messages.length, 5);
  await ageRates(3601);
  await five();
  await ageRates(3601);
  await failure(await changeCode(who), 429, 'RATE_LIMITED');
  assert.equal(messages.length, 10);
  await ageRates(86401);
  await sent(await changeCode(who));
  assert.equal(messages.length, 11);
});

test('the Beijing daily site quota rejects a send without reserving a usable code', async (t) => {
  const messages = receiver(t);
  const who = await member(db);
  const day = beijingDateKey(Date.now());
  const bucket = fingerprint('quota:sms:global:' + day);
  const rows = Array.from({ length: 200 }, () => ({ id: randomUUID(), bucket }));
  await db.rateSample.createMany({ data: rows });
  await failure(await changeCode(who), 503, 'SMS_UNAVAILABLE');
  assert.equal(messages.length, 0);
  assert.equal(await db.smsCode.count({ where: { phoneHash: who.account.phoneHash } }), 0);
});
