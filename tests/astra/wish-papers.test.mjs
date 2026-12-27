import assert from 'node:assert/strict';
import test from 'node:test';
import { PaperSource } from '../../apps/web/app/preview/wishes/wish-papers-data.ts';
import { layoutPapers } from '../../apps/web/app/preview/wishes/scatter-papers.js';

function library(count) {
  const calls = [];
  const cards = Array.from({ length: count }, (_, i) => ({
    id: String(i + 1),
    authorId: 'owner',
    count: 3,
    interested: true
  }));
  const deleted = new Set();
  async function read(path) {
    calls.push(path);
    const request = new URL(path, 'https://example.invalid/');
    const params = request.searchParams;
    const cursor = params.get('cursor');
    const visible = (card) => !deleted.has(card.id);
    const author = params.get('authorId');
    if (request.pathname === '/wishes/cards') {
      const ids = params.get('ids').split(',');
      assert.ok(ids.length <= 40);
      return { items: cards.filter((card) => ids.includes(card.id) && visible(card)).reverse() };
    }
    assert.equal(request.pathname, '/wishes');
    const limit = Number(params.get('limit'));
    assert.ok(limit > 0 && limit <= 20);
    if (cursor) assert.ok(cards.some((card) => card.id === cursor));
    const rows = cards
      .slice(cursor ? cards.findIndex((card) => card.id === cursor) + 1 : 0)
      .filter((card) => visible(card) && (!author || card.authorId === author));
    const items = rows.slice(0, limit);
    return { items, next: rows.length > limit ? items.at(-1).id : null, total: cards.filter(visible).length };
  }
  return { calls, cards, deleted, read };
}

// Three rows lie directly over one another. Only the top seven titles are exposed.
// The production layout decides which sheets to mark and which buttons to disable.
function layOut(
  items,
  previous = new Set(),
  { inert = false, emptyLine = false, outside = false, covered = false, grid = false } = {}
) {
  const surfaceBounds = { left: 0, top: 0, right: 1200, bottom: 600, width: 1200, height: 600 };
  const actions = { getBoundingClientRect: () => ({ left: 1050, top: 500 }) };
  const sheets = items.map(({ id }, index) => {
    const css = new Map([
      ['--wb-rest-angle', '0deg'],
      ['--wb-paper-layer', String(items.length - index)]
    ]);
    const button = {};
    const rect = () => {
      const left = grid ? index * 140 : parseFloat(css.get('--wb-x')),
        top = grid ? 0 : parseFloat(css.get('--wb-y'));
      return { left, top, width: 100, height: 120, right: left + 100, bottom: top + 120 };
    };
    return {
      button,
      offsetWidth: 100,
      offsetHeight: 120,
      getBoundingClientRect: rect,
      dataset: { wish: id, x: (index % 7) / 8, y: 0, ...(previous.has(id) ? { shown: '' } : {}) },
      hasAttribute: () => false,
      style: {
        setProperty: (name, value) => css.set(name, value),
        getPropertyValue: (name) => css.get(name)
      },
      querySelector: (name) => (name === '[data-open]' ? button : null),
      ownerDocument: {
        createRange: () => ({
          selectNodeContents() {},
          getClientRects() {
            if (emptyLine) return [];
            const left = outside ? -1 : rect().left + 10;
            return [{ left, right: left + 80, top: 20, bottom: 40, width: 80, height: 20 }];
          }
        })
      }
    };
  });
  layoutPapers(
    {
      ownerDocument: grid ? { defaultView: { getComputedStyle: () => ({ display: 'grid' }) } } : undefined,
      querySelectorAll: () => sheets,
      getBoundingClientRect: () => surfaceBounds,
      inert,
      dataset: { covered }
    },
    actions
  );
  return {
    shown: new Set(sheets.filter((sheet) => 'shown' in sheet.dataset).map((sheet) => sheet.dataset.wish)),
    enabled: sheets.filter((sheet) => !sheet.button.disabled).map((sheet) => sheet.dataset.wish)
  };
}

