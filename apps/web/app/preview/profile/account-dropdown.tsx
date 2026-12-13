import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode
} from 'react';
import { createPortal } from 'react-dom';
import type Dropdown from 'flowbite/lib/esm/components/dropdown';
import { artzooTheme } from '../../../components/providers';
import home from '../home/home-preview.module.css';
import s from './account.module.css';

const palette = {
  '--menu-error': artzooTheme.token?.colorError,
  '--menu-warning': artzooTheme.token?.colorWarning
} as CSSProperties;

type Props = {
  label: string;
  trigger: ReactNode;
  variant: 'menu' | 'inbox' | 'greeting';
  children: (close: () => void) => ReactNode;
};

// Keep the popup outside the scrolling, transformed preview screen. Each incoming
// screen owns separate instances, even while the previous one is animating out.
export default function AccountDropdown({ label, trigger, variant, children }: Props) {
  const id = useId();
  const [button, setButton] = useState<HTMLButtonElement | null>(null);
  const popup = useRef<HTMLDivElement>(null);
  const [dropdown, setDropdown] = useState<Dropdown | 'loading' | 'error'>('loading');
  const menu = typeof dropdown === 'object' ? dropdown : null;
  const [open, setOpen] = useState(false);
  const first = useRef(true);

  useEffect(() => {
    const element = popup.current;
    if (!button || !element) return;
    let disposed = false;
    let instance: Dropdown | undefined;
    // Flowbite's root entry also registers unrelated components on window.load.
    import('flowbite/lib/esm/components/dropdown')
      .then(({ default: Dropdown }) => {
        if (disposed) return;
        instance = new Dropdown(element, button, {
          placement: 'bottom-end',
          offsetDistance: variant === 'greeting' ? 14 : 10,
          offsetSkidding: 12, // compensate for the viewport gutter around the popup
          onShow: () => setOpen(true),
          onHide: () => setOpen(false)
        });
        setDropdown(instance);
      })
      .catch(() => {
        if (!disposed) setDropdown('error');
      });
    return () => {
      disposed = true;
      // hide also releases Flowbite's body click listener.
      if (instance?.isVisible()) instance.hide();
      instance?.destroyAndRemoveInstance();
    };
  }, [button, variant]);

  useLayoutEffect(() => {
    if (!open) return;
    const panel = popup.current;
    if (!panel || !button || !menu) return;
    const items = panel.querySelectorAll<HTMLButtonElement>('[role="menuitem"]');
    const start = panel.querySelector<HTMLButtonElement>('[data-greetings] button') ?? items[0];
    (first.current ? start : items[items.length - 1])?.focus({ preventScroll: true });
    first.current = true;
    if (variant !== 'greeting') return;

    const position = () => {
      const rect = button.getBoundingClientRect();
      const below = window.innerHeight - rect.bottom;
      const space = below >= 360 ? below : Math.max(rect.top, below);
      panel.style.setProperty('--greet-space', space - 24 + 'px');
      // Flowbite measures before React mounts the sticker grid.
      void menu._popperInstance.update();
    };
    position();
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
    return () => {
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', position, true);
    };
  }, [open, button, variant, menu]);

  function close() {
    menu?.hide();
    button?.focus({ preventScroll: true });
  }

  if (dropdown === 'error') {
    return (
      <button type="button" onClick={() => window.location.reload()}>
        {label}加载失败，刷新重试
      </button>
    );
  }

  return (
    <>
      <button
        ref={setButton}
        style={palette}
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={id}
        disabled={!menu}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
          event.preventDefault();
          first.current = event.key === 'ArrowDown';
          if (menu && !menu.isVisible()) menu.show();
        }}
      >
        {trigger}
      </button>
      {button &&
        createPortal(
          <div
            id={id}
            ref={popup}
            style={palette}
            className={home.previewDialog + ' ' + s.popup + ' hidden'}
            role="menu"
            tabIndex={-1}
            aria-label={label}
            onKeyDown={(event) => {
              const key = event.key;
              if (key === 'Tab' || key === 'Escape') {
                if (key === 'Escape') event.preventDefault();
                close();
                return;
              }
              const grid = (event.target as HTMLElement).closest('[data-greetings]');
              if (
                !['Home', 'End', 'ArrowUp', 'ArrowDown'].includes(key) &&
                !(grid && ['ArrowLeft', 'ArrowRight'].includes(key))
              )
                return;
              event.preventDefault();
              const items = Array.from(
                event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')
              );
              const index = items.findIndex((item) => item === document.activeElement);
              const step = key === 'ArrowUp' || key === 'ArrowLeft' ? -1 : 1;
              let next = (index + step + items.length) % items.length;
              if (grid && (key === 'ArrowUp' || key === 'ArrowDown')) {
                // The close button precedes the two rows of three stickers.
                next = index + step * 3;
                if (next < 1 || next >= items.length) next = 0;
              }
              if (key === 'Home') next = 0;
              if (key === 'End' || (key === 'ArrowUp' && index < 0)) next = -1;
              items.at(next)?.focus();
            }}
          >
            <div className={s[variant]}>{open && children(close)}</div>
          </div>,
          button.ownerDocument.body
        )}
    </>
  );
}
