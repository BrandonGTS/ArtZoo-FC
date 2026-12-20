'use client';

import PreviewImage from '../preview-image';
import { useState, type RefObject } from 'react';
import OperationMenu, { type OperationMenuItem } from '../../../components/operation-menu';
import { useFeedbackMessage } from '../../../components/use-feedback-message';
import { usePreviewAlbums } from './preview-albums';
import { samePhoto } from './featured';
import controlStyles from '../preview-icon-controls.module.css';
import PreviewOperationIcon from '../preview-operation-icon';
import AlbumPhotoViewer from './album-photo-viewer';
import { previewPhotoName, type PreviewAlbum } from './album-preview-data';
import styles from './album-preview.module.css';

export default function AlbumPhotos({
  album,
  grid,
  selection,
  onUpload,
  onSetCover,
  onRemovePhoto
}: {
  album: PreviewAlbum;
  grid: RefObject<HTMLUListElement | null>;
  selection?: { ids: ReadonlySet<string>; onToggle: (id: string) => void };
  onUpload: () => void;
  onSetCover: (id: string) => void;
  onRemovePhoto: (id: string, moderate: boolean) => void;
}) {
  const [index, setIndex] = useState(0);
  const [open, setOpen] = useState(false);
  const { feature, slides } = usePreviewAlbums();
  const { notify, contextHolder } = useFeedbackMessage();

  return (
    <>
      {contextHolder}
      <ul className={styles.photos} aria-label="照片缩略图" ref={grid}>
        <li hidden={!album.canUpload}>
          <button className={styles.uploadTile} type="button" disabled={!album.canUpload} onClick={onUpload}>
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M13 20H3V4h18v9M3 16l5-5 5 5 3-3M19 16v6m-3-3h6" />
              <circle cx="16" cy="8" r="2" />
            </svg>
            <span>上传照片</span>
          </button>
        </li>
        {album.photos.map((photo, position) => {
          const name = previewPhotoName(photo, position);
          const selected = selection?.ids.has(photo.id);
          const items: OperationMenuItem[] = [];
          const ref = { albumId: album.id, photoId: photo.id };
          const picked = slides.some((s) => samePhoto(s, ref));
          if (album.canSetCover) {
            items.push({ key: 'cover', label: '设为封面', disabled: album.coverPhotoId === photo.id });
          }
          if (album.canFeature && 'url' in photo)
            items.push({ key: 'feature', label: picked ? '取消首页精选' : '设为首页精选' });
          if (photo.canDelete) items.push({ key: 'delete', label: '删除', danger: true });
          if (album.canModerate) items.push({ key: 'moderate', label: '违规删除', danger: true });
          return (
            <li className={styles.photoItem} key={photo.id}>
              <button
                className={styles.photoTile}
                type="button"
                aria-label={`${selection ? '选择' : '查看'} ${name}`}
                aria-pressed={selected}
                disabled={Boolean(selection && !photo.canDelete && !album.canModerate)}
                style={'color' in photo ? { backgroundColor: photo.color } : undefined}
                onClick={() => {
                  if (selection) {
                    selection.onToggle(photo.id);
                    return;
                  }
                  setIndex(position);
                  setOpen(true);
                }}
              >
                {'url' in photo ? <PreviewImage src={photo.url} alt="" fill /> : null}
                <span className={styles.photoPosition} aria-hidden="true">
                  {String(position + 1).padStart(2, '0')}
                  {picked && album.canFeature && !selection && ' · 精选'}
                </span>
                {selection ? (
                  <span className={styles.selectionIndicator} aria-hidden="true">
                    {selected ? '✓' : null}
                  </span>
                ) : null}
              </button>
              {!selection && items.length > 0 ? (
                <div className={`${styles.photoMenu} ${controlStyles.menu}`}>
                  <OperationMenu
                    label={`${name}的管理操作`}
                    items={items}
                    icon={<PreviewOperationIcon />}
                    compositeKeyboard
                    onAction={(action) => {
                      if (action === 'cover') onSetCover(photo.id);
                      else if (action === 'feature' && album.canFeature) {
                        feature(ref, picked ? 'remove' : 'add');
                        notify('success', picked ? '已取消首页精选' : '已加入首页精选');
                      } else if (action === 'delete' || action === 'moderate') {
                        onRemovePhoto(photo.id, action === 'moderate');
                      }
                    }}
                  />
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      {!album.photos.length ? <p className={styles.empty}>暂无照片</p> : null}
      <AlbumPhotoViewer
        album={album}
        index={index}
        open={open}
        onChange={setIndex}
        onClose={() => setOpen(false)}
        afterClose={() => grid.current?.children[index + 1]?.querySelector('button')?.focus()}
      />
    </>
  );
}
