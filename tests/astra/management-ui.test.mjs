import test from 'node:test';
import assert from 'node:assert/strict';
import { readCounts, queuePath, parseQueue } from '../../apps/web/app/preview/management/queue.ts';

test('摘要必须完整，普通管理员不在界面保留超管计数', () => {
  const counts = { appeals: 5, letters: 1, qq: 3 };
  assert.deepEqual(readCounts(counts, false), { appeals: 5, letters: 1 });
  assert.deepEqual(readCounts(counts, true), counts);
  for (const qq of [null, -1, '4', 1.2, undefined]) assert.throws(() => readCounts({ ...counts, qq }, true));
  assert.throws(() => readCounts({ appeals: 0 }, false));
});

test('两类队列保留既有过滤条件，拒绝混合状态、重复或畸形的页', () => {
  const pending = queuePath('scores/reviews?scope=admin', false, 2);
  assert.equal(pending, 'scores/reviews?scope=admin&page=2&status=pending');
  const archived = queuePath('management/contacts', true, 1);
  assert.equal(archived, 'management/contacts?page=1&status=processed');
  const value = { page: 2, handled: 0, waiting: 5, items: [{ id: 'a', done: false }] };
  const parse = (patch, path = pending) =>
    parseQueue(
      { ...value, ...patch },
      path,
      (item) => item,
      (item) => item.done
    );
  assert.deepEqual(parse({}), value);
  assert.throws(() => parse({}, archived));
  for (const patch of [
    { items: Array(5).fill(value.items[0]) },
    { items: value.items.concat(value.items) },
    { page: 0 },
    { waiting: -1 },
    { handled: NaN }
  ])
    assert.throws(() => parse(patch));
});
