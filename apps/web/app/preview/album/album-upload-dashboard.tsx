'use client';

import Uppy from '@uppy/core';
import ImageEditor from '@uppy/image-editor';
import zhCN from '@uppy/locales/lib/zh_CN';
import { useUppyEvent, useUppyState } from '@uppy/react';
import Dashboard from '@uppy/react/dashboard';
import { Button } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { PHOTO_RULES } from '@artzoo/media/photo-contract';
import { ErrorNotice } from '../../../components/account/account-ui';
import { useOffline } from '../use-offline';
import '@uppy/core/css/style.min.css';
import '@uppy/dashboard/css/style.min.css';
import '@uppy/image-editor/css/style.min.css';
import styles from './album-preview.module.css';

// Decode one at a time. A corrupt photo must not silently enter the gallery.
async function readable(file: File) {
  const image = new Image();
  const url = URL.createObjectURL(file);
  try {
    image.src = url;
    await image.decode();
    return image.naturalWidth * image.naturalHeight <= PHOTO_RULES.maxPixels;
  } catch {
    return false;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export default function AlbumUploadDashboard({
  onCancel,
  onUpload
}: {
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
      restrictions: {
        allowedFileTypes: ['image/*'],
        minFileSize: 1,
        maxFileSize: PHOTO_RULES.maxBytes,
        maxNumberOfFiles: PHOTO_RULES.maxBatch
      }
    }).use(ImageEditor)
  );
  const count = useUppyState(uppy, (state) => Object.keys(state.files).length);
  const [editing, setEditing] = useState(false);
  const offline = useOffline();
  const [error, fail] = useState('');
  const [checking, setChecking] = useState(false);
  const active = useRef(false);
  useUppyEvent(uppy, 'file-removed', () => fail(''));
  useUppyEvent(uppy, 'file-editor:start', () => setEditing(true));
  useUppyEvent(uppy, 'file-editor:complete', () => setEditing(false));
  useUppyEvent(uppy, 'file-editor:cancel', () => setEditing(false));
  useUppyEvent(uppy, 'cancel-all', () => setEditing(false));

  useEffect(
    () => () => {
      active.current = false;
      uppy.cancelAll();
    },
    [uppy]
  );

  async function submit() {
    if (offline || active.current || editing || !count) return;
    active.current = true;
    setChecking(true);
    fail('');
    try {
      const files = uppy.getFiles().map(({ data, name }) => {
        if (!(data instanceof Blob)) throw new Error('Missing local image');
        return data instanceof File ? data : new File([data], name, { type: data.type });
      });
      for (const file of files) {
        const valid = await readable(file);
        if (!active.current || !navigator.onLine) return;
        if (!valid) return fail('无法读取「' + file.name + '」。请移除或更换这张照片，再试一次。');
      }
      onUpload(files);
    } catch {
      if (active.current) fail('照片未能上传，已保留所选文件。请重试。');
    } finally {
      if (active.current) setChecking(false);
      active.current = false;
    }
  }

  return (
    <div className={styles.uploadDashboard}>
      <div inert={checking}>
        <Dashboard
          uppy={uppy}
          width="100%"
          height="min(20rem, 48dvh)"
          hideCancelButton
          disableStatusBar
          singleFileFullScreen={false}
          proudlyDisplayPoweredByUppy={false}
        />
      </div>
      <div role="status" className={styles.uploadStatus}>
        {offline ? '网络已断开，所选照片仍在这里。请联网后再上传。' : checking ? '正在检查照片…' : null}
      </div>
      <ErrorNotice message={error} />
      <div className={styles.uploadFooter} style={{ visibility: editing ? 'hidden' : undefined }}>
        <Button onClick={onCancel}>取消</Button>
        <Button type="primary" disabled={!count || editing || checking || offline} onClick={submit}>
          {count ? `上传 ${count} 张` : '上传'}
        </Button>
      </div>
    </div>
  );
}
