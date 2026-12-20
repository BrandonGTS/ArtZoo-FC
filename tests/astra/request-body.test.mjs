import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { afterEach, test } from 'node:test';
import { readBytes } from '../../apps/web/server/astra/request-body.ts';
import { withUploadSlot } from '../../apps/web/server/media/upload-gate.ts';

const initial = process.env.ARTZOO_UPLOAD_CONCURRENCY;
const never = new Promise(() => {});
afterEach(() => {
  if (initial === undefined) delete process.env.ARTZOO_UPLOAD_CONCURRENCY;
  else process.env.ARTZOO_UPLOAD_CONCURRENCY = initial;
});
function input({ chunks = [], length, wait = false, cancel = () => {}, signal, fail } = {}) {
  let i = 0;
  const body = new ReadableStream(
    {
      pull(controller) {
        if (fail) throw fail;
        if (i < chunks.length) controller.enqueue(Buffer.from(chunks[i++]));
        else if (wait) return never;
        else controller.close();
      },
      cancel
    },
    { highWaterMark: 0 }
  );
  return new Request('http://localhost/', {
    method: 'POST',
    duplex: 'half',
    body,
    signal,
    headers: length === undefined ? {} : { 'content-length': String(length) }
  });
}
const status = (n) => (e) => e.status === n;

test('exact byte boundary, absent length, tiny chunks and split UTF-8 are preserved', async () => {
  const bytes = Buffer.from('陆行鸟'.repeat(1999));
  const byteChunks = Array.from(bytes, (byte) => [byte]);
  for (const length of [undefined, bytes.length]) {
    const request = input({ chunks: byteChunks, length });
    const listeners = getEventListeners(request.signal, 'abort').length;
    assert.deepEqual(await readBytes(request, bytes.length), bytes);
    assert.equal(request.body.locked, false);
    assert.equal(getEventListeners(request.signal, 'abort').length, listeners);
  }
});

test('dishonest, malformed, oversized and empty bodies never pass', async () => {
  for (const [length, chunks, code] of [
    [undefined, [], 400],
    [null, [], 400],
    ['-1', ['a'], 400],
    ['1e1', ['a'], 400],
    ['1, 1', ['a'], 400],
    ['20', ['a'], 413],
    ['1', ['ab'], 400],
    ['3', ['ab'], 400],
    [0, ['a'], 400],
    [undefined, ['abcd', 'e'], 413],
    ['1', ['abcde'], 413]
  ]) {
    const request = input({ length, chunks });
    await assert.rejects(readBytes(request, 4), status(code));
    assert.equal(request.body.locked, false);
  }
});
test('timeout cancels a stalled source without waiting for cancel, then frees the only slot', async () => {
  process.env.ARTZOO_UPLOAD_CONCURRENCY = '1';
  let count = 0;
  const request = input({
    chunks: ['a'],
    wait: true,
    cancel() {
      count++;
      return never;
    }
  });
  const pending = withUploadSlot(() => readBytes(request, 4, 40));
  await assert.rejects(
    withUploadSlot(async () => true),
    status(503)
  );
  await assert.rejects(pending, (e) => status(400)(e) && e.message.includes('超时'));
  assert.equal(request.body.locked, false);
  assert.equal(count, 1);
  assert.equal(await withUploadSlot(async () => true), true);
});
test('abort before or during a read is final and reverses listener and slot acquisition', async () => {
  process.env.ARTZOO_UPLOAD_CONCURRENCY = '1';
  for (const early of [true, false]) {
    const state = new AbortController();
    if (early) state.abort();
    let count = 0;
    const request = input({
      signal: state.signal,
      wait: true,
      cancel() {
        count++;
        throw Error('cancel failed');
      }
    });
    const listeners = getEventListeners(request.signal, 'abort').length;
    const pending = withUploadSlot(() => readBytes(request, 4));
    if (!early) state.abort();
    await assert.rejects(pending, (e) => status(400)(e) && e.message.includes('取消'));
    assert.equal(count, 1);
    assert.equal(request.body.locked, false);
    assert.equal(getEventListeners(request.signal, 'abort').length, listeners);
    assert.ok(await withUploadSlot(async () => true));
  }
});

test('a failed reader or never-ending overflow cancellation does not hold a slot', async () => {
  process.env.ARTZOO_UPLOAD_CONCURRENCY = '1';
  let count = 0;
  const request = input({
    chunks: ['abcd', 'ef'],
    wait: true,
    cancel() {
      count++;
      return never;
    }
  });
  await assert.rejects(
    withUploadSlot(() => readBytes(request, 4)),
    status(413)
  );
  assert.equal(count, 1);
  const fail = Error('reader failed');
  const broken = input({ fail });
  await assert.rejects(
    withUploadSlot(() => readBytes(broken, 4)),
    (e) => e === fail
  );
  assert.equal(broken.body.locked, false);
  assert.ok(await withUploadSlot(async () => true));
});

test('upload gate defaults to two independent slots, bounds configuration and frees on failure', async () => {
  for (const [value, max] of [
    ['0', 2],
    ['9', 2],
    ['2x', 2],
    ['1', 1],
    ['8', 8]
  ]) {
    process.env.ARTZOO_UPLOAD_CONCURRENCY = value;
    const { promise, resolve } = Promise.withResolvers();
    const holds = Array.from({ length: max }, () => withUploadSlot(() => promise));
    await assert.rejects(
      withUploadSlot(async () => {}),
      status(503)
    );
    resolve();
    await Promise.all(holds);
    await assert.rejects(
      withUploadSlot(async () => {
        throw Error('decoder');
      }),
      /decoder/
    );
    assert.ok(await withUploadSlot(async () => true));
  }
});
