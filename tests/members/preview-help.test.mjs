import test from 'node:test';
import assert from 'node:assert/strict';
import {
  lessons,
  examplePanel,
  nextExample,
  opensExample,
  helpTopics,
  searchLessons,
  targets
} from '../../apps/web/app/preview/help/lessons.ts';
import { getPreviewPage, getStandalonePage, previewPages } from '../../apps/web/app/preview/preview-pages.ts';

const activity = lessons.find(({ id }) => id === 'activities');
const binding = lessons.find(({ id }) => id === 'qq');

test('each main page has a tutorial and every lesson opens a known local example', () => {
  const ids = new Set(lessons.map(({ id }) => id));
  assert.equal(ids.size, lessons.length);
  for (const page of previewPages) assert.ok(ids.has(page.id));
  for (const { page, steps } of lessons) {
    const path = '/preview/' + page;
    assert.ok(getPreviewPage(path) || getStandalonePage(path));
    assert.ok(steps.length > 1);
    for (const [target] of steps) assert.ok(targets[target]);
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

test('search reaches folded topics, with no tutorials for routine sign-in or password tasks', () => {
  const initial = helpTopics('home', '', false);
  assert.ok(!initial.rows.includes(binding));
  assert.deepEqual(helpTopics('home', '绑定 QQ', false).rows, [binding]);
  assert.deepEqual(helpTopics('home', '  ', false), initial);
  for (const query of ['登录', '注册', '怎么改密码', '忘记密码', '找回密码', '短信', '验证码']) {
    assert.deepEqual(searchLessons(query), [], query);
  }
});

test('rebuilding an example never clicks the highlighted control, even if it opens a menu', () => {
  const home = lessons.find(({ id }) => id === 'home');
  assert.equal(nextExample(home.steps, 0, home.steps.length - 1), -1);
  assert.equal(nextExample(activity.steps, 0, 1), -1);
  assert.equal(nextExample(activity.steps, 0, 4), 1);
  assert.equal(nextExample(activity.steps, 2, 4), 3);
  assert.equal(nextExample(activity.steps, 4, 4), -1);
  assert.deepEqual(
    binding.steps.filter(opensExample).map(([key]) => key),
    ['menu', 'settings', 'groups']
  );
  for (const name of ['confirm', 'issue', 'submit', 'publish', 'pin', 'withdraw', 'like', 'code', 'wave']) {
    assert.equal(opensExample([name]), false);
  }
});

test('every guide can step forward and backward between local panels, with one current target', () => {
  for (const { id, steps } of lessons) {
    const indices = [...steps.keys()];
    for (const index of [...indices, ...indices.reverse()]) {
      const panel = examplePanel(steps, index);
      assert.equal(panel.filter(([target]) => target === steps[index][0]).length, 1, id);
      const start = steps.indexOf(panel[0]);
      if (start) assert.ok(opensExample(steps[start - 1]), id);
      assert.ok(!panel.slice(0, -1).some(opensExample), id);
    }
  }
  assert.deepEqual(
    examplePanel(activity.steps, 4).map(([key]) => key),
    ['confirm']
  );
  assert.deepEqual(
    examplePanel(activity.steps, 3).map(([key]) => key),
    ['times', 'seat']
  );
  assert.deepEqual(
    examplePanel(binding.steps, 4).map(([key]) => key),
    ['group', 'issue']
  );
  assert.deepEqual(
    examplePanel(binding.steps, 0).map(([key]) => key),
    ['menu']
  );
});
