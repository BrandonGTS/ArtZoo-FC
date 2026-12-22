// Only synthetic headers and local function calls. Never dispatch to a database or identity provider.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { resolveRequestSource } from '../../apps/web/server/auth/request-source.ts';
import { normalizePhone } from '../../apps/web/server/astra/auth/password.ts';
import { newContext, validateOrigin } from '../../apps/web/server/astra/http.ts';
import { revokeCurrent } from '../../apps/web/server/astra/session.ts';

const local = 'http://localhost:3414';
const deployed = 'https://astra.invalid';
function configure({ node = 'test', deployment, origin, proxy } = {}) {
  const values = {
    NODE_ENV: node,
    ARTZOO_DEPLOYMENT_ENV: deployment,
    ARTZOO_PUBLIC_ORIGIN: origin,
    ARTZOO_TRUSTED_PROXY: proxy
  };
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}
test.beforeEach(() => configure());
test.afterEach(() => configure());

function request(headers = {}, base = local) {
  return new Request(base + '/api/astra/session', { method: 'POST', headers });
}

test('development Cookie read and deletion agree on the requesting protocol without a configured origin', async () => {
  for (const secure of [false, true]) {
    const base = secure ? 'https://localhost:3414' : local;
    const key = (secure ? '__Host-' : '') + 'astra-session';
    const token = randomBytes(32).toString('base64url');
    assert.ok(newContext(request({ cookie: key + '=' + token }, base)).credential === token);
    const empty = newContext(request({}, base));
    await revokeCurrent({}, empty);
    const parts = empty.headers.get('set-cookie').split('; ');
    assert.equal(parts[0], key + '=');
    assert.equal(parts.includes('Secure'), secure);
    assert.ok(['Path=/', 'Max-Age=0', 'HttpOnly', 'SameSite=Lax'].every((field) => parts.includes(field)));
    assert.ok(!parts.some((field) => /^domain=/i.test(field)));
  }
});

const forbidden = { code: 'FORBIDDEN', status: 403 };
const unavailable = { code: 'SERVICE_UNAVAILABLE', status: 503 };
const json = (origin) => ({
  origin,
  'x-artzoo-request': '1',
  'content-type': 'application/json; charset=utf-8'
});

test('writes require the exact configured public origin even behind an internal HTTP proxy', () => {
  configure({ deployment: 'production', origin: deployed, proxy: 'caddy' });
  const internal = 'http://internal.invalid:3010';
  const headers = { ...json(deployed), 'x-forwarded-host': 'other.invalid', 'x-forwarded-proto': 'http' };
  assert.doesNotThrow(() => validateOrigin(request(headers, internal)));
  for (const origin of [
    internal,
    'http://astra.invalid',
    deployed + '/',
    deployed + ':443',
    deployed + '.other.invalid',
    'null'
  ]) {
    assert.throws(() => validateOrigin(request({ ...headers, origin }, internal)), forbidden);
  }
  const repeated = request(headers, internal);
  repeated.headers.append('origin', deployed);
  assert.throws(() => validateOrigin(repeated), forbidden);
});

test('JSON and media writes share the same source, request marker and cross-site protection', () => {
  for (const media of [false, true]) {
    const headers = {
      ...json(local),
      'sec-fetch-site': 'same-origin',
      'content-type': media ? 'multipart/form-data; boundary=sample' : 'Application/JSON; charset=UTF-8'
    };
    assert.doesNotThrow(() => validateOrigin(request(headers), media));
    for (const change of [
      { origin: 'https://localhost:3414' },
      { origin: 'http://localhost:3415' },
      { 'x-artzoo-request': '0' },
      { 'x-artzoo-request': '1, 1' },
      { 'sec-fetch-site': 'cross-site' }
    ])
      assert.throws(() => validateOrigin(request({ ...headers, ...change }), media), forbidden);
    for (const key of ['origin', 'x-artzoo-request']) {
      const missing = request(headers);
      missing.headers.delete(key);
      assert.throws(() => validateOrigin(missing, media), forbidden);
    }
  }
  for (const type of [
    '',
    'application/x-www-form-urlencoded',
    'text/plain',
    'application/jsonp',
    'multipart/form-data'
  ]) {
    const req = request(json(local));
    if (type) req.headers.set('content-type', type);
    else req.headers.delete('content-type');
    assert.throws(() => validateOrigin(req), forbidden);
  }
});

