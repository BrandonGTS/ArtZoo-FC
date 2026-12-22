'use client';

import { useLayoutEffect, useState, type ComponentPropsWithRef } from 'react';
import Image from 'next/image';
import { Modal, type ModalProps } from 'antd';
import s from './paper-modal.module.css';

function CloseIcon() {
  return <Image className={s.icon} src="/artzoo/albums/close.svg" alt="" width={20} height={20} />;
}

type CloseProps = Omit<ComponentPropsWithRef<'button'>, 'children' | 'className'> & { 'aria-label': string };

// Native dialogs and sticky toolbars use the same control as a regular paper dialog.
export function DialogCloseButton(props: CloseProps) {
  return (
    <button type="button" {...props} className={s.close}>
      <CloseIcon />
    </button>
  );
}

type PaperModalProps = Omit<ModalProps, 'panelRef'> & { focusPanel?: boolean };

export default function PaperModal({
  className = '',
  closable,
  open,
  style,
  focusable,
  focusPanel = false,
  ...props
}: PaperModalProps) {
  const [panel, attach] = useState<HTMLDivElement | null>(null);

  // Start on the panel before the trap picks the close button. Keep a form's
  // explicit focus and don't move focus on subsequent content updates.
  useLayoutEffect(() => {
    if (open && panel && (focusPanel || !panel.contains(document.activeElement))) {
      panel.focus({ preventScroll: true });
    }
  }, [open, panel, focusPanel]);

  return (
    <Modal
      centered
      {...props}
      open={open}
      panelRef={attach}
      focusable={{ ...focusable, trap: !!panel && focusable?.trap !== false }}
      style={{ ...style, outlineWidth: 0 }}
      className={s.modal + ' ' + className}
      closable={
        closable === false ? false : { 'aria-label': '关闭', ...(typeof closable === 'object' && closable) }
      }
      closeIcon={<CloseIcon />}
    />
  );
}
