import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes, randomInt } from 'node:crypto';
import { PassThrough, Writable } from 'node:stream';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { AccountError } from '@artzoo/domain';
import { authorize } from '../../apps/web/server/astra/contract.ts';
import { readIdentity, sessionUser } from '../../apps/web/server/astra/session.ts';
import { ownerFailure, readOwner, requireOwnerTerminal } from '../../apps/web/server/astra/owner/terminal.ts';

const environment = { ARTZOO_DEPLOYMENT_ENV: 'local', ARTZOO_PUBLIC_ORIGIN: 'http://127.0.0.1:3414' };
const local = { argv: [], stdinTTY: true, stdoutTTY: true, environment };
const token = () => randomBytes(10).toString('hex');
const phone = '13' + randomInt(1e9).toString().padStart(9, '0');
const password = token();
const answers = [
  phone,
  '测试' + token(),
  '陆行鸟',
  '拉诺西亚',
  'INITIALIZE_CONFIRMED_OWNER',
  password,
  password
];

test('legacy friend roles are ignored by session reads and never authorize a privileged operation', async () => {
  for (const role of ['ADMIN', 'SUPER_ADMIN']) {
    const account = { id: crypto.randomUUID(), role, membership: 'FRIEND', version: 1, authVersion: 1 };
    const session = {
      account,
      accountId: account.id,
      authVersion: 1,
      expiresAt: new Date(Date.now() + 60000)
    };
    const tx = { session: { findUnique: async () => session }, $queryRaw: async () => [] };
    const ctx = { credential: token() };
    assert.equal(sessionUser(account).role, 'NONE');
    await readIdentity(tx, ctx);
    assert.equal(ctx.actor.role, 'NONE');
    assert.equal(ctx.actor.membership, 'FRIEND');
    authorize(ctx, 'user');
    for (const access of ['member', 'admin', 'owner']) {
      assert.throws(() => authorize(ctx, access), { code: 'FORBIDDEN' });
      assert.throws(() => authorize({ actor: account }, access), { code: 'FORBIDDEN' });
    }
    account.disabledAt = new Date();
    await readIdentity(tx, ctx);
    assert.equal(ctx.actor, null);
    assert.equal(ctx.interruption, 'disabled');
  }
});

test('owner setup needs two TTYs, an exact local origin, no arguments and no SSH session', () => {
  for (const origin of ['http://localhost:3100', 'http://127.0.0.1:3414', 'http://[::1]:3414'])
    assert.equal(
      requireOwnerTerminal({ ...local, environment: { ...environment, ARTZOO_PUBLIC_ORIGIN: origin } }),
      origin
    );
  for (const patch of [{ argv: [token()] }, { stdinTTY: false }, { stdoutTTY: false }])
    assert.throws(() => requireOwnerTerminal({ ...local, ...patch }), { code: 'LOCAL_TERMINAL_REQUIRED' });
  for (const patch of [
    { SSH_CONNECTION: 'active' },
    { SSH_TTY: 'active' },
    { SSH_CLIENT: 'active' },
    { ARTZOO_DEPLOYMENT_ENV: 'production' },
    { ARTZOO_DEPLOYMENT_ENV: undefined },
    ...[
      undefined,
      'http://localhost:3100/',
      'http://127.0.0.1:3414/path',
      'http://localhost@other.invalid',
      'http://example.invalid',
      'file://localhost',
      'http://localhost?test'
    ].map((ARTZOO_PUBLIC_ORIGIN) => ({ ARTZOO_PUBLIC_ORIGIN }))
  ])
    assert.throws(() => requireOwnerTerminal({ ...local, environment: { ...environment, ...patch } }), {
      code: 'LOCAL_TERMINAL_REQUIRED'
    });
});

test('actual CLI rejects a pipe before accessing a database without printing input, argv, or environment', () => {
  const secret = token();
  for (const args of [[], [secret]]) {
    const result = spawnSync(
      process.execPath,
      [
        '--import',
        './tests/_shared/loader.mjs',
        '--import',
        './tests/_shared/no-network.mjs',
        'apps/web/server/astra/owner/cli.mjs',
        ...args
      ],
      {
        env: { ...environment, ASTRA_DATABASE_URL: secret },
        input: answers.join('\n'),
        encoding: 'utf8',
        timeout: 10000
      }
    );
    assert.equal(result.status, 1);
    assert.ok(result.stderr.includes('交互终端'));
    const output = result.stdout + result.stderr;
    for (const value of [phone, password, secret]) assert.ok(!output.includes(value));
  }
});

