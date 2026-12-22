'use client';

import type { ModalProps } from 'antd';
import PaperModal from '../../components/ui/paper-modal';

// Reading a detail never implies a default action.
export default function DetailModal(props: Omit<ModalProps, 'panelRef'>) {
  return <PaperModal {...props} focusPanel />;
}
