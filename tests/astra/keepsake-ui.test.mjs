import test from 'node:test';
import assert from 'node:assert/strict';
import { AccountApiError, errorDetail } from '../../apps/web/components/account/api.ts';
import {
  displayPath,
  collectionPath,
  displayable,
  readDisplay,
  readCollection,
  moveKeepsake,
  validSelection,
  sameSelection,
  displayWriter
} from '../../apps/web/app/preview/profile/keepsake-client.ts';

const uid = () => crypto.randomUUID();
const owner = uid(),
  viewer = uid();
const stamp = '2028-02-29T16:00:00.000Z';
const show = (patch = {}) => ({
  id: uid(),
  title: '夜游',
  creator: '小林',
  prize: '星尘',
  drawnAt: stamp,
  imageUrl: '/api/astra/media/' + uid() + '/preview',
  ...patch
});
const archive = () => ({ id: uid(), drawnAt: stamp, archived: true });
const a = show(),
  b = show({ stamps: 29 }),
  c = show(),
  d = show(),
  old = archive();
const book = { items: [a, b, c, d, old], version: 3, available: 4, selected: [a.id, b.id, c.id] };
const mine = displayPath(owner, owner);
const collection = collectionPath(owner);
const signal = new AbortController().signal;
const failed = (code) => (error) => errorDetail(error).code === code;

test('an anonymous viewer has no read path and a signed visitor requests just one public showcase', async () => {
  assert.equal(displayPath('anonymous', owner), null);
  assert.equal(displayPath(owner, 'bad'), null);
  assert.equal(collectionPath('anonymous'), null);
  const url = displayPath(viewer, owner);
  const calls = [];
  const result = await readDisplay(url, signal, async (path, received) => {
    assert.equal(received, signal);
    calls.push(path);
    return {
      items: [{ ...a, claim: 'private', accountId: owner }, b],
      version: 3,
      available: 43,
      archived: 1
    };
  });
  assert.deepEqual(calls, ['lotteries/display?memberId=' + owner + '&expectedViewer=' + viewer]);
  assert.deepEqual(result, { items: [a, b] });
  assert.equal(collection, 'lotteries/collection?expectedViewer=' + owner + '&limit=100');
  await assert.rejects(readCollection(collection + '&memberId=' + viewer, signal, () => assert.fail()));
});

test('owner summary distinguishes empty, unselected and archived-only states without a collection query', async () => {
  for (const data of [
    { items: [], version: 0, available: 0, archived: 0 },
    { items: [], version: 1, available: 7, archived: 0 },
    { items: [], version: 2, available: 0, archived: 2 },
    { items: [c, b, a], version: 3, available: 4, archived: 2 }
  ])
    assert.deepEqual(
      await readDisplay(mine, signal, async (path) => {
        assert.equal(path, 'lotteries/display?memberId=' + owner + '&expectedViewer=' + owner);
        return data;
      }),
      data
    );
});

test('failed, inconsistent and archived responses cannot look like an empty or usable gallery', async () => {
  const data = { items: [a], version: 1, available: 4, archived: 1 };
  for (const patch of [
    { available: 0 },
    { version: -1 },
    { archived: undefined },
    { items: [a, b, c, d] },
    { items: [old] },
    { items: [a, a] },
    { items: [null] },
    { items: [show({ id: 'wrong' })] },
    { items: [show({ drawnAt: 'bad' })] },
    { items: [show({ imageUrl: 'https://example.invalid/old.png' })] },
    { items: [show({ stamps: 32 })] }
  ])
    await assert.rejects(
      readDisplay(mine, signal, async () => ({ ...data, ...patch })),
      failed('SERVICE_UNAVAILABLE')
    );
  await assert.rejects(
    readDisplay(mine, signal, async () => {
      throw new Error('offline');
    }),
    /offline/
  );
});

test('all owner pages are merged in server order, archive placeholders retain only the ticket id and date', async () => {
  const rows = Array.from({ length: 237 }, (_, i) => (i % 12 === 0 ? archive() : show()));
  const selected = [rows[236].id, rows[1].id, rows[131].id];
  const expected = { items: rows, version: 7, available: rows.filter(displayable).length, selected };
  const calls = [];
  const result = await readCollection(collection, signal, async (path, received) => {
    calls.push(path);
    assert.equal(received, signal);
    const start = (calls.length - 1) * 100;
    const end = Math.min(start + 100, rows.length);
    assert.equal(path, collectionPath(owner, start ? rows[start - 1].id : undefined));
    return {
      ...expected,
      items: rows
        .slice(start, end)
        .map((row) =>
          displayable(row) ? { ...row, claim: 'private' } : { ...a, ...row, creator: 'hidden' }
        ),
      next: end < rows.length ? rows[end - 1].id : null
    };
  });
  assert.equal(calls.length, 3);
  assert.deepEqual(result, expected);
  const only = { items: [old], version: 1, selected: [], available: 0 };
  assert.deepEqual(await readCollection(collection, signal, async () => ({ ...only, next: null })), only);
});

