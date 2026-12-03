'use client';

import Uppy from '@uppy/core';
import ImageEditor from '@uppy/image-editor';
import zhCN from '@uppy/locales/lib/zh_CN';
import { useUppyEvent, useUppyState } from '@uppy/react';
import Dashboard from '@uppy/react/dashboard';
import { Button } from 'antd';
import { useEffect, useState } from 'react';
import '@uppy/core/css/style.min.css';
import '@uppy/dashboard/css/style.min.css';
import '@uppy/image-editor/css/style.min.css';
import styles from './album-preview.module.css';

export default function AlbumUploadDashboard({
  open,
  onCancel,
  onUpload
}: {
  open: boolean;
  onCancel: () => void;
  onUpload: (files: File[]) => void;
}) {
  const [uppy] = useState(() =>
    new Uppy({
      locale: {
        ...zhCN,
        strings: {
          ...zhCN.strings,
          dropPasteFiles: '将照片拖到这里 %{browseFiles}',
          browseFiles: '选择照片',
          xFilesSelected: { 0: '已选 %{smart_count} 张' },
          youCanOnlyUploadFileTypes: '请选择图片文件。'
        }
      },
      restrictions: { allowedFileTypes: ['image/*'] }
    }).use(ImageEditor)
  );
  const count = useUppyState(uppy, (state) => Object.keys(state.files).length);
  const [editing, setEditing] = useState(false);
  useUppyEvent(uppy, 'file-editor:start', () => setEditing(true));
  useUppyEvent(uppy, 'file-editor:complete', () => setEditing(false));
  useUppyEvent(uppy, 'file-editor:cancel', () => setEditing(false));
  useUppyEvent(uppy, 'cancel-all', () => setEditing(false));

  useEffect(() => {
    if (!open) uppy.cancelAll();
  }, [open, uppy]);

  return (
    <div className={styles.uploadDashboard}>
      <Dashboard
        uppy={uppy}
        width="100%"
        height="min(20rem, 48dvh)"
        hideCancelButton
        disableStatusBar
        singleFileFullScreen={false}
        proudlyDisplayPoweredByUppy={false}
      />
      <div className={styles.uploadFooter} style={{ visibility: editing ? 'hidden' : undefined }}>
        <Button onClick={onCancel}>取消</Button>
        <Button
          type="primary"
          disabled={!count || editing}
          onClick={() =>
            onUpload(
              uppy.getFiles().flatMap(({ data, name }) => {
                if (!(data instanceof Blob)) return [];
                return [data instanceof File ? data : new File([data], name, { type: data.type })];
              })
            )
          }
        >
          {count ? `上传 ${count} 张` : '上传'}
        </Button>
      </div>
    </div>
  );
}