for (const count of [200, 1000])
  test('only exposed papers advance a ' + count + '-wish board through its final partial turn', async () => {
    const { calls, read, cards } = library(count);
    const board = new PaperSource(read);
    await board.load('refresh');
    assert.deepEqual(calls, ['wishes?limit=20']);
    let marked = new Set();
    const seen = new Set();
    for (let turn = 1; turn <= Math.ceil(count / 7); turn++) {
      const before = board.items.map((card) => card.id);
      assert.equal(before.length, 20);
      assert.equal(new Set(before).size, 20);
      const { shown, enabled } = layOut(board.items, marked);
      assert.equal(enabled.length, 7);
      const newlyExposed = enabled.filter((id) => !seen.has(id));
      assert.equal(newlyExposed.length, Math.min(7, count - seen.size));
      for (const id of newlyExposed) assert.ok(shown.has(id));
      for (const id of shown) seen.add(id);
      assert.equal(seen.size, Math.min(count, turn * 7));
      const result = await board.load('shuffle', shown);
      assert.equal(result.reset, seen.size === count);
      if (!result.reset)
        for (const id of before) if (!shown.has(id)) assert.ok(board.items.some((card) => card.id === id));
      marked = result.reset ? new Set() : shown;
    }
    assert.deepEqual(board.items, cards.slice(0, 20));
    assert.equal(calls.at(-1), 'wishes?limit=20');
  });

test('missing lines, a clipped title and a covered board never count as a showing', () => {
  const { cards } = library(20);
  for (const state of [{ emptyLine: true }, { outside: true }, { inert: true }, { covered: true }])
    assert.equal(layOut(cards, new Set(), state).shown.size, 0);
  assert.equal(layOut(cards).shown.size, 7);
});

test('a deleted cursor still advances and a missing card never reappears', async () => {
  const { read, deleted, cards, calls } = library(31);
  const board = new PaperSource(read);
  await board.load('refresh');
  deleted.add('20');
  deleted.add('2');
  const { shown } = layOut(board.items);
  await board.load('shuffle', shown);
  assert.equal(calls.at(-1), 'wishes?limit=8&cursor=20');
  assert.deepEqual(
    board.items,
    cards
      .slice(7, 27)
      .filter((card) => !deleted.has(card.id))
      .concat(cards[27])
  );
  for (const id of deleted) assert.ok(!board.items.some((card) => card.id === id));
  assert.ok(board.change('9', null));
  assert.equal(board.change('9', cards[8]), false);
  await board.load('refresh');
  assert.ok(!board.items.some((card) => card.id === '9'));
});

test('publish retains a covered bottom sheet, and interest totals include the current viewer once', async () => {
  const { cards, read } = library(21);
  const board = new PaperSource(read);
  await board.load('refresh');
  const added = { id: 'new', authorId: 'owner', count: 0, interested: false };
  cards.unshift(added);
  board.publish(added, new Set());
  assert.equal(board.items.length, 20);
  assert.equal(board.items[0], added);
  assert.ok(!board.items.some((card) => card.id === '20'));
  const { shown } = layOut(board.items);
  await board.load('shuffle', shown);
  assert.ok(board.items.some((card) => card.id === '20'));
  assert.ok(board.items.some((card) => card.id === '21'));
  for (let i = 0; i < 3; i++) {
    const updated = { id: '20', authorId: 'owner', count: 3, interested: true };
    assert.ok(board.change('20', updated));
    assert.deepEqual(
      board.items.find((item) => item.id === '20'),
      updated
    );
  }
});

test('author pages use scoped cursors and do not accept edits from another author', async () => {
  const { cards, read, calls, deleted } = library(24);
  cards[0].authorId = 'another';
  const profile = new PaperSource(read, 'owner');
  await profile.load('refresh');
  assert.equal(calls[0], 'wishes?limit=20&authorId=owner');
  assert.ok(profile.items.every((item) => item.authorId === 'owner'));
  assert.equal(profile.change('2', { ...cards[0], id: '2' }), false);
  await profile.load(2);
  assert.equal(calls[1], 'wishes?limit=20&authorId=owner&cursor=21');
  assert.deepEqual(profile.items, cards.slice(21));
  await profile.load(1);
  assert.deepEqual(profile.items, cards.slice(1, 21));
  await profile.load(2);
  for (const card of profile.items) deleted.add(card.id);
  await profile.load('refresh');
  assert.equal(profile.page, 1);
  assert.equal(profile.next, null);
});

