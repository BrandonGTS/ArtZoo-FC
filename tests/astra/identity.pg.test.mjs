import assert from 'node:assert/strict';
import { createHook } from 'node:async_hooks';
import { createHash, randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import {
  appOrigin,
  cookieOf,
  makeAccount,
  randomPassword,
  randomPhone,
  request
} from '../_shared/astra-api.mjs';
import { authentication } from '../../apps/web/server/astra/auth/service.ts';

let isolated, db;
before(async () => {
  isolated = await createAstraDatabase();
  db = isolated.db;
});
after(async () => isolated?.close());

// Prisma can include parameters in exceptions. Never attach the account or cookie to a failure.
async function person(options) {
  try {
    return await makeAccount(db, options);
  } catch {
    assert.fail('Could not create the isolated identity fixture');
  }
}
const credentials = ({ phone, password }) => ({ phone, password });
const duration = 30 * 86400;
async function result(response, status = 200, code) {
  assert.equal(response.status, status);
  assert.ok(
    response.headers.get('cache-control')?.includes('no-store'),
    'private responses must not be cached'
  );
  const payload = await response.json().catch(() => assert.fail('Expected a JSON response'));
  assert.ok(payload.ok === (status === 200), 'invalid response envelope');
  if (code) assert.ok(payload.error?.code === code, 'unexpected API error code');
  return payload.ok ? payload.data : payload.error;
}
function checkUser(user, account) {
  assert.ok(user?.id === account.id && user.name === account.name, 'incorrect session owner');
  assert.ok(user.role === account.role && user.version === account.version, 'stale authority');
  assert.ok(
    user.membership === (account.membership === 'MEMBER' ? '正式成员' : '其他亲友'),
    'wrong membership'
  );
  assert.ok(user.phoneTail === account.phoneTail, 'invalid masked phone');
  assert.ok(
    !Object.keys(user).some((key) => /password|credential|token|hash|cipher|^phone$|authVersion/i.test(key)),
    'private field in public identity'
  );
}
function checkCookie(response, secure, clearing = false) {
  const [pair, ...parts] = (response.headers.get('set-cookie') ?? '').split(/;\s*/);
  const expected = (secure ? '__Host-' : '') + 'astra-session=';
  assert.ok(pair.startsWith(expected), 'unexpected cookie namespace');
  const value = pair.slice(expected.length);
  assert.ok(clearing ? value === '' : /^[A-Za-z0-9_-]{43}$/.test(value), 'invalid token shape');
  assert.ok(parts.includes('HttpOnly') && parts.includes('SameSite=Lax') && parts.includes('Path=/'));
  assert.ok(parts.includes('Max-Age=' + (clearing ? 0 : duration)), 'unexpected cookie lifetime');
  assert.equal(parts.includes('Secure'), secure);
  assert.ok(!parts.some((value) => /^domain=/i.test(value)), 'session cookie must be host-only');
}
async function signIn(fixture, secure = false) {
  const response = await request('auth/login', { body: credentials(fixture) });
  const data = await result(response);
  checkUser(data.user, fixture.account);
  checkCookie(response, secure);
  const cookie = cookieOf(response);
  const token = cookie.split('=')[1];
  const body = JSON.stringify(data);
  assert.ok(
    [
      fixture.phone,
      fixture.password,
      fixture.account.passwordHash,
      fixture.account.phoneHash,
      fixture.account.phoneCipher,
      token
    ].every((secret) => !body.includes(secret)),
    'secret in login response'
  );
  return cookie;
}
async function current(cookie, query) {
  return result(await request('session', { cookie, query }));
}
async function unauthenticated(cookie, interruption) {
  const response = await request('session', { cookie });
  const data = await result(response);
  assert.ok(data.user === null && data.interruption === interruption, 'expected anonymous session state');
  if (interruption) checkCookie(response, false, true);
  await result(await probe('user', cookie), 401, 'UNAUTHENTICATED');
}

const forged = {
  view: randomUUID(),
  actorId: randomUUID(),
  role: 'SUPER_ADMIN',
  membership: 'MEMBER',
  signed: '1',
  preview: 'owner',
  demo: '1'
};
function probe(access, cookie) {
  return request('identity/check', {
    cookie,
    query: forged,
    body: forged,
    registry: {
      'identity/check': {
        access,
        write: true,
        receipt: false,
        async run(_tx, ctx) {
          return { id: ctx.actor?.id ?? null };
        }
      }
    }
  });
}

test('anonymous callers cannot become any signed identity through query or body fields', async () => {
  assert.ok((await current(undefined, forged)).user === null);
  assert.ok((await result(await probe('public'))).id === null);
  for (const access of ['user', 'member', 'admin', 'owner']) {
    await result(await probe(access), 401, 'UNAUTHENTICATED');
  }
  await result(await request('auth/login', { body: {}, origin: 'https://other.invalid' }), 403, 'FORBIDDEN');
});

for (const [membership, role] of [
  ['FRIEND', 'NONE'],
  ['MEMBER', 'NONE'],
  ['MEMBER', 'ADMIN'],
  ['MEMBER', 'SUPER_ADMIN']
]) {
  test('server checks the permissions of ' + membership + ' / ' + role, async () => {
    const fixture = await person({ membership, role });
    const cookie = await signIn(fixture);
    checkUser((await current(cookie, forged)).user, fixture.account);
    const rights = {
      public: true,
      user: true,
      member: membership === 'MEMBER',
      admin: role !== 'NONE',
      owner: role === 'SUPER_ADMIN'
    };
    for (const [access, allowed] of Object.entries(rights)) {
      const response = await probe(access, cookie);
      if (allowed)
        assert.ok(
          (await result(response)).id === fixture.account.id,
          'actor cannot be supplied by the caller'
        );
      else await result(response, 403, 'FORBIDDEN');
    }
  });
}

test('the database rejects either management role on a friend, including a disabled account', async () => {
  for (const disabledAt of [null, new Date()]) {
    const { account } = await person({ membership: 'FRIEND', disabledAt });
    for (const role of ['ADMIN', 'SUPER_ADMIN'])
      await assert.rejects(
        isolated.pool.query('UPDATE "Account" SET "role"=$2 WHERE "id"=$1', [account.id, role]),
        (error) => error.code === '23514' && error.constraint === 'Account_admin_member'
      );
    const saved = await db.account.findUniqueOrThrow({ where: { id: account.id } });
    assert.ok(saved.membership === 'FRIEND' && saved.role === 'NONE' && saved.version === account.version);
  }
});

test('two devices have separate fixed 30-day sessions and only the current cookie is revoked', async () => {
  const fixture = await person();
  const where = { accountId: fixture.account.id };
  const receipts = await db.requestReceipt.count();
  const first = await signIn(fixture);
  const second = await signIn(fixture);
  assert.ok(first !== second, 'login must issue a fresh token');
  const saved = await db.session.findMany({ where });
  assert.equal(saved.length, 2);
  for (const cookie of [first, second]) {
    const hash = createHash('sha256').update(cookie.split('=')[1]).digest('hex');
    const row = saved.find((s) => s.tokenHash === hash);
    assert.ok(
      !!row && row.authVersion === fixture.account.authVersion && !row.revokedAt,
      'missing digest-only session'
    );
    assert.equal(row.expiresAt.getTime() - row.createdAt.getTime(), duration * 1000);
  }
  checkUser((await current(first)).user, fixture.account);
  const afterRead = await db.session.findMany({ where });
  assert.ok(
    saved.every((s) =>
      afterRead.some((t) => t.tokenHash === s.tokenHash && t.expiresAt.getTime() === s.expiresAt.getTime())
    ),
    'reading must not extend session expiration'
  );
  const denied = await request('auth/logout', { cookie: first, body: {}, origin: 'https://other.invalid' });
  await result(denied, 403, 'FORBIDDEN');
  checkUser((await current(first)).user, fixture.account);
  const exit = await request('auth/logout', { cookie: first, body: {} });
  await result(exit);
  checkCookie(exit, false, true);
  await unauthenticated(first, 'expired');
  checkUser((await current(second)).user, fixture.account);
  assert.equal(await db.session.count({ where: { ...where, revokedAt: null } }), 1);
  assert.equal(await db.requestReceipt.count(), receipts, 'authentication cannot use replayable receipts');
});

test('a different account requires logout and cannot inherit the previous profile or admin rights', async () => {
  const first = await person({ role: 'ADMIN' });
  const second = await person({ membership: 'FRIEND' });
  const a = await signIn(first);
  const refused = await request('auth/login', { cookie: a, body: credentials(second) });
  await result(refused, 409, 'ALREADY_SIGNED_IN');
  assert.ok(!refused.headers.has('set-cookie'));
  checkUser((await current(a)).user, first.account);
  await result(await request('auth/logout', { cookie: a, body: { accountId: second.account.id } }));
  const b = await signIn(second);
  const data = await current(b, { ...forged, view: first.account.id });
  checkUser(data.user, second.account);
  assert.ok(!JSON.stringify(data).includes(first.account.id), 'previous identity appeared after switching');
  await result(await probe('admin', b), 403, 'FORBIDDEN');
  await unauthenticated(a, 'expired');
  for (const cookie of [
    b.replace(/^astra-session=/, 'artzoo-session='),
    b + '; ' + b,
    'astra-session=invalid'
  ]) {
    await unauthenticated(cookie);
  }
});

test('expiry, revocation and password-version changes invalidate existing private access', async () => {
  const fixture = await person();
  const where = { accountId: fixture.account.id, revokedAt: null };
  const old = await signIn(fixture);
  const end = Date.now() - 1000;
  await db.session.updateMany({
    where,
    data: { createdAt: new Date(end - duration * 1000), expiresAt: new Date(end) }
  });
  await unauthenticated(old, 'expired');
  const revoked = await signIn(fixture);
  await db.session.updateMany({ where, data: { revokedAt: new Date() } });
  await unauthenticated(revoked, 'expired');
  const currentDevice = await signIn(fixture);
  await db.account.update({ where: { id: fixture.account.id }, data: { authVersion: { increment: 1 } } });
  await unauthenticated(currentDevice, 'expired');
  const renewed = await signIn(fixture);
  checkUser((await current(renewed)).user, fixture.account);
  await unauthenticated(currentDevice, 'expired');
});

test('disabled accounts lose existing access and cannot sign in even with the right password', async () => {
  const fixture = await person({ role: 'ADMIN' });
  const cookie = await signIn(fixture);
  await db.account.update({ where: { id: fixture.account.id }, data: { disabledAt: new Date() } });
  await unauthenticated(cookie, 'disabled');
  const login = await request('auth/login', { body: credentials(fixture) });
  await result(login, 403, 'ACCOUNT_DISABLED');
  assert.ok(!login.headers.has('set-cookie'));
  assert.equal(await db.session.count({ where: { accountId: fixture.account.id } }), 1);
});

test('role demotion during request preparation is enforced before the write', async () => {
  const fixture = await person({ role: 'ADMIN' });
  const cookie = await signIn(fixture);
  let ran = false;
  const response = await request('identity/update', {
    cookie,
    body: forged,
    registry: {
      'identity/update': {
        write: true,
        access: 'admin',
        async prepare() {
          await db.account.update({
            where: { id: fixture.account.id },
            data: { role: 'NONE', version: { increment: 1 } }
          });
        },
        async run() {
          ran = true;
        }
      }
    }
  });
  await result(response, 403, 'FORBIDDEN');
  assert.equal(ran, false);
  assert.ok((await current(cookie)).user.role === 'NONE');
  await result(await probe('admin', cookie), 403, 'FORBIDDEN');
  assert.ok((await result(await probe('member', cookie))).id === fixture.account.id);
});

test('even a public write cannot continue under a different identity after revocation', async () => {
  const fixture = await person();
  const cookie = await signIn(fixture);
  let ran = false;
  const response = await request('identity/public', {
    cookie,
    body: {},
    registry: {
      'identity/public': {
        write: true,
        access: 'public',
        async prepare() {
          await db.session.updateMany({
            where: { accountId: fixture.account.id },
            data: { revokedAt: new Date() }
          });
        },
        async run() {
          ran = true;
        }
      }
    }
  });
  await result(response, 401, 'SESSION_CHANGED');
  assert.equal(ran, false);
});

test('a password version change after verification prevents a stale login', async () => {
  const fixture = await person();
  const login = authentication['auth/login'];
  const response = await request('auth/login', {
    body: credentials(fixture),
    registry: {
      'auth/login': {
        ...login,
        async prepare(ctx) {
          const verified = await login.prepare(ctx);
          await db.account.update({
            where: { id: fixture.account.id },
            data: { authVersion: { increment: 1 } }
          });
          return verified;
        }
      }
    }
  });
  await result(response, 401, 'INVALID_CREDENTIALS');
  assert.ok(!response.headers.has('set-cookie'));
  assert.equal(await db.session.count({ where: { accountId: fixture.account.id } }), 0);
});

test('bad passwords and unknown numbers have the same response and both perform the expensive check', async () => {
  const fixture = await person();
  const attempts = [];
  const password = randomPassword();
  const before = await db.session.count();
  for (const phone of [fixture.phone, randomPhone()]) {
    // Count native password derivations, not timings that depend on CI contention.
    let checks = 0;
    const hook = createHook({
      init(_id, type) {
        if (type === 'SCRYPTREQUEST') checks++;
      }
    });
    let response;
    hook.enable();
    try {
      response = await request('auth/login', { body: { phone, password } });
    } finally {
      hook.disable();
    }
    const error = await result(response, 401, 'INVALID_CREDENTIALS');
    assert.ok(error.message === '手机号或密码不正确');
    assert.ok(!response.headers.has('set-cookie'));
    assert.ok(!JSON.stringify(error).includes(phone) && !JSON.stringify(error).includes(password));
    attempts.push({ error, checks });
  }
  assert.ok(
    attempts[0].checks > 0 && attempts[0].checks === attempts[1].checks,
    'different password verification work'
  );
  assert.ok(
    JSON.stringify(attempts[0].error) === JSON.stringify(attempts[1].error),
    'distinguishable failures'
  );
  assert.equal(await db.session.count(), before);
});

test('production requires the proxy and uses a separate secure host-only cookie', async () => {
  const fixture = await person();
  process.env.ARTZOO_PUBLIC_ORIGIN = 'https://astra.invalid';
  process.env.ARTZOO_DEPLOYMENT_ENV = 'production';
  delete process.env.ARTZOO_TRUSTED_PROXY;
  try {
    await result(await request('session'), 503, 'SERVICE_UNAVAILABLE');
    process.env.ARTZOO_TRUSTED_PROXY = 'caddy';
    const cookie = await signIn(fixture, true);
    checkUser((await current(cookie)).user, fixture.account);
    assert.ok((await current(cookie.replace(/^__Host-/, ''))).user === null);
    const response = await request('auth/logout', { cookie, body: {} });
    await result(response);
    checkCookie(response, true, true);
  } finally {
    delete process.env.ARTZOO_TRUSTED_PROXY;
    process.env.ARTZOO_DEPLOYMENT_ENV = 'local';
    process.env.ARTZOO_PUBLIC_ORIGIN = appOrigin;
  }
});
