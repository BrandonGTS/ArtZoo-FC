import { strict as assert } from 'node:assert';
import test from 'node:test';
import { readPages } from '../../apps/web/app/preview/paged-client.ts';

test('paged lists preserve filters, use the last id and include records beyond the default page', async () => {
  for (const total of [0, 1, 20, 21, 99, 100, 101, 200, 241]) {
    const items = Array.from({ length: total }, (_, i) => ({ id: 'row-' + i }));
    let start = 0,
      calls = 0;
    const result = await readPages('management/members/history?id=subject', undefined, async (path) => {
      const url = new URL(path, 'https://astra.invalid/');
      assert.equal(url.pathname, '/management/members/history');
      assert.equal(url.searchParams.get('id'), 'subject');
      assert.equal(url.searchParams.get('limit'), '100');
      assert.equal(url.searchParams.get('cursor'), items[start - 1]?.id ?? null);
      const batch = items.slice(start, start + 100);
      start += batch.length;
      calls++;
      return batch;
    });
    assert.deepEqual(result, items);
    assert.equal(calls, Math.floor(total / 100) + 1);
  }
});

test('aborts, failed pages and duplicate cursors cannot yield a partial list', async () => {
  const batch = Array.from({ length: 100 }, (_, i) => ({ id: String(i) }));
  const controller = new AbortController();
  await assert.rejects(
    readPages('list', controller.signal, async (_, signal) => {
      assert.equal(signal, controller.signal);
      controller.abort();
      return batch;
    }),
    { name: 'AbortError' }
  );
  let calls = 0;
  await assert.rejects(
    readPages('list', undefined, async () => {
      if (calls++) throw new Error('offline');
      return batch;
    }),
    /offline/
  );
  await assert.rejects(
    readPages('list', undefined, async () => batch),
    /刷新/
  );
  await assert.rejects(
    readPages('list', undefined, async () => [{ id: 'a' }, { id: 'a' }]),
    /刷新/
  );
  await assert.rejects(
    readPages('list', undefined, async () => ({ items: [] })),
    /无效/
  );
});
