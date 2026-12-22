import type { CSSProperties, ReactNode } from 'react';
import OperationMenu from '../../../components/operation-menu';
import { artzooTheme } from '../../../components/astra-theme';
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

// Let the sticker grid fit above or below the profile button on short screens.
function fitGreeting(panel: HTMLDivElement | null, button: HTMLButtonElement | null) {
  if (!panel || !button) return;
  const measure = () => {
    const rect = button.getBoundingClientRect();
    const below = window.innerHeight - rect.bottom;
    const space = below >= 360 ? below : Math.max(rect.top, below);
    panel.style.setProperty('--greet-space', space - 24 + 'px');
  };
  measure();
  window.addEventListener('resize', measure);
  window.addEventListener('scroll', measure, true);
  return () => {
    window.removeEventListener('resize', measure);
    window.removeEventListener('scroll', measure, true);
  };
}

export default function AccountDropdown({ label, trigger, variant, children }: Props) {
  const greeting = variant === 'greeting';
  return (
    <OperationMenu
      label={label}
      icon={trigger}
      panel={{
        style: palette,
        align: { offset: [0, greeting ? 14 : 10], overflow: { shiftX: true, adjustY: true } },
        render: (close, button) => (
          <div
            className={home.previewDialog + ' ' + s.popup}
            ref={greeting ? (panel) => fitGreeting(panel, button.current) : undefined}
          >
            <div className={s[variant]}>{children(close)}</div>
          </div>
        )
      }}
    />
  );
}