test('production is selected by either deployment or runtime and needs an exact HTTPS origin and Caddy', () => {
  for (const mode of [{ node: 'production' }, { deployment: 'production' }]) {
    for (const origin of [
      undefined,
      local,
      'http://example.invalid',
      deployed + '/',
      deployed + '?x=1',
      deployed + '#part',
      'https://user@astra.invalid',
      deployed + ':443',
      'https://ASTRA.invalid',
      'bad'
    ]) {
      configure({ ...mode, origin, proxy: 'caddy' });
      assert.throws(() => newContext(request()), unavailable);
      assert.throws(() => validateOrigin(request(json(deployed))), unavailable);
    }
    for (const proxy of [undefined, '', 'CADDY', 'nginx', 'caddy ']) {
      configure({ ...mode, origin: deployed, proxy });
      assert.throws(() => newContext(request({ 'x-forwarded-for': '192.0.2.1' })), unavailable);
    }
    configure({ ...mode, origin: deployed, proxy: 'caddy' });
    const token = randomBytes(32).toString('base64url');
    const ctx = newContext(
      request({ 'x-forwarded-for': '203.0.113.12, 192.0.2.1', cookie: '__Host-astra-session=' + token })
    );
    assert.ok(ctx.credential === token);
    assert.equal(ctx.source, 'ip:192.0.2.1');
  }
  configure({ deployment: 'unexpected', origin: deployed, proxy: 'caddy' });
  assert.throws(() => newContext(request()), unavailable);
});

test('an explicit local deployment accepts canonical loopback URLs only, including a production build', () => {
  const token = randomBytes(32).toString('base64url');
  for (const host of ['localhost', '127.0.0.1', '[::1]']) {
    for (const scheme of ['http', 'https']) {
      const origin = scheme + '://' + host + ':3414';
      configure({ node: 'production', deployment: 'local', origin });
      const name = (scheme === 'https' ? '__Host-' : '') + 'astra-session';
      const req = request(
        { ...json(origin), cookie: name + '=' + token, 'x-forwarded-for': '192.0.2.9' },
        origin
      );
      assert.doesNotThrow(() => validateOrigin(req));
      const ctx = newContext(req);
      assert.ok(ctx.credential === token);
      assert.equal(ctx.source, 'untrusted-source');
    }
  }
  for (const origin of [
    undefined,
    'http://127.0.0.2',
    'http://localhost.example.invalid',
    local + '/',
    'https://192.0.2.1:3414',
    'http://[::2]:3414',
    'http://0.0.0.0',
    'http://127.1:3414'
  ]) {
    configure({ deployment: 'local', origin });
    assert.throws(() => newContext(request({ 'x-forwarded-for': '127.0.0.1' })), unavailable);
  }
});

test('only one exact protocol-specific session cookie supplies credentials, never a malformed fallback', () => {
  for (const origin of [local, 'https://localhost:3414']) {
    configure({ deployment: 'local', origin });
    const plain = 'astra-session=',
      host = '__Host-astra-session=';
    const [key, other] = origin === local ? [plain, host] : [host, plain];
    const token = randomBytes(32).toString('base64url');
    const second = randomBytes(32).toString('base64url');
    const good = key + token;
    const read = (cookie) => newContext(request({ cookie }, origin)).credential;
    assert.ok(read('pref=1; ' + other + second + '; ' + good + '; tail=ok') === token);
    for (const invalid of [
      '',
      key,
      other + token,
      'prefix-' + good,
      key.toUpperCase() + token,
      key + ' ' + token,
      key + token.slice(1),
      good + 'x',
      good + '=',
      key + '%2F' + token.slice(3),
      key + '+' + token.slice(1),
      key + '"' + token + '"',
      good + '; ' + good,
      good + '; ' + key + second,
      key + '; ' + good,
      good + '; ' + key + 'invalid',
      good + ', ' + good
    ])
      assert.ok(read(invalid) === null);
    assert.ok(newContext(request({ authorization: 'Bearer ' + token }, origin)).credential === null);
  }
});

