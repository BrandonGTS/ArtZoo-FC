import { useLayoutEffect, type RefObject } from 'react';

export const phoneSheet =
  '(width < 37.5rem), (pointer: coarse) and (orientation: landscape) and (height <= 31rem) and (width < 60rem)';

// The keyboard can reduce the visual viewport without changing the layout viewport.
export function usePaperViewport(ref: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const viewport = window.visualViewport;
    const host = ref.current?.closest<HTMLElement>('.ant-modal, [data-detail-layer], [data-compose-layer]');
    if (!host || !viewport) return;
    const mobile = matchMedia(phoneSheet);
    const update = () => {
      if (!mobile.matches || viewport.scale !== 1) return;
      host.style.setProperty('--wish-height', viewport.height + 'px');
      host.style.setProperty('--wish-top', viewport.offsetTop + 'px');
      const field = document.activeElement;
      if (
        field instanceof HTMLElement &&
        host.contains(field) &&
        field.matches('input,textarea,[contenteditable=true]')
      )
        field.scrollIntoView({ block: 'nearest' });
    };
    update();
    mobile.addEventListener('change', update);
    viewport.addEventListener('resize', update);
    viewport.addEventListener('scroll', update);
    return () => {
      mobile.removeEventListener('change', update);
      viewport.removeEventListener('resize', update);
      viewport.removeEventListener('scroll', update);
      host.style.removeProperty('--wish-height');
      host.style.removeProperty('--wish-top');
    };
  }, [ref]);
}
