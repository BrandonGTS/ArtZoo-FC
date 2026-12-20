'use client';

import { Button } from 'antd';
import PreviewImage from '../preview-image';
import { useCallback, useState, type KeyboardEvent } from 'react';
import { PhotoCanvas, ToolIcon } from '../../../components/albums/photo-preview';
import PaperModal from '../../../components/ui/paper-modal';
import home from '../home/home-preview.module.css';
import { previewPhotoName, type PreviewPhoto } from './album-preview-data';
import styles from './album-preview.module.css';

export default function AlbumPhotoViewer({
  album,
  origin = '相册',
  index,
  open,
  onChange,
  onClose,
  afterClose
}: {
  album: { name: string; photos: PreviewPhoto[] };
  origin?: '相册' | '日常' | '个人主页';
  index: number;
  open: boolean;
  onChange: (index: number) => void;
  onClose: () => void;
  afterClose: () => void;
}) {
  const photo = album.photos[index];
  const [failed, setFailed] = useState<string>();
  const [attempt, retry] = useState(0);
  const last = album.photos.length - 1;
  const revealThumbnail = useCallback((button: HTMLButtonElement | null) => {
    if (!button) return;
    const frame = requestAnimationFrame(() => {
      button.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  if (!photo) return null;
  const originalName = previewPhotoName(photo, index);
  const canvasPhoto = {
    originalName,
    description: '',
    rotation: 0,
    ...('url' in photo
      ? { previewUrl: photo.url }
      : { color: photo.color, width: Math.round(1200 * photo.ratio), height: 1200 })
  };

  function onKeyDown(event: KeyboardEvent) {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const step = event.key === 'ArrowLeft' ? -1 : 1;
    onChange(Math.max(0, Math.min(last, index + step)));
  }

  return (
    <PaperModal
      open={open}
      title={album.name}
      footer={null}
      closable={false}
      destroyOnHidden
      width="calc(100% - clamp(1.25rem, 2.8vw, 2.5rem))"
      style={{ maxWidth: 'none' }}
      className={`${home.previewDialog} ${styles.viewer}`}
      styles={{
        mask: { backgroundColor: 'color-mix(in srgb, var(--artzoo-text) 78%, transparent)' },
        container: { background: 'transparent', padding: 0, border: 0, boxShadow: 'none' },
        body: { padding: 0 }
      }}
      onCancel={onClose}
      afterClose={afterClose}
      focusable={{ focusTriggerAfterClose: false }}
      wrapProps={{ onKeyDown }}
    >
      <div
        className={`album-photo-viewer ${styles.viewerPanel}`}
        onErrorCapture={({ target }) => {
          if (target instanceof HTMLImageElement && target.closest('.album-photo-canvas'))
            setFailed(photo.id);
        }}
        onLoadCapture={({ target }) => {
          if (target instanceof HTMLImageElement && target.closest('.album-photo-canvas'))
            setFailed(undefined);
        }}
      >
        <div className="album-photo-topbar">
          <Button type="text" onClick={onClose} icon={<ToolIcon kind="back" />}>
            返回{origin}
          </Button>
        </div>
        {failed === photo.id && (
          <div className={styles.retryPhoto}>
            <span role="status">这张照片暂时无法显示</span>
            <Button
              shape="round"
              onClick={() => {
                setFailed(undefined);
                retry(attempt + 1);
              }}
            >
              重新加载
            </Button>
          </div>
        )}
        <PhotoCanvas
          key={photo.id + ':' + attempt}
          photo={canvasPhoto}
          navigation={
            <div className="album-photo-navigation">
              <Button
                type="text"
                aria-label="上一张照片"
                disabled={index === 0}
                onClick={() => onChange(index - 1)}
                icon={<ToolIcon kind="previous" />}
              />
              <Button
                type="text"
                aria-label="下一张照片"
                disabled={index === last}
                onClick={() => onChange(index + 1)}
                icon={<ToolIcon kind="next" />}
              />
              <div className={styles.viewerPosition}>
                <span role="status">
                  {index + 1} / {album.photos.length}
                </span>
                <span className={styles.viewerShortcut}>← → 切换</span>
              </div>
            </div>
          }
        />
        <div
          className="album-photo-filmstrip"
          role="group"
          aria-label={origin === '相册' ? '整个相册的照片' : album.name}
        >
          {album.photos.map((item, position) => (
            <button
              key={item.id}
              type="button"
              ref={position === index ? revealThumbnail : undefined}
              className={styles.viewerThumbnail}
              aria-current={position === index}
              aria-label={`查看 ${previewPhotoName(item, position)}`}
              onClick={() => onChange(position)}
            >
              {'url' in item ? (
                <PreviewImage src={item.url} alt="" fill />
              ) : (
                <span className={styles.sampleThumbnail} style={{ backgroundColor: item.color }} />
              )}
            </button>
          ))}
        </div>
      </div>
    </PaperModal>
  );
}
