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
import { errorDetail } from '../client';
import { usePreviewAccount } from '../profile/preview-account';
import { albumDraft, type UploadPhoto } from './album-viewer-client';
import { useOffline } from '../use-offline';
import '@uppy/core/css/style.min.css';
import '@uppy/dashboard/css/style.min.css';
import '@uppy/image-editor/css/style.min.css';
import styles from './album-preview.module.css';

// Decode one at a time. A corrupt photo must not silently enter the gallery.
async function readable(file: Blob, signal: AbortSignal) {
  const image = new Image();
  const url = URL.createObjectURL(file);
  const stop = () => image.removeAttribute('src');
  signal.addEventListener('abort', stop, { once: true });
  try {
    image.src = url;
    await image.decode();
    return image.naturalWidth * image.naturalHeight <= PHOTO_RULES.maxPixels;
  } catch {
    return false;
  } finally {
    signal.removeEventListener('abort', stop);
    URL.revokeObjectURL(url);
  }
}

export default function AlbumUploadDashboard({
  onCancel,
  version,
  onBusyChange,
  beforeUpload,
  onUpload
}: {
  onCancel: () => void;
  version: number;
  onBusyChange?(busy: boolean): void;
  beforeUpload?(signal: AbortSignal): Promise<void>;
  onUpload(photos: UploadPhoto[], requestId: string): Promise<void>;
}) {
  const { viewerId } = usePreviewAccount();
  const [prepare] = useState(() => albumDraft(viewerId));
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
        allowedFileTypes: [
          '.jpg',
          '.jpeg',
          '.png',
          '.webp',
          '.gif',
          '.avif',
          '.tif',
          '.tiff',
          '.bmp',
          '.mpo'
        ],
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
  const [status, report] = useState('');
  const [conflict, remember] = useState<number>();
  const [saving, setSaving] = useState(false);
  const active = useRef<AbortController>(undefined);
  const checking = !!status;
  useUppyEvent(uppy, 'file-removed', () => {
    fail('');
    remember(undefined);
  });
  useUppyEvent(uppy, 'file-editor:start', () => setEditing(true));
  useUppyEvent(uppy, 'file-editor:complete', () => setEditing(false));
  useUppyEvent(uppy, 'file-editor:cancel', () => setEditing(false));
  useUppyEvent(uppy, 'cancel-all', () => setEditing(false));

  useEffect(
    () => () => {
      active.current?.abort();
      uppy.cancelAll();
    },
    [uppy]
  );

  async function submit() {
    if (offline || active.current || editing || !count || version === conflict) return;
    const controller = new AbortController();
    const { signal } = controller;
    active.current = controller;
    report('正在检查照片…');
    fail('');
    let attaching = false;
    try {
      const files = uppy.getFiles().map(({ data, name }) => {
        if (!(data instanceof Blob)) throw new Error('Missing local image');
        return { data, name };
      });
      for (const file of files) {
        // TIFF/MPO are handled by the server decoder even on browsers without a native codec.
        if (/\.(?:tiff?|mpo)$/i.test(file.name)) continue;
        const valid = await readable(file.data, signal);
        if (signal.aborted || !navigator.onLine) return;
        if (!valid) return fail('无法读取「' + file.name + '」。请移除或更换这张照片，再试一次。');
      }
      if (beforeUpload) {
        report('正在确认本期上传权限…');
        await beforeUpload(signal);
        if (signal.aborted || !navigator.onLine) return;
      }
      const prepared = await prepare(viewerId, files, version, {
        signal,
        onProgress: ({ loaded, total, completed, count }) => {
          if (!signal.aborted)
            report(
              '已传输 ' +
                Math.floor((100 * loaded) / total) +
                '%，已确认 ' +
                completed +
                ' / ' +
                count +
                ' 张'
            );
        }
      });
      if (signal.aborted || !navigator.onLine) return;
      attaching = true;
      setSaving(true);
      onBusyChange?.(true);
      report('正在保存到相册…');
      await onUpload(prepared.photos, prepared.requestId);
    } catch (reason) {
      if (signal.aborted) return;
      const { code, message } = errorDetail(reason);
      if (attaching && code === 'CONFLICT') remember(version);
      fail(message + ' 已保留所选照片。');
    } finally {
      if (!signal.aborted) {
        report('');
        setSaving(false);
        if (attaching) onBusyChange?.(false);
      }
      active.current = undefined;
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
        {offline ? '网络已断开，所选照片仍在这里。请联网后再上传。' : status}
      </div>
      <ErrorNotice message={error} />
      <div className={styles.uploadFooter} style={{ visibility: editing ? 'hidden' : undefined }}>
        <Button
          disabled={saving}
          onClick={() => {
            active.current?.abort();
            onCancel();
          }}
        >
          取消
        </Button>
        <Button
          type="primary"
          disabled={!count || editing || checking || offline || version === conflict}
          onClick={submit}
        >
          {conflict !== undefined ? '确认重试' : count ? `上传 ${count} 张` : '上传'}
        </Button>
      </div>
    </div>
  );
}
