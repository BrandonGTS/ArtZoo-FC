import { ConfigProvider } from 'antd';
import type { ReactNode } from 'react';
import { artzooTheme } from '../../../components/astra-theme';
import PaperModal from '../../../components/ui/paper-modal';
import create from '../activities/create-activity-dialog.module.css';
import home from '../home/home-preview.module.css';
import controls from '../preview-icon-controls.module.css';
import s from './album-dialog.module.css';

export default function AlbumDialog({
  title,
  children,
  close,
  open = true,
  busy = false,
  afterClose
}: {
  title: string;
  children: ReactNode;
  close(): void;
  open?: boolean;
  busy?: boolean;
  afterClose?(): void;
}) {
  return (
    <ConfigProvider theme={artzooTheme} button={{ autoInsertSpace: false }}>
      <PaperModal
        open={open}
        title={title}
        width={1040}
        footer={null}
        closable={false}
        keyboard={!busy}
        mask={{ closable: !busy }}
        onCancel={close}
        afterClose={afterClose}
        className={[home.previewDialog, create.modal, s.dialog].join(' ')}
        classNames={{
          container: [create.frame, home.previewScrollbar, s.sheet].join(' '),
          header: home.cardAssistiveText,
          mask: create.mask
        }}
      >
        <div data-pause-page-wheel="">
          <div className={create.toolbar + ' ' + s.toolbar}>
            <h2>{title}</h2>
            <button
              type="button"
              className={controls.close + ' ' + create.close}
              aria-label="关闭"
              disabled={busy}
              onClick={close}
            >
              <span className={controls.closeIcon} aria-hidden="true" />
            </button>
          </div>
          {children}
        </div>
      </PaperModal>
    </ConfigProvider>
  );
}
