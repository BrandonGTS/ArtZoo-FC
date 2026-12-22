import { useId, type ReactNode } from 'react';
import { artzooTheme } from '../../components/astra-theme';
import controlStyles from './preview-icon-controls.module.css';
import homeStyles from './home/home-preview.module.css';
import styles from './activities/create-activity-dialog.module.css';

export const controlTheme = {
  ...artzooTheme,
  token: { ...artzooTheme.token, fontFamily: 'var(--artzoo-body-font, system-ui, sans-serif)' }
};

export const creationDialog = {
  width: 1200,
  footer: null,
  closable: false,
  className: homeStyles.previewDialog + ' ' + styles.modal,
  classNames: {
    container: styles.frame + ' ' + homeStyles.previewScrollbar,
    header: homeStyles.cardAssistiveText,
    mask: styles.mask
  }
};

export function CreationToolbar({
  children,
  label,
  busy,
  onClose
}: {
  children?: ReactNode;
  label: string;
  busy: boolean;
  onClose(): void;
}) {
  return (
    <div className={styles.toolbar}>
      {children && <div className={controlStyles.menu}>{children}</div>}
      <button
        type="button"
        className={controlStyles.close + ' ' + styles.close}
        aria-label={label}
        disabled={busy}
        onClick={onClose}
      >
        <span className={controlStyles.closeIcon} aria-hidden="true" />
      </button>
    </div>
  );
}

export function Choices<T extends string>({
  label,
  value,
  options,
  onChange,
  wide = false
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string; icon?: string; disabled?: boolean }[];
  onChange(value: T): void;
  wide?: boolean;
}) {
  const name = useId();
  return (
    <fieldset className={styles.choices}>
      <legend>{label}</legend>
      <div className={wide ? styles.kindOptions : styles.options}>
        {options.map((option) => (
          <label key={option.value}>
            <input
              type="radio"
              name={name}
              disabled={option.disabled}
              checked={value === option.value}
              onChange={() => onChange(option.value)}
            />
            <span>
              {option.icon && (
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d={option.icon} />
                </svg>
              )}
              {option.label}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