test('only the rightmost Caddy address is trusted, with malformed and oversized tails sharing one source', () => {
  const source = (value, proxy = 'caddy') =>
    resolveRequestSource(request(value == null ? {} : { 'x-forwarded-for': value }), proxy);
  for (const trust of ['', 'other', 'CADDY']) assert.equal(source('192.0.2.1', trust), 'untrusted-source');
  for (const invalid of [
    null,
    '',
    'x',
    '192.0.2.1:90',
    '010.0.0.1',
    '[::1]',
    'fe80::1%eth0',
    '192.0.2.1,invalid',
    '192.0.2.1,',
    '192.0.2.999',
    'unknown'
  ])
    assert.equal(source(invalid), 'untrusted-source');
  assert.equal(source('192.0.2.1'), 'ip:192.0.2.1');
  assert.equal(source('203.0.113.7, 192.0.2.1'), 'ip:192.0.2.1');
  const tail = ', 192.0.2.1';
  const full = 'x'.repeat(4096 - tail.length) + tail;
  assert.equal(source(full), 'ip:192.0.2.1');
  assert.equal(source('x' + full), 'untrusted-source');
  assert.equal(
    resolveRequestSource(request({ 'x-real-ip': '192.0.2.1', forwarded: 'for=192.0.2.1' }), 'caddy'),
    'untrusted-source'
  );
});

test('IPv6 spelling and interface IDs share one /64, adjacent subnets stay separate', () => {
  configure({ proxy: 'caddy' });
  const source = (value) => newContext(request({ 'x-forwarded-for': value })).source;
  for (const address of [
    '2001:db8:abcd:0001::2',
    '2001:0db8:abcd:1:aaaa:bbbb:cccc:dddd',
    '203.0.113.8, 2001:DB8:ABCD:1::1'
  ]) {
    assert.equal(source(address), 'ip:2001:db8:abcd:1::/64');
  }
  assert.equal(source('2001:db8:abcd:2::1'), 'ip:2001:db8:abcd:2::/64');
  assert.equal(source('2001:db8::1234'), 'ip:2001:db8:0:0::/64');
  assert.equal(source('::ffff:192.0.2.1'), 'ip:0:0:0:0::/64');
});

test('synthetic mainland mobile formats normalize to one E.164 identity for each accepted prefix', () => {
  for (let second = 3; second <= 9; second++) {
    const start = '1' + second + '0',
      digits = start + '0'.repeat(8);
    const split = start + ' 0000-0000';
    for (const input of [
      digits,
      '+86' + digits,
      '0086' + digits,
      ' ' + split + ' ',
      '+86 ' + split,
      '0086-' + split
    ])
      assert.ok(normalizePhone(input) === '+86' + digits);
  }
});

test('phone validation rejects non-mainland formats, malformed prefixes, Unicode and non-string values', () => {
  const digits = '13' + '0'.repeat(9);
  for (const value of [
    undefined,
    null,
    false,
    Number(digits),
    [digits],
    {},
    '',
    ' ',
    '+86',
    '86' + digits,
    '+86+86' + digits,
    '+1' + digits,
    '+852' + '0'.repeat(8),
    '+853' + '0'.repeat(8),
    '+886' + '0'.repeat(9),
    '12' + '0'.repeat(9),
    '010' + '0'.repeat(8),
    digits.slice(0, -1),
    digits + '0',
    digits + 'x',
    '１３' + '０'.repeat(9),
    '13\t' + '0'.repeat(9),
    '13\u200b' + '0'.repeat(9)
  ])
    assert.throws(
      () => normalizePhone(value),
      (error) =>
        error.code === 'VALIDATION_ERROR' &&
        error.status === 400 &&
        Boolean(error.fieldErrors?.phone) &&
        !JSON.stringify(error).includes(digits)
    );
});
