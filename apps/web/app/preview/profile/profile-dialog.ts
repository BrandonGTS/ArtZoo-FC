import type { KeyboardEvent } from 'react';
import home from '../home/home-preview.module.css';
import ticket from '../lotteries/tickets.module.css';
import s from './profile-dialog.module.css';

export const profileDialog = {
  className: [home.previewDialog, ticket.palette, s.dialog].join(' '),
  classNames: {
    container: s.sheet,
    header: s.header,
    title: s.title,
    close: s.close,
    body: s.body,
    footer: s.footer
  }
};

// The menu can still be fading out when its dialog already has focus.
// Only use on the two top-level, button-only screens opened from that menu.
export function menuDialogKeys(dismiss: () => void) {
  return {
    onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
      if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing) return;
      if (
        !(event.target instanceof Element) ||
        event.target.closest('[role="dialog"]') !== event.currentTarget.querySelector('[role="dialog"]')
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      dismiss();
    }
  };
}
