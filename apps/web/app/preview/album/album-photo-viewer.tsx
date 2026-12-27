'use client';

import { Button } from 'antd';
import PreviewImage from '../preview-image';
import { useCallback, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useHydrated } from '../../../components/account/use-hydrated';
import { mediaVariant } from '../media-client';
import { PhotoCanvas, ToolIcon } from '../../../components/albums/photo-canvas';
import DetailModal from '../detail-modal';
import home from '../home/home-preview.module.css';
import { previewPhotoName, type PreviewPhoto } from './album-preview-data';
import MobilePhotoViewer, { useViewerMode } from './mobile-photo-viewer';
import mobileStyles from './mobile-photo-viewer.module.css';
import styles from './album-preview.module.css';

export default function AlbumPhotoViewer({
  album,
  origin = '相册',
  offset = 0,
  total = album.photos.length,
  loading = false,
  error,
  onRetry,
  index,
  open,
  onChange,
  onClose,
  afterClose
}: {
  album: { name: string; photos: PreviewPhoto[] };
  origin?: '相册' | '日常' | '个人主页' | '首页' | '活动';
  index: number;
  offset?: number;
  total?: number;
  loading?: boolean;
  error?: string;
  onRetry?(): void;
  open: boolean;
  onChange: (index: number) => void;
  onClose: () => void;
  afterClose: () => void;
}) {
  const mode = useViewerMode();
  const mobile = mode !== 'desktop';
  const photo = album.photos[index];
  const [failed, setFailed] = useState<string>();
  const [attempt, retry] = useState(0);
  const position = offset + index + 1;
  const blocked = loading || !!error;
  const hydrated = useHydrated();
  const panel = useRef<HTMLDivElement>(null);
  const focus = useRef<string>(undefined);
  function move(next: number) {
    if (blocked || index === next || offset + next < 0 || offset + next >= total) return;
    const button = document.activeElement?.closest('button');
    if (button?.closest('.album-photo-navigation, [data-step]'))
      focus.current = next < index ? 'previous' : 'next';
    else if (button?.closest('[data-filmstrip]')) focus.current = 'thumbnail';
    onChange(next);
  }
  useLayoutEffect(() => {
    if (!open) {
      focus.current = undefined;
      return;
    }
    if (!focus.current || blocked) return;
    const target =
      focus.current === 'thumbnail'
        ? '[data-filmstrip] [aria-current="true"]'
        : '[data-step="' + focus.current + '"]:enabled';
    const button =
      panel.current?.querySelector<HTMLButtonElement>(target) ??
      panel.current?.querySelector<HTMLButtonElement>('[data-step]:enabled');
    button?.focus({ preventScroll: true });
    focus.current = undefined;
  }, [open, photo?.id, blocked]);
  const revealThumbnail = useCallback((button: HTMLButtonElement | null) => {
    if (!button) return;
    const frame = requestAnimationFrame(() => {
      button.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  if (!hydrated || !photo) return null;
  const originalName = previewPhotoName(photo, position - 1);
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
    move(index + step);
  }

  const strip = (
    <div
      data-filmstrip=""
      className={mobile ? undefined : 'album-photo-filmstrip'}
      role="group"
      aria-label={
        total > album.photos.length ? '本页照片缩略图' : origin === '相册' ? '整个相册的照片' : album.name
      }
    >
      {album.photos.map((item, position) => (
        <button
          key={item.id}
          type="button"
          ref={position === index ? revealThumbnail : undefined}
          className={styles.viewerThumbnail}
          aria-current={position === index}
          aria-label={`查看 ${previewPhotoName(item, position)}`}
          aria-disabled={blocked}
          onClick={() => move(position)}
        >
          {'url' in item ? (
            <PreviewImage src={item.thumbnail ?? mediaVariant(item.url, 'thumbnail')} alt="" fill />
          ) : (
            <span className={styles.sampleThumbnail} style={{ backgroundColor: item.color }} />
          )}
        </button>
      ))}
    </div>
  );
  return (
    <DetailModal
      open={open}
      title={album.name}
      footer={null}
      closable={false}
      destroyOnHidden
      width={mobile ? '100%' : 'calc(100% - clamp(1.25rem, 2.8vw, 2.5rem))'}
      style={{ maxWidth: 'none', margin: mobile ? 0 : undefined }}
      className={`${home.previewDialog} ${styles.viewer} ${mobile ? mobileStyles.modal : ''}`}
      styles={{
        mask: {
          backgroundColor: 'var(--artzoo-photo-mask, color-mix(in srgb, var(--artzoo-text) 78%, transparent))'
        },
        container: { background: 'transparent', padding: 0, border: 0, boxShadow: 'none' },
        body: { padding: 0 }
      }}
      onCancel={onClose}
      afterClose={afterClose}
      focusable={{ focusTriggerAfterClose: false }}
      wrapProps={{ onKeyDown }}
    >
      {mobile ? (
        <div ref={panel} role="region" aria-label={album.name} aria-roledescription="照片轮播">
          <MobilePhotoViewer
            key={mode}
            landscape={mode === 'landscape'}
            photo={photo}
            name={originalName}
            title={album.name}
            origin={origin}
            position={position}
            total={total}
            loading={loading}
            error={error}
            retry={onRetry}
            close={onClose}
            step={(delta) => move(index + delta)}
          >
            {strip}
          </MobilePhotoViewer>
        </div>
      ) : (
        <div
          className={`album-photo-viewer ${styles.viewerPanel}`}
          ref={panel}
          role="region"
          aria-label={album.name}
          aria-roledescription="照片轮播"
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
          {error ? (
            <div className={styles.retryPhoto}>
              <span role="alert">{error}</span>
              {onRetry && (
                <Button disabled={loading} shape="round" onClick={onRetry}>
                  重试
                </Button>
              )}
            </div>
          ) : (
            failed === photo.id && (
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
            )
          )}
          <PhotoCanvas
            key={photo.id + ':' + attempt}
            photo={canvasPhoto}
            navigation={
              <div className="album-photo-navigation">
                <Button
                  type="text"
                  aria-label="上一张照片"
                  data-step="previous"
                  disabled={position === 1}
                  aria-disabled={blocked || position === 1}
                  onClick={() => move(index - 1)}
                  icon={<ToolIcon kind="previous" />}
                />
                <Button
                  type="text"
                  aria-label="下一张照片"
                  data-step="next"
                  disabled={position === total}
                  aria-disabled={blocked || position === total}
                  onClick={() => move(index + 1)}
                  icon={<ToolIcon kind="next" />}
                />
                <div className={styles.viewerPosition}>
                  <span role="status">{loading ? '正在加载…' : position + ' / ' + total}</span>
                  <span className={styles.viewerShortcut}>← → 切换</span>
                </div>
              </div>
            }
          />
          {strip}
        </div>
      )}
    </DetailModal>
  );
}