test('clearing access or cancelling stale reads drops delayed private cards even if transport ignores abort', async () => {
  const pending = [];
  const source = new PaperSource(
    (path, signal) => new Promise((resolve) => pending.push({ signal, resolve })),
    'owner'
  );
  const older = source.load('refresh');
  const latest = source.load('refresh');
  assert.equal(pending[0].signal.aborted, true);
  const item = { id: 'new', authorId: 'owner', count: 1 };
  pending[1].resolve({ items: [item, { id: 'foreign', authorId: 'other' }], next: null });
  await latest;
  pending[0].resolve({ items: [{ id: 'deleted', authorId: 'owner' }], next: null });
  assert.equal(await older, undefined);
  assert.deepEqual(source.items, [item]);
  const late = source.load('refresh');
  source.clear();
  pending[2].resolve({ items: [item], next: 'new' });
  assert.equal(await late, undefined);
  assert.deepEqual(source.items, []);
  assert.equal(source.next, null);
});

test('an offline turn can retry without marking the covered stack or skipping the cursor', async () => {
  const { read } = library(36);
  let offline = true;
  const board = new PaperSource(async (path) => {
    if (offline && path.includes('cursor=')) throw Error('offline');
    return read(path);
  });
  await board.load('refresh');
  const { shown } = layOut(board.items);
  const before = board.items.slice();
  await assert.rejects(board.load('shuffle', shown), /offline/);
  assert.deepEqual(board.items, before);
  assert.equal(board.next, '20');
  offline = false;
  await board.load('shuffle', shown);
  assert.equal(board.items[0].id, '8');
  assert.equal(board.next, '27');
});

test('posting from a direct link before the first deck arrives still reaches older sheets', async () => {
  const { read, cards } = library(34);
  const first = Promise.withResolvers();
  let initial = true;
  const board = new PaperSource((path) => {
    if (!initial) return read(path);
    initial = false;
    return first.promise;
  });
  const pending = board.load('refresh');
  const fresh = { id: 'new', authorId: 'owner', count: 0 };
  cards.unshift(fresh);
  board.publish(fresh, new Set());
  first.resolve({ items: cards.slice(1, 21), next: '20' });
  assert.equal(await pending, undefined);
  assert.deepEqual(board.items, [fresh]);
  assert.equal(board.next, 'new');
  await board.load('shuffle', new Set(['new']));
  assert.deepEqual(board.items, cards.slice(1, 21));
});

test('refresh replaces an entirely deleted hand, and clears it when no wish remains', async () => {
  const { read, deleted, cards } = library(42);
  const board = new PaperSource(read);
  await board.load('refresh');
  for (const card of board.items) deleted.add(card.id);
  await board.load('refresh');
  assert.deepEqual(board.items, cards.slice(20, 40));
  for (const card of cards) deleted.add(card.id);
  await board.load('refresh');
  assert.deepEqual(board.items, []);
  assert.equal(board.next, null);
});

test('multiple publishes before layout never overfill a batch or lose a covered title', async () => {
  const { read, cards } = library(31);
  const board = new PaperSource(read);
  await board.load('refresh');
  for (let i = 1; i <= 25; i++) {
    const fresh = { id: 'added-' + i, authorId: 'owner', count: 0 };
    cards.unshift(fresh);
    board.publish(fresh, new Set());
  }
  const seen = new Set();
  for (let i = 0; i < 8; i++) {
    const { shown, enabled } = layOut(board.items, seen);
    for (const id of enabled) {
      assert.equal(seen.has(id), false);
      seen.add(id);
    }
    const { reset } = await board.load('shuffle', shown);
    assert.equal(reset, seen.size === cards.length);
  }
  assert.equal(seen.size, cards.length);
});

test('grid sheets stay selectable but clipped or covered titles do not count as read', () => {
  const items = [{ id: 'first' }, { id: 'second' }];
  const visible = layOut(items, new Set(), { grid: true });
  assert.deepEqual(visible.shown, new Set(['first', 'second']));
  for (const state of [{ outside: true }, { covered: true }, { inert: true }]) {
    const result = layOut(items, new Set(), { grid: true, ...state });
    assert.deepEqual(result.enabled, ['first', 'second']);
    assert.equal(result.shown.size, 0);
  }
});
