import test from 'node:test';
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { requestSignal } from '../../apps/web/components/shared/request-signal.ts';

for (const native of [true, false]) {
  test(
    'request cancellation and timeout with AbortSignal.any ' + (native ? 'enabled' : 'disabled'),
    async (t) => {
      if (!native) disable(t, 'any');
      const parent = new AbortController();
      const request = requestSignal(parent.signal, 5000);
      parent.abort();
      assert.equal(request.signal.reason, parent.signal.reason);
      request.dispose();
      assert.equal(getEventListeners(parent.signal, 'abort').length, 0);
      const early = requestSignal(parent.signal);
      assert.equal(early.signal.reason, parent.signal.reason);
      early.dispose();
      const timed = requestSignal(undefined, 1);
      await new Promise((resolve) => setTimeout(resolve, 25));
      assert.equal(timed.signal.reason.name, 'TimeoutError');
      timed.dispose();
    }
  );
}

test('fallback removes listeners and cancels pending timers on disposal', async (t) => {
  disable(t, 'any');
  disable(t, 'timeout');
  const parent = new AbortController();
  const request = requestSignal(parent.signal, 1);
  const timed = requestSignal(undefined, 1);
  request.dispose();
  parent.abort();
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.equal(request.signal.aborted, false);
  assert.equal(getEventListeners(parent.signal, 'abort').length, 0);
  assert.equal(timed.signal.reason.name, 'TimeoutError');
  timed.dispose();
});

function disable(t, method) {
  const original = Object.getOwnPropertyDescriptor(AbortSignal, method);
  t.after(() => Object.defineProperty(AbortSignal, method, original));
  Object.defineProperty(AbortSignal, method, { value: undefined, configurable: true });
}
