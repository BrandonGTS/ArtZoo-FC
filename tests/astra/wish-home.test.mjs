import assert from 'node:assert/strict';
import test from 'node:test';
import { PaperSource } from '../../apps/web/app/preview/wishes/wish-papers-data.ts';
import { nextPaperStack } from '../../apps/web/app/preview/wishes/scatter-papers.js';

// 当前首页只提供入口。首批、换一批和回到开头都由心愿板的数据源管理。
test('首批为空时可再次读取，只有一张时翻轮不丢失也不复制', async () => {
  const only = { id: crypto.randomUUID(), title: '小队练习' };
  let items = [];
  const board = new PaperSource(async (path) => {
    if (path === 'wishes/cards?ids=' + only.id) return { items };
    assert.equal(path, 'wishes?limit=20');
    return { items, next: null, total: items.length };
  });
  await board.load('refresh');
  assert.deepEqual(board.items, []);
  items = [only];
  await board.load('shuffle');
  assert.deepEqual(board.items, [only]);
  const covered = await board.load('shuffle', new Set());
  assert.equal(covered.reset, false);
  assert.deepEqual(board.items, [only]);
  const read = await board.load('shuffle', new Set([only.id]));
  assert.equal(read.reset, true);
  assert.deepEqual(board.items, [only]);
});

test('同名心愿按编号轮转，优先露出被挡住的标题，不改调用者给出的顺序', () => {
  const [added, covered, shown] = Array.from({ length: 3 }, () => ({
    id: crypto.randomUUID(),
    title: '一起出发'
  }));
  const cards = Object.freeze([shown, added, covered]);
  const seen = new Set([crypto.randomUUID(), shown.id]);
  assert.deepEqual(nextPaperStack(cards, seen, 2), [added, covered]);
  seen.add(added.id);
  assert.deepEqual(nextPaperStack(cards, seen, 2), [covered, shown]);
  assert.ok(seen.has(added.id));
  seen.add(covered.id);
  assert.deepEqual(nextPaperStack(cards, seen, 2), [shown, added]);
  assert.equal(seen.size, 0);
  assert.deepEqual(cards, [shown, added, covered]);
});

test('最后一批只有一张新纸时，读到它的标题后才回首批取新内容', async () => {
  const first = Array.from({ length: 20 }, () => ({ id: crypto.randomUUID() }));
  const cursor = first.at(-1).id;
  const ids = (rows) => rows.map((row) => row.id);
  const last = { id: crypto.randomUUID() };
  const current = { id: crypto.randomUUID() };
  const finalBatch = [last, ...first.slice(0, -1)];
  let starts = 0;
  const board = new PaperSource(async (path) => {
    if (path === 'wishes?limit=20') {
      starts++;
      return starts === 1
        ? { items: first, next: cursor, total: 21 }
        : { items: [current, ...first.slice(0, -1)], next: first.at(-2).id, total: 22 };
    }
    if (path === 'wishes/cards?ids=' + ids(first).join(',')) return { items: first };
    if (path === 'wishes?limit=20&cursor=' + cursor) return { items: [last], next: null, total: 21 };
    assert.equal(path, 'wishes/cards?ids=' + ids(finalBatch).join(','));
    return { items: finalBatch.toReversed() };
  });
  await board.load('refresh');
  const shown = new Set(ids(first));
  assert.equal((await board.load('shuffle', shown)).reset, false);
  assert.deepEqual(board.items, finalBatch);
  assert.equal((await board.load('shuffle', shown)).reset, false);
  assert.equal(starts, 1);
  shown.add(last.id);
  assert.equal((await board.load('shuffle', shown)).reset, true);
  assert.deepEqual(board.items, [current, ...first.slice(0, -1)]);
  assert.equal(starts, 2);
});
