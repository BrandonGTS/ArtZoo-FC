import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import type { ReactNode } from 'react';
import DetailModal from '../detail-modal';
import { creationDialog, CreationToolbar, controlTheme } from '../creation-controls';
import s from './album-dialog.module.css';

export default function AlbumDialog({
  title,
  children,
  close,
  busy
}: {
  title: string;
  children: ReactNode;
  close(): void;
  busy: boolean;
}) {
  return (
    <DetailModal
      {...creationDialog}
      open
      title={title}
      keyboard={!busy}
      mask={{ closable: !busy }}
      onCancel={close}
      classNames={{
        ...creationDialog.classNames,
        container: creationDialog.classNames.container + ' ' + s.sheet
      }}
    >
      <ConfigProvider theme={controlTheme} locale={zhCN} button={{ autoInsertSpace: false }}>
        <CreationToolbar label={'关闭' + title} busy={busy} onClose={close} />
        {children}
      </ConfigProvider>
    </DetailModal>
  );
}