test('out-of-order changes, duplicate tickets, missing choices and cursor loops stop loading without a mixed draft', async () => {
  for (const patch of [
    { version: 5 },
    { available: 2 },
    { selected: [a.id] },
    { items: [a] },
    { next: b.id },
    { items: [c, old] },
    { items: [] }
  ]) {
    let count = 0;
    await assert.rejects(
      readCollection(collection, signal, async () => {
        count++;
        assert.ok(count <= 2);
        return count === 1
          ? { ...book, items: [a, b], next: b.id }
          : { ...book, items: [c, d, old], next: null, ...patch };
      })
    );
  }
  for (const selected of [[uid()], [old.id], [a.id, a.id], [a.id, b.id, c.id, d.id]])
    await assert.rejects(
      readCollection(collection, signal, async () => ({ ...book, selected, next: null })),
      failed('CONFLICT')
    );
});

test('a session change aborts paging and late gallery reads are discarded', async () => {
  for (const [read, path] of [
    [readDisplay, mine],
    [readCollection, collection]
  ]) {
    const controller = new AbortController();
    let count = 0;
    await assert.rejects(
      read(path, controller.signal, async () => {
        count++;
        controller.abort();
        return { ...book, next: old.id };
      }),
      { name: 'AbortError' }
    );
    assert.equal(count, 1);
  }
});

test('click, keyboard and pointer destinations share contiguous replacement, swaps and cover removal', () => {
  const move = (draft, item, to) => moveKeepsake(book.items, draft, item.id, to);
  const full = [a.id, b.id, c.id];
  assert.deepEqual(move([], a, 2), [a.id]);
  assert.deepEqual(move([a.id], b, 2), [a.id, b.id]);
  assert.deepEqual(move([a.id, b.id], a, 2), [b.id, a.id]);
  assert.deepEqual(move(full, b, 0), [b.id, a.id, c.id]);
  assert.deepEqual(move(full, d, 1), [a.id, d.id, c.id]);
  assert.deepEqual(move(full, a, 'collection'), [b.id, c.id]);
  assert.deepEqual(move(full, old, 1), full);
  assert.deepEqual(move(full, d, 3), full);
  assert.deepEqual(move(full, show(), 2), full);
  assert.equal(validSelection(book.items, [old.id]), false);
  assert.equal(validSelection(book.items, []), true);
  assert.equal(sameSelection(full, [b.id, a.id, c.id]), false);
  assert.deepEqual(book.selected, full);
});

test('saving requires the matching owner, unique current tickets, and exact ordered receipt', async () => {
  const calls = [];
  const desired = [b.id, a.id];
  const responses = [
    { version: 3, selected: desired },
    { version: 5, selected: desired },
    { version: 4, selected: [a.id, b.id] },
    undefined
  ];
  const save = displayWriter(owner, async (path, body, id) => {
    calls.push({ path, body, id });
    if (calls.length === 1) throw new Error('response lost');
    return responses.length ? responses.shift() : { version: 4, selected: desired };
  });
  await assert.rejects(save(viewer, book, desired));
  for (const selected of [[a.id, a.id], [old.id], [uid()], [a.id, b.id, c.id, d.id]])
    await assert.rejects(save(owner, book, selected));
  assert.equal(calls.length, 0);
  const first = save(owner, book, desired);
  await Promise.all([assert.rejects(first, /response lost/), assert.rejects(save(owner, book, desired))]);
  while (responses.length) await assert.rejects(save(owner, book, desired), failed('SERVICE_UNAVAILABLE'));
  assert.deepEqual(await save(owner, book, desired), { version: 4, selected: desired });
  await assert.rejects(save(owner, book, desired));
  assert.equal(calls.length, 6);
  assert.equal(calls[0].path, 'lotteries/display-save');
  assert.deepEqual(calls[0].body, { expectedViewer: owner, version: 3, selected: desired });
  for (const request of calls) assert.deepEqual(request, calls[0]);
});

test('409 or removal blocks reuse of the old view; an explicitly refreshed empty selection is allowed', async () => {
  for (const code of ['CONFLICT', 'NOT_FOUND']) {
    const ids = [];
    const write = displayWriter(owner, async (_, body, id) => {
      ids.push(id);
      if (ids.length === 1) throw new AccountApiError({ code, message: '已变更' });
      return { version: body.version + 1, selected: body.selected };
    });
    await assert.rejects(write(owner, book, [b.id]), failed(code));
    await assert.rejects(write(owner, book, []), failed('CONFLICT'));
    assert.equal(ids.length, 1);
    assert.deepEqual(await write(owner, { ...book, version: 4 }, []), { version: 5, selected: [] });
    assert.notEqual(ids[0], ids[1]);
  }
});

test('changing the order after a network interruption starts another request', async () => {
  const ids = [];
  const write = displayWriter(owner, async (_, body, id) => {
    ids.push(id);
    if (ids.length === 1) throw new Error('offline');
    return { version: body.version + 1, selected: body.selected };
  });
  await assert.rejects(write(owner, book, [a.id, b.id]));
  await write(owner, book, [b.id, a.id]);
  assert.notEqual(ids[0], ids[1]);
});