// Exercise the actual readline path with two in-memory terminal streams.
function consoleRun(lines) {
  const input = new PassThrough();
  input.isTTY = true;
  input.isRaw = false;
  input.setRawMode = (raw) => {
    input.isRaw = raw;
    return input;
  };
  let printed = '';
  const output = new Writable({
    write(bytes, _encoding, done) {
      printed += bytes.toString();
      done();
    }
  });
  output.isTTY = true;
  const reply = async () => {
    for (const line of lines) {
      await setImmediate();
      if (!input.isRaw) break;
      input.write(line + '\r');
    }
    await setImmediate();
    if (input.isRaw) input.write('\x04');
  };
  const result = Promise.all([readOwner(input, output), reply()]).then(([data]) => data);
  return { result, text: () => printed, raw: () => input.isRaw };
}

test('initialization always creates a member, without a membership choice or disclosure of credentials', async () => {
  const prompt = consoleRun(answers);
  const data = await prompt.result;
  assert.ok(data.phone === phone && data.password === password && data.confirmPassword === password);
  assert.ok(data.name === answers[1] && data.membership === 'MEMBER');
  assert.deepEqual(data.location, answers.slice(2, 4));
  assert.equal(prompt.raw(), false);
  assert.ok(prompt.text().includes('正式成员') && !prompt.text().includes('FRIEND'));
  assert.ok(prompt.text().includes('INITIALIZE_CONFIRMED_OWNER'));
  assert.ok(!prompt.text().includes(phone) && !prompt.text().includes(password));
});

test('bad confirmation, invalid fields, mismatched passwords and cancellation stop the prompt silently', async () => {
  for (const lines of [
    answers.with(4, 'no'),
    answers.with(3, '延夏'),
    answers.with(4, 'FRIEND'),
    answers.with(6, token()),
    answers.with(5, '\x03'),
    answers.slice(0, 6)
  ]) {
    const prompt = consoleRun(lines);
    await assert.rejects(prompt.result, (error) => ['FORBIDDEN', 'VALIDATION_ERROR'].includes(error.code));
    assert.equal(prompt.raw(), false);
    assert.ok(!prompt.text().includes(phone) && !prompt.text().includes(password));
    if (lines[4] !== answers[4]) assert.ok(!prompt.text().includes('设置密码'));
  }
});

test('service and preflight refuse non-local deployment before reading a credential or opening a database', async () => {
  const { initializeOwner, checkOwnerSetup } = await import('../../apps/web/server/astra/owner/service.ts');
  for (const mode of ['production', '']) {
    process.env.ARTZOO_DEPLOYMENT_ENV = mode;
    await assert.rejects(checkOwnerSetup, { code: 'FORBIDDEN' });
    await assert.rejects(() => initializeOwner({}), { code: 'FORBIDDEN' });
  }
});

test('CLI diagnostics never include the underlying error or a database detail', () => {
  for (const error of [
    new Error(password),
    new AccountError('CONFLICT', password, 409),
    { message: password, code: 'P2002' }
  ])
    assert.ok(!ownerFailure(error).includes(password));
});

test('部署工具只接受本机交互、指定 Astra 库和 HTTPS 站点', () => {
  const settings = {
    ARTZOO_DEPLOYMENT_ENV: 'production',
    ARTZOO_PUBLIC_ORIGIN: 'https://localhost',
    ASTRA_MAINTENANCE: 'offline',
    ASTRA_MEDIA_ROOT: '/app/storage/astra',
    ASTRA_DATABASE_URL: 'postgresql://artzoo@postgres:5432/astra_artzoo'
  };
  const check = (patch) => requireOwnerTerminal({ ...local, environment: { ...settings, ...patch } });
  assert.equal(check({}), 'https://localhost');
  for (const patch of [
    { ASTRA_MAINTENANCE: '' },
    { SSH_CONNECTION: 'present' },
    { ARTZOO_PROCESS_ROLE: 'worker' },
    { ARTZOO_PUBLIC_ORIGIN: 'http://localhost' },
    { ASTRA_DATABASE_URL: 'postgresql://artzoo@postgres:5432/artzoo' }
  ])
    assert.throws(() => check(patch), { code: 'LOCAL_TERMINAL_REQUIRED' });
});
