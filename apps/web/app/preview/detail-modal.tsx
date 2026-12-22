'use client';

import type { ModalProps } from 'antd';
import { useLayoutEffect, useState } from 'react';
import PaperModal from '../../components/ui/paper-modal';

// Reading has no default action. Start on the non-tabbable panel itself
// before the trap chooses a button. Don't reset focus when content refreshes.
export default function DetailModal({ open, style, focusable, ...props }: ModalProps) {
  const [panel, attach] = useState<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    if (open) panel?.focus({ preventScroll: true });
  }, [open, panel]);
  return (
    <PaperModal
      {...props}
      open={open}
      panelRef={attach}
      focusable={{ ...focusable, trap: !!panel && focusable?.trap !== false }}
      style={{ ...style, outlineWidth: 0 }}
    />
  );
}
