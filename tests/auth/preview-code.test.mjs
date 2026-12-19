import assert from 'node:assert/strict';
import test from 'node:test';
import { previewCodeState } from '../../apps/web/app/preview/account/preview-code.ts';

const sent = { purpose: 'register', time: 1000, attempts: 0 };
const at = (elapsed, mode = 'register', code = sent) => previewCodeState(code, mode, sent.time + elapsed);

test('registration codes are bound to one invitation without resetting the phone cooldown', () => {
  const code = { ...sent, token: 'one' };
  assert.deepEqual(previewCodeState(code, 'register', 4000, 'one'), { remaining: 57, active: true });
  assert.deepEqual(previewCodeState(code, 'register', 4000, 'two'), { remaining: 57, active: false });
  assert.equal(at(3000, 'register', code).active, false);
});

test('preview registration and recovery share a resend timer but cannot reuse each other’s codes', () => {
  assert.deepEqual(previewCodeState(undefined, 'reset', 0), { remaining: 0, active: false });
  assert.deepEqual(at(0), { remaining: 60, active: true });
  assert.deepEqual(at(59_999, 'reset'), { remaining: 1, active: false });
  assert.deepEqual(at(60_000), { remaining: 0, active: true });
  const reset = { ...sent, purpose: 'reset' };
  assert.equal(at(10_000, 'reset', reset).active, true);
  assert.equal(at(10_000, 'register', reset).active, false);
});

test('used, expired and exhausted preview codes stay invalid after switching screens', () => {
  assert.deepEqual(at(1_000, 'register', { ...sent, purpose: 'used' }), { remaining: 59, active: false });
  assert.equal(at(299_999, 'register', { ...sent, attempts: 4 }).active, true);
  assert.equal(at(300_000).active, false);
  assert.equal(at(1_000, 'register', { ...sent, attempts: 5 }).active, false);
});

test('changing a preview password requires its own live code and shares the phone cooldown', () => {
  const change = { ...sent, purpose: 'change' };
  for (const purpose of ['reset', 'register']) {
    assert.deepEqual(at(1000, 'change', { ...sent, purpose }), { remaining: 59, active: false });
    assert.deepEqual(at(1000, purpose, change), { remaining: 59, active: false });
  }
  assert.deepEqual(at(60_000, 'change', change), { remaining: 0, active: true });
  assert.equal(at(299_999, 'change', { ...change, attempts: 4 }).active, true);
  assert.equal(at(300_000, 'change', change).active, false);
  assert.equal(at(1000, 'change', { ...change, attempts: 5 }).active, false);
  assert.equal(at(1000, 'change', { ...change, purpose: 'used' }).active, false);
});
