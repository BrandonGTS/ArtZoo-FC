import { strict as assert } from 'node:assert';
import test from 'node:test';
import {
  invitationStatus,
  invitationUrl,
  invitationUsage,
  inviteExpiry,
  revokeError
} from '../../apps/web/app/preview/management/desk.ts';

test('单次和多次邀请都显示实际用量，与有效状态分开', () => {
  for (const mode of ['单次使用', '多次使用']) {
    assert.equal(invitationUsage({ mode, uses: 0 }), mode + ' · 已用 0 次');
    assert.equal(invitationUsage({ mode, uses: 1 }), mode + ' · 已用 1 次');
  }
  assert.equal(invitationUsage({ mode: '多次使用', uses: 12 }), '多次使用 · 已用 12 次');
});

const now = Date.UTC(2026, 11, 20, 7, 0);
const origin = 'https://astra.invalid';
const live = {
  id: 'first',
  mode: '单次使用',
  membership: '其他亲友',
  version: 1,
  expiresAt: now + 60_000,
  token: 'a'.repeat(43),
  uses: 0
};

test('a valid invite uses its canonical path and Beijing expiry minute', () => {
  assert.equal(inviteExpiry('2026-12-20T15:01', now), live.expiresAt);
  assert.equal(inviteExpiry('2026-12-20T15:00', now), undefined);
  assert.equal(inviteExpiry('2026-02-29T12:00', now), undefined);
  for (const membership of ['正式成员', '其他亲友']) {
    for (const mode of ['单次使用', '多次使用']) {
      const item = { ...live, mode, membership };
      assert.equal(invitationUrl(item, origin, now), origin + '/invite/' + live.token);
    }
  }
  assert.equal(invitationUrl(live, origin, live.expiresAt), undefined);
});

test('consumed, expired, revoked and redacted invites never expose a URL', () => {
  for (const [patch, status] of [
    [{ usedAt: now }, '已使用'],
    [{ uses: 1 }, '已使用'],
    [{ revokedAt: now }, '已撤回'],
    [{ expiresAt: now }, '已过期'],
    [{ status: '已过期' }, '已过期'],
    [{ status: '已撤回' }, '已撤回']
  ]) {
    const item = { ...live, ...patch };
    assert.equal(invitationStatus(item, now), status);
    assert.equal(invitationUrl(item, origin, now), undefined);
  }
  assert.equal(invitationStatus({ ...live, mode: '多次使用', uses: 4 }, now), '可使用');
  for (const token of ['', 'short', '/'.repeat(43), 'x'.repeat(44)]) {
    assert.equal(invitationUrl({ ...live, token }, origin, now), undefined);
  }
});

test('revocation notes are optional and count trimmed Unicode code points', () => {
  assert.equal(revokeError('  '), undefined);
  assert.equal(revokeError('  ' + '🐾'.repeat(1000) + ' '), undefined);
  assert.ok(revokeError('🐾'.repeat(1001)));
  assert.ok(revokeError('abc\u202e'));
});
