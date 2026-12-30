import { mediaVariant } from '../media-client';
import PreviewImage from '../preview-image';
import { openDailyPhoto, closeDailyPhoto, historyBelongsToPhoto } from '../list-navigation';
import { useLayoutEffect, useId, useRef, useState } from 'react';
import AlbumPhotoViewer from '../album/album-photo-viewer';
import type { LocalPhoto } from '../preview-photos';
import styles from './daily-preview.module.css';

export default function PostPhotos({ photos, compact }: { photos?: LocalPhoto[]; compact?: boolean }) {
  const [index, select] = useState(0);
  const [open, show] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const layer = useId();
  const [visited, markVisited] = useState(false);
  const closing = useRef(false);
  useLayoutEffect(() => {
    if (!visited) return;
    const sync = () => {
      closing.current = false;
      show(historyBelongsToPhoto(layer));
    };
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, [layer, visited]);
  if (!photos?.length) return null;
  return (
    <>
      <div className={styles.photos} role="group" aria-label={photos.length + ' 张分享图片'}>
        {photos.slice(0, compact ? 2 : photos.length).map((photo, i) => (
          <span key={photo.id}>
            <button
              type="button"
              aria-label={'查看第 ' + (i + 1) + ' 张分享图片'}
              aria-haspopup="dialog"
              onClick={(e) => {
                trigger.current = e.currentTarget;
                select(i);
                markVisited(true);
                openDailyPhoto(layer);
                show(true);
              }}
            >
              <PreviewImage fill src={photo.url} alt="" />
              {compact && i === 0 && photos.length > 1 && (
                <span className={styles.photoCount}>{photos.length} 张</span>
              )}
              {compact && i === 1 && photos.length > 2 && <b>+{photos.length - 2}</b>}
            </button>
          </span>
        ))}
      </div>
      <AlbumPhotoViewer
        origin="日常"
        album={{
          name: '日常图片',
          photos: compact
            ? photos.map((photo) => ({ ...photo, url: mediaVariant(photo.url, 'preview') }))
            : photos
        }}
        open={open}
        index={index}
        onChange={select}
        onClose={() => {
          if (closing.current) return;
          if (!historyBelongsToPhoto(layer)) return show(false);
          closing.current = true;
          closeDailyPhoto(layer);
        }}
        afterClose={() => trigger.current?.focus({ preventScroll: true })}
      />
    </>
  );
}
