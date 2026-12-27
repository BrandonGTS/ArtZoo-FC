import assert from 'node:assert/strict';
import test from 'node:test';
import {
  fitted,
  fitImage,
  transformView,
  viewportBox,
  swipeAction
} from '../../apps/web/app/preview/album/photo-gestures.ts';

const screen = { width: 390, height: 844 };
const photo = { width: 1600, height: 800 };
const image = fitImage(photo, screen);
const center = { x: 0, y: 0 };

test('全图适应横竖屏，不裁剪，也不放大小图', () => {
  assert.deepEqual(image, { width: 390, height: 195 });
  assert.deepEqual(fitImage(photo, { width: 844, height: 390 }), { width: 780, height: 390 });
  assert.deepEqual(fitImage(image, screen), image);
  assert.deepEqual(fitImage({ width: 180, height: 200 }, screen), { width: 180, height: 200 });
});
test('双指缩放跟随触点，移动到边缘时限制位移，缩回全图时归位', () => {
  const view = transformView(fitted, 2, { x: 60, y: 10 }, { x: 80, y: 10 }, image, screen);
  assert.deepEqual(view, { x: -40, y: 0, scale: 2 });
  const edge = transformView(view, 2, center, { x: 800, y: -900 }, image, screen);
  assert.deepEqual(viewportBox(edge, image, screen), { left: 0, top: 0, width: 0.5, height: 1 });
  assert.equal(
    viewportBox(transformView(edge, 2, center, { x: -800, y: 0 }, image, screen), image, screen).left,
    0.5
  );
  assert.deepEqual(transformView(edge, 0.5, center, center, image, screen), fitted);
});
test('全图允许横滑和下滑，拒绝斜滑、轻微移动、放大拖动和多指误触', () => {
  assert.equal(swipeAction(-100, 5, false, false), 'next');
  assert.equal(swipeAction(100, 5, false, false), 'previous');
  assert.equal(swipeAction(0, 110, false, false), 'close');
  for (const [dx, dy] of [
    [100, 100],
    [5, 6],
    [0, -150]
  ])
    assert.equal(swipeAction(dx, dy, false, false), undefined);
  for (const [dx, dy] of [
    [0, 150],
    [-160, 0]
  ]) {
    assert.equal(swipeAction(dx, dy, true, false), undefined);
    assert.equal(swipeAction(dx, dy, false, true), undefined);
  }
});
