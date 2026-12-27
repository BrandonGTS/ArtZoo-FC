export type Point = { x: number; y: number };
export type View = Point & { scale: number };
export type Size = { width: number; height: number };
export const fitted: View = { x: 0, y: 0, scale: 1 };

export function fitImage(photo: Size, screen: Size) {
  const ratio = Math.min(1, screen.width / photo.width, screen.height / photo.height);
  return { width: photo.width * ratio, height: photo.height * ratio };
}

function bound(value: number, extent: number) {
  const limit = Math.max(0, extent / 2);
  if (limit === 0) return 0;
  return Math.max(-limit, Math.min(limit, value));
}

// Coordinates are relative to the center of the viewport. Keep the point
// under the fingers stationary, except when it would expose an empty edge.
export function transformView(
  start: View,
  scale: number,
  anchor: Point,
  target: Point,
  image: Size,
  screen: Size
) {
  const next = Math.min(16, Math.max(1, scale));
  if (next === 1) return fitted;
  const factor = next / start.scale;
  return {
    scale: next,
    x: bound(target.x + (start.x - anchor.x) * factor, image.width * next - screen.width),
    y: bound(target.y + (start.y - anchor.y) * factor, image.height * next - screen.height)
  };
}

export function viewportBox(view: View, image: Size, screen: Size) {
  const width = image.width * view.scale,
    height = image.height * view.scale;
  return {
    left: Math.max(0, 0.5 - (screen.width / 2 + view.x) / width),
    top: Math.max(0, 0.5 - (screen.height / 2 + view.y) / height),
    width: Math.min(1, screen.width / width),
    height: Math.min(1, screen.height / height)
  };
}

export function swipeAction(dx: number, dy: number, zoomed: boolean, multi: boolean) {
  if (zoomed || multi) return;
  if (Math.abs(dx) > Math.max(48, Math.abs(dy) * 1.3)) return dx < 0 ? 'next' : 'previous';
  if (dy > Math.max(80, Math.abs(dx) * 1.4)) return 'close';
}
