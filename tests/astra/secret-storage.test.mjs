import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { digest, seal, unseal } from '../../apps/web/server/astra/auth/password.ts';

function invitation(t) {
  const key = 'ASTRA_TEST_ONLY_' + randomUUID().replaceAll('-', '');
  process.env[key] = randomBytes(32).toString('hex');
  t.after(() => {
    delete process.env[key];
  });
  const value = randomBytes(32).toString('base64url');
  const id = randomUUID();
  const aad = id + ':' + digest(value);
  return { id, key, value, aad, saved: seal(value, key, aad) };
}

test('邀请凭据每次写入独立封装，使用原行与原配置都可读回', (t) => {
  const { value, key, aad, saved } = invitation(t);
  const other = seal(value, key, aad);
  assert.ok(saved !== other);
  for (const record of [saved, other]) {
    assert.ok(!record.includes(value));
    assert.ok(unseal(record, key, aad) === value);
  }
});

test('邀请凭据换到另一行、被替换摘要或使用另一把密钥均拒绝读取', (t) => {
  const a = invitation(t);
  const b = invitation(t);
  assert.throws(() => unseal(a.saved, a.key, b.id + ':' + digest(a.value)));
  assert.throws(() => unseal(a.saved, a.key, a.id + ':' + digest(b.value)));
  assert.throws(() => unseal(a.saved, b.key, a.aad));
});

test('邀请凭据缺失、截断或存储内容损坏时不会读出半份凭据', (t) => {
  const { key, aad, saved } = invitation(t);
  const bytes = Buffer.from(saved, 'base64url');
  assert.throws(() => unseal('', key, aad));
  assert.throws(() => unseal(bytes.subarray(0, -1).toString('base64url'), key, aad));
  for (const offset of [0, Math.floor(bytes.length / 2), bytes.length - 1]) {
    const damaged = Buffer.from(bytes);
    damaged[offset] ^= 1;
    assert.throws(() => unseal(damaged.toString('base64url'), key, aad));
  }
});

test('缺失或格式错误的密钥使邀请凭据读写均明确不可用', (t) => {
  const { key, aad, value, saved } = invitation(t);
  const unavailable = (error) => error.status === 503 && error.code === 'SERVICE_UNAVAILABLE';
  for (const invalid of [
    undefined,
    '',
    randomBytes(31).toString('hex'),
    'x'.repeat(64),
    randomBytes(32).toString('hex') + ' '
  ]) {
    if (invalid === undefined) delete process.env[key];
    else process.env[key] = invalid;
    assert.throws(() => seal(value, key, aad), unavailable);
    assert.throws(() => unseal(saved, key, aad), unavailable);
  }
});
