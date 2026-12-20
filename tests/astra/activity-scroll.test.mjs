import { test } from 'node:test';
import assert from 'node:assert/strict';
import { activityScrollPair } from '../../apps/web/app/preview/activities/activity-scroll.ts';

const region = () => ({ scrollTop: 0, clientHeight: 868, scrollHeight: 1608 });

test('键盘持续滚动时，迟一帧的浮条事件不会把详情拉回旧位置', () => {
  const sync = activityScrollPair(),
    content = region(),
    bar = region();
  for (const position of [2, 9, 17, 83, 394, 740, 737, 300, 12, 0]) {
    content.scrollTop = position;
    if (position !== 2) sync(bar, content);
    assert.equal(content.scrollTop, position);
    sync(content, bar);
    assert.equal(bar.scrollTop, position);
  }
});

test('用户直接操作浮条优先，双向同步随鼠标切换，不吞并更新后的滚动', () => {
  const sync = activityScrollPair(),
    content = region(),
    bar = region();
  content.scrollTop = 80;
  sync(content, bar);
  bar.scrollTop = 170;
  sync(bar, content);
  assert.equal(content.scrollTop, 170);
  bar.scrollTop = 340;
  sync(content, bar);
  assert.equal(bar.scrollTop, 340);
  sync(bar, content);
  assert.equal(content.scrollTop, 340);
  content.scrollTop = 50;
  sync(content, bar);
  assert.equal(bar.scrollTop, 50);
});

test('重新布局按正文当前范围同步，弹性越界不带到对面，独立弹窗不共享事件', () => {
  const sync = activityScrollPair(),
    content = region(),
    bar = region();
  bar.scrollTop = 600;
  sync(bar, content);
  content.scrollHeight -= 200;
  sync(content, bar, true);
  assert.equal(bar.scrollTop, 540);
  const next = region();
  activityScrollPair()(bar, next);
  assert.equal(next.scrollTop, 540);
  content.scrollTop = -12;
  sync(content, bar);
  assert.equal(bar.scrollTop, 0);
});
