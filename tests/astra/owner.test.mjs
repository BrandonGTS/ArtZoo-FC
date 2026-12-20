import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes, randomInt } from 'node:crypto';
import { PassThrough, Writable } from 'node:stream';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { AccountError } from '@artzoo/domain';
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
  'FRIEND',
  'INITIALIZE_CONFIRMED_OWNER',
  password,
  password
];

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

test('real prompts accept both identities independently of the management role and conceal secrets', async () => {
  for (const membership of ['MEMBER', 'FRIEND']) {
    const lines = answers.with(4, membership);
    const prompt = consoleRun(lines);
    const data = await prompt.result;
    assert.ok(data.phone === phone && data.password === password && data.confirmPassword === password);
    assert.ok(data.name === lines[1] && data.membership === membership);
    assert.deepEqual(data.location, lines.slice(2, 4));
    assert.equal(prompt.raw(), false);
    assert.ok(prompt.text().includes('INITIALIZE_CONFIRMED_OWNER'));
    assert.ok(!prompt.text().includes(phone) && !prompt.text().includes(password));
  }
});

test('bad confirmation, invalid fields, mismatched passwords and cancellation stop the prompt silently', async () => {
  for (const lines of [
    answers.with(5, 'no'),
    answers.with(3, '延夏'),
    answers.with(4, 'SUPER_ADMIN'),
    answers.with(7, token()),
    answers.with(6, '\x03'),
    answers.slice(0, 7)
  ]) {
    const prompt = consoleRun(lines);
    await assert.rejects(prompt.result, (error) => ['FORBIDDEN', 'VALIDATION_ERROR'].includes(error.code));
    assert.equal(prompt.raw(), false);
    assert.ok(!prompt.text().includes(phone) && !prompt.text().includes(password));
    if (lines[5] !== answers[5]) assert.ok(!prompt.text().includes('设置密码'));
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
