import test from 'node:test';
import assert from 'node:assert/strict';
import { directoryPage, directorySamples } from '../../apps/web/app/preview/members/directory.ts';

const members = [
  { ...directorySamples[0], id: 'owner', name: '白桃乌龙', membership: '正式成员' },
  { ...directorySamples[0], id: 'guest', name: 'Mochi', membership: '正式成员' },
  ...directorySamples
];

test('four pages of nine show all demo members exactly once, in order', () => {
  const pages = Array.from({ length: 4 }, (_, i) => directoryPage(members, '全部成员', '', i + 1));
  assert.equal(pages[0].total, 36);
  assert.equal(pages[0].totalPages, 4);
  assert.ok(pages.every((page) => page.people.length === 9));
  const ids = pages.flatMap((page) => page.people.map((person) => person.id));
  assert.equal(new Set(ids).size, 36);
  assert.deepEqual(
    ids,
    members.map((person) => person.id)
  );
});

test('identity and nickname narrow the same result set and clamp an out-of-range page', () => {
  const result = directoryPage(members, '正式成员', '  mOCHI ', 6);
  assert.equal(result.current, 1);
  assert.deepEqual(
    result.people.map((p) => p.id),
    ['guest']
  );
  const miss = directoryPage(members, '其他亲友', '白桃', 1);
  assert.deepEqual(miss, { total: 0, current: 1, totalPages: 0, people: [] });
  assert.deepEqual(
    directoryPage(members, '其他亲友', '薄荷', 1).people.map((p) => p.name),
    ['薄荷拿铁']
  );
});
