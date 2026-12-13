import assert from 'node:assert/strict';
import test from 'node:test';
import { previewCodeState } from '../../apps/web/app/preview/account/preview-code.ts';

const sent = { purpose: 'register', time: 1000, attempts: 0 };
const at = (elapsed, mode = 'register', code = sent) => previewCodeState(code, mode, sent.time + elapsed);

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
