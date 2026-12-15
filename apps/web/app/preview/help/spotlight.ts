import { findHelpCardPlacement } from '../../../components/site-help/help-placement';
import { visibleHelpTarget } from '../../../components/site-help/help-target';
import { targets, nextExample, type Step } from './lessons';

export type GuideStatus = 'waiting' | 'loading' | 'ready' | 'error';

// The frame owns a new copy of the preview. Replay only the lesson's explicit
// openers (menus, dialogs and draft choices), never submit a form or follow a link.
export function follow(
  frame: HTMLIFrameElement,
  tip: HTMLElement,
  steps: Step[],
  index: number,
  report: (state: GuideStatus) => void
) {
  const stage = tip.parentElement!;
  const spot = tip.previousElementSibling as HTMLElement;
  let active: HTMLElement | null = null;
  let animation = 0;
  let timeout = 0;
  let delay = 0;
  let size = '';
  let previous = '';
  function wait() {
    active = null;
    previous = '';
    report('waiting');
    // Fast transitions keep their button label and the currently positioned card.
    delay = window.setTimeout(() => report('loading'), 180);
    timeout = window.setTimeout(() => {
      cancelAnimationFrame(animation);
      clearTimeout(delay);
      report('error');
    }, 9000);
  }
  function measure() {
    // An example dialog may autofocus its own field after its entrance animation.
    if (document.activeElement === frame)
      tip.querySelector<HTMLButtonElement>('footer button:last-child')?.focus({ preventScroll: true });
    const doc = frame.contentDocument;
    if (active && !active.isConnected) wait();
    if (!doc || (!active && !doc.querySelector('[data-help-ready]'))) return;
    const opened = Number(frame.dataset.opened ?? 0);
    const prepare = active ? -1 : nextExample(steps, opened, index);
    if (prepare >= 0) {
      const opener = visibleHelpTarget(targets[steps[prepare]![0]], doc);
      if (opener?.matches('button[type="button"]:enabled')) {
        frame.dataset.opened = String(prepare + 1);
        opener.click();
      }
      return;
    }
    const target = active ?? visibleHelpTarget(targets[steps[index]![0]], doc);
    if (!target) return;
    const width = stage.clientWidth,
      height = stage.clientHeight;
    const split = width > frame.clientWidth;
    // The full instructions can wrap onto more lines than the loading message.
    const layout = [width, height, tip.scrollHeight].join();
    if (target !== active || size !== layout) {
      size = layout;
      const block = !split && target.offsetHeight + 2 * (tip.scrollHeight + 40) > height ? 'start' : 'center';
      target.scrollIntoView({ block, inline: 'nearest', behavior: 'instant' });
      // Keep the ring in view without writing styles on a still-hydrating preview.
      if (block === 'start' && target.getBoundingClientRect().top < 12)
        target.closest('[data-preview-page]')?.scrollBy({ top: -20, behavior: 'instant' });
    }
    const bounds = target.getBoundingClientRect();
    const left = Math.max(4, bounds.left - 6),
      top = Math.max(4, bounds.top - 6);
    const right = Math.min(frame.clientWidth - 4, bounds.right + 6),
      bottom = Math.min(height - 4, bounds.bottom + 6);
    if (right <= left || bottom <= top) {
      if (active) wait();
      return;
    }
    if (!active) {
      active = target;
      clearTimeout(timeout);
      clearTimeout(delay);
      report('ready');
      // The layout effect measures the new copy before showing the new target.
      return;
    }
    const key = [size, left, top, right, bottom].join();
    if (key === previous) return;
    previous = key;
    const placement = findHelpCardPlacement({
      target: { left, top, right, bottom },
      viewport: { left: 0, top: 0, right: width, bottom: height },
      width: 356,
      height: tip.scrollHeight,
      gap: 14,
      minWidth: 238,
      minHeight: 146
    });
    const box = placement ?? {
      left: 12,
      top: height - Math.min(tip.scrollHeight, height * 0.52) - 12,
      width: Math.min(356, width - 24),
      maxHeight: height * 0.52
    };
    function position(el: HTMLElement, x: number, y: number, w: number, h: number) {
      el.style.left = Math.round(x) + 'px';
      el.style.top = Math.round(y) + 'px';
      el.style.width = Math.round(w) + 'px';
      el.style[el === tip ? 'maxHeight' : 'height'] = Math.round(h) + 'px';
    }
    position(spot, left, top, right - left, bottom - top);
    if (split) {
      const x = frame.clientWidth + 12;
      position(tip, x, Math.max(12, (height - tip.scrollHeight) / 2), width - x - 12, height - 24);
    } else position(tip, box.left, box.top, box.width, box.maxHeight);
  }
  function watch() {
    animation = requestAnimationFrame(watch);
    measure();
  }
  // Reposition before paint if a breakpoint changes the card padding or frame width.
  const resize = new ResizeObserver(() => {
    if (active) measure();
  });
  resize.observe(stage);
  wait();
  watch();
  return {
    measure,
    dispose() {
      resize.disconnect();
      clearTimeout(timeout);
      clearTimeout(delay);
      cancelAnimationFrame(animation);
    }
  };
}
