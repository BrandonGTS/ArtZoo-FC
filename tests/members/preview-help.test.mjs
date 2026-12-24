import test from 'node:test';
import assert from 'node:assert/strict';
import { lessons, helpTopics, searchLessons } from '../../apps/web/app/preview/help/lessons.ts';
import { getPreviewPage, getStandalonePage, previewPages } from '../../apps/web/app/preview/preview-pages.ts';

const activity = lessons.find(({ id }) => id === 'activities');
import { guideTarget, sequence } from '../../apps/web/app/preview/help/spotlight.ts';
import { simulate } from '../../apps/web/app/preview/help/simulate.ts';

test('each main page has a tutorial and every lesson opens a known local example', () => {
  const ids = new Set(lessons.map(({ id }) => id));
  assert.equal(ids.size, lessons.length);
  for (const page of previewPages) assert.ok(ids.has(page.id));
  for (const { page, steps } of lessons) {
    const path = '/preview/' + page;
    assert.ok(getPreviewPage(path) || getStandalonePage(path));
    assert.ok(steps.length > 1);
    for (const [target] of steps) assert.ok(guideTarget(target), target);
  }
});

test('search matches lesson content and titles without exposing internal selectors', () => {
  assert.deepEqual(
    searchLessons('  qq  ').map(({ id }) => id),
    ['qq']
  );
  assert.ok(searchLessons('报名截止').includes(activity));
  assert.equal(searchLessons('如何报名')[0], activity);
  assert.equal(searchLessons('活动报名')[0], activity);
  assert.equal(searchLessons('消息')[0].id, 'messages');
  assert.equal(searchLessons('处罚与申诉')[0].id, 'activity-penalties');

  assert.deepEqual(searchLessons('data-guide'), []);
  assert.deepEqual(searchLessons('不存在的攻略'), []);
  assert.deepEqual(searchLessons('   '), lessons);
});

test('common phrases lead to the relevant task, keeping the full directory in its original order', () => {
  const order = lessons.map(({ id }) => id);
  for (const [query, expected] of [
    ['我想报名活动', 'activities'],
    ['怎样创建活动？', 'host'],
    ['退出活动', 'my-activities'],
    ['换位', 'my-activities'],
    ['怎么绑定QQ', 'qq'],
    ['解绑 qq', 'qq'],
    ['账号设置', 'qq'],
    ['发日常', 'daily'],
    ['怎么评论', 'daily'],
    ['中奖', 'lotteries']
  ]) {
    assert.equal(searchLessons(query)[0]?.id, expected, query);
  }
  assert.deepEqual(
    searchLessons('').map(({ id }) => id),
    order
  );
});

test('show just six other topics by default, without duplicating the current recommendation', () => {
  for (const { id } of lessons) {
    const compact = helpTopics(id, '', false);
    const full = helpTopics(id, '', true);
    assert.equal(compact.featured.id, id);
    assert.equal(compact.rows.length, 6);
    assert.deepEqual(compact.rows, full.rows.slice(0, 6));
    assert.deepEqual(
      full.rows,
      lessons.filter((lesson) => lesson.id !== id)
    );
  }
  assert.equal(helpTopics(undefined, '', false).featured.id, 'home');
  assert.equal(helpTopics('unknown', '', false).featured.id, 'home');
});

test('practice topics respect permissions and commands are never replayed by navigation', () => {
  const all = (audience) => helpTopics('home', '', true, 'NONE', audience).rows.map((x) => x.id);
  assert.ok(all('guest').includes('visitor'));
  assert.ok(!all('guest').includes('qq'));
  assert.ok(!all('friend').includes('host'));
  assert.ok(all('friend').includes('activities'));
  assert.ok(all('member').includes('draw'));
  for (const lesson of lessons)
    for (const index of lesson.steps.keys()) {
      const chain = sequence(lesson, index);
      assert.equal(chain.at(-1), lesson.steps[index][0]);
      for (const key of chain.slice(0, -1))
        assert.ok(!['publish', 'issue', 'confirm', 'withdraw', 'prizes', 'pin', 'like'].includes(key));
    }
});
test('practice routes fail closed and only reserve available seats', () => {
  const request = (path, body) => simulate('NONE', '/api/astra/' + path, body);
  assert.throws(() => request('auth/code', {}));
  assert.throws(() => request('management/tasks'));
  assert.throws(() => simulate('FRIEND', '/api/astra/wishes/publish', {}));
  const row = request('activities').items[0];
  assert.throws(() => request('activities/register', { id: row.id, seatId: row.registrationSeats[0].id }));
  const booked = request('activities/register', { id: row.id, seatId: row.registrationSeats[2].id });
  assert.equal(booked.registration.seatNumber, 3);
  assert.equal(request('activities/detail?id=' + row.id).registration.seatNumber, 3);
  assert.equal(request('activities/withdraw', { id: row.id }).registration, undefined);
});
