import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';

const query =
  '(width < 37.5rem), (pointer: coarse) and (orientation: landscape) and (height <= 31rem) and (width < 60rem)';
function listen(update: () => void) {
  const media = matchMedia(query);
  media.addEventListener('change', update);
  return () => media.removeEventListener('change', update);
}

export function useLotteryPhone(active = true) {
  const phone = useSyncExternalStore(
    listen,
    () => matchMedia(query).matches,
    () => false
  );
  const toolbar = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const view = window.visualViewport;
    const host = toolbar.current?.closest<HTMLElement>('.ant-modal');
    if (!view || !host || !phone || !active) return;
    const update = () => {
      if (view.scale !== 1) return;
      host.style.setProperty('--lottery-height', view.height + 'px');
      host.style.setProperty('--lottery-top', view.offsetTop + 'px');
      const field = document.activeElement;
      if (field instanceof HTMLElement && host.contains(field) && field.matches('input,textarea'))
        field.scrollIntoView({ block: 'nearest' });
    };
    update();
    view.addEventListener('resize', update);
    view.addEventListener('scroll', update);
    return () => {
      view.removeEventListener('resize', update);
      view.removeEventListener('scroll', update);
      host.style.removeProperty('--lottery-height');
      host.style.removeProperty('--lottery-top');
    };
  }, [phone, active]);
  return { phone, toolbar };
}
