import { findHelpCardPlacement } from '../../../components/site-help/help-placement';

// Measure only the inert example inside this dialog, never the document behind it.
export function follow(stage: HTMLDialogElement, spot: HTMLButtonElement, tip: HTMLElement) {
  const panel = stage.querySelector<HTMLElement>('[data-demo-panel][inert]')!;
  const control = panel.querySelector<HTMLElement>('[data-demo-highlight]')!;
  const target = control.querySelector<HTMLElement>('[data-demo-point]') ?? control;

  function measure() {
    const width = stage.clientWidth;
    const height = stage.clientHeight;
    const split = width > panel.clientWidth;

    const block = !split && target.offsetHeight + 2 * (tip.scrollHeight + 40) > height ? 'start' : 'center';
    // Scroll only the illustration, leaving the original list and its saved position untouched.
    const offset = target.getBoundingClientRect().top - panel.getBoundingClientRect().top;
    if (!target.closest('aside'))
      panel.scrollTop += offset - (block === 'start' ? 16 : (height - target.offsetHeight) / 2);
    else panel.scrollTop = 0;
    const bounds = target.getBoundingClientRect();
    const left = Math.max(4, bounds.left - 6);
    const top = Math.max(4, bounds.top - 6);
    const right = Math.min(panel.clientWidth - 4, bounds.right + 6);
    const bottom = Math.min(height - 4, bounds.bottom + 6);
    Object.assign(spot.style, {
      left: left + 'px',
      top: top + 'px',
      width: right - left + 'px',
      height: bottom - top + 'px'
    });

    const placement = findHelpCardPlacement({
      target: { left, top, right, bottom },
      viewport: { left: 0, top: 0, right: width, bottom: height },
      width: 356,
      height: tip.scrollHeight,
      gap: 14,
      minWidth: 238,
      minHeight: 146
    });
    const box = split
      ? {
          left: panel.clientWidth + 12,
          top: Math.max(12, (height - tip.scrollHeight) / 2),
          width: width - panel.clientWidth - 24,
          maxHeight: height - 24
        }
      : (placement ?? {
          left: 12,
          top: height - Math.min(tip.scrollHeight, height * 0.52) - 12,
          width: Math.min(356, width - 24),
          maxHeight: height * 0.52
        });
    Object.assign(tip.style, {
      left: box.left + 'px',
      top: box.top + 'px',
      width: box.width + 'px',
      maxHeight: box.maxHeight + 'px'
    });
  }
  measure();
  const resize = new ResizeObserver(measure);
  resize.observe(stage);
  resize.observe(panel);
  resize.observe(target);
  resize.observe(tip);
  return () => resize.disconnect();
}
