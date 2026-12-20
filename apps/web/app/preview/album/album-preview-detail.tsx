'use client';

import { Button } from 'antd';
import dynamic from 'next/dynamic';
import { useId, useRef, useState, type Ref } from 'react';
import OperationMenu, { type OperationMenuItem } from '../../../components/operation-menu';
import PaperModal from '../../../components/ui/paper-modal';
import { useFeedbackMessage } from '../../../components/use-feedback-message';
import home from '../home/home-preview.module.css';
import controlStyles from '../preview-icon-controls.module.css';
import PreviewOperationIcon from '../preview-operation-icon';
import AlbumPhotos from './album-photos';
import { PreviewModerationReason } from '../preview-management';
import { previewPhotoName, type PreviewAlbum } from './album-preview-data';
import styles from './album-preview.module.css';

type Removal =
  | { target: 'album'; moderate: boolean }
  | { target: 'photo'; id: string; moderate: boolean }
  | { target: 'photos' };

const AlbumUploadDashboard = dynamic(() => import('./album-upload-dashboard'), {
  ssr: false,
  loading: () => <p role="status">正在加载选图工具…</p>
});

export default function AlbumPreviewDetail({
  album,
  activityTitle,
  back,
  onBack,
  onEdit,
  onUpload,
  onSetCover,
  onRemovePhotos,
  onRemoveAlbum
}: {
  album: PreviewAlbum;
  activityTitle?: string;
  back: Ref<HTMLButtonElement>;
  onBack: () => void;
  onEdit: () => void;
  onUpload: (files: File[]) => boolean;
  onSetCover: (id: string) => boolean;
  onRemovePhotos: (ids: ReadonlySet<string>) => boolean;
  onRemoveAlbum: () => boolean;
}) {
  const { notify, contextHolder } = useFeedbackMessage();
  const titleId = useId();
  const grid = useRef<HTMLUListElement>(null);
  const focusAfterRemoval = useRef<number | null>(null);
  const [bulk, setBulk] = useState(false);
  const [selection, setSelection] = useState<ReadonlySet<string>>(() => new Set());
  const [uploadOpen, setUploadOpen] = useState(false);
  const [removal, setRemoval] = useState<Removal | null>(null);
  const [pending, setPending] = useState<Removal | null>(null);
  function requestRemoval(target: Removal) {
    if (target.target === 'photos' ? moderationCount > 0 : target.moderate) setPending(target);
    else setRemoval(target);
  }
  const photoIndex =
    removal?.target === 'photo' ? album.photos.findIndex((photo) => photo.id === removal.id) : -1;
  const photoToRemove = album.photos[photoIndex];
  const selectedPhotos = album.photos.filter((photo) => selection.has(photo.id));
  const moderationCount = selectedPhotos.filter((photo) => !photo.canDelete).length;
  const canDeleteSelection = selectedPhotos.length > 0 && (moderationCount === 0 || album.canModerate);
  const canSelectPhotos = album.photos.some((photo) => photo.canDelete || album.canModerate);
  const menu: OperationMenuItem[] = [];
  if (album.canEdit) menu.push({ key: 'edit', label: '编辑相册' });
  if (canSelectPhotos) menu.push({ key: 'bulk', label: '批量操作', disabled: bulk });
  if (album.canDelete) menu.push({ key: 'delete', label: '删除', danger: true });
  if (album.canModerate) menu.push({ key: 'moderate', label: '违规删除', danger: true });

  function togglePhoto(id: string) {
    setSelection((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function confirmRemoval() {
    if (!removal) return;
    setRemoval(null);
    if (removal.target === 'album') {
      if (removal.moderate ? album.canModerate : album.canDelete) onRemoveAlbum();
      return;
    }
    if (removal.target === 'photo') {
      if (!photoToRemove || !(removal.moderate ? album.canModerate : photoToRemove.canDelete)) return;
      if (!onRemovePhotos(new Set([photoToRemove.id]))) return;
      focusAfterRemoval.current = photoIndex;
      notify('success', '已删除照片');
      return;
    }
    if (canDeleteSelection && onRemovePhotos(selection)) {
      setSelection(new Set());
      notify('success', `已删除 ${selectedPhotos.length} 张照片`);
    }
  }

  return (
    <section aria-labelledby={titleId}>
      {contextHolder}
      <button ref={back} className={styles.back} type="button" onClick={onBack}>
        ← 返回相册
      </button>
      <header className={styles.detailHeader}>
        <div className={styles.detailHeading}>
          <h1 className={styles.galleryTitle} id={titleId}>
            {album.name}
          </h1>
          {menu.length > 0 ? (
            <div className={`${styles.detailMenu} ${controlStyles.menu}`}>
              <OperationMenu
                label="相册管理操作"
                items={menu}
                icon={<PreviewOperationIcon />}
                compositeKeyboard
                onAction={(action) => {
                  if (action === 'edit') onEdit();
                  else if (action === 'bulk') setBulk(true);
                  else requestRemoval({ target: 'album', moderate: action === 'moderate' });
                }}
              />
            </div>
          ) : null}
        </div>
        <p className={styles.detailSummary}>
          <span>{album.creator}</span>
          <span>{album.date}创建</span>
          <span>{album.photos.length} 张照片</span>
          {activityTitle && <span>关联活动 · {activityTitle}</span>}
        </p>
        {album.description && <p className={styles.description}>{album.description}</p>}
        <dl className={styles.permissions}>
          <div>
            <dt>可见范围</dt>
            <dd>{album.visibility}</dd>
          </div>
          <div>
            <dt>上传权限</dt>
            <dd>{album.uploadPermission}</dd>
          </div>
        </dl>
      </header>
      {bulk ? (
        <div className={styles.bulkActions} role="group" aria-label="照片批量操作">
          <span role="status">已选 {selectedPhotos.length} 张</span>
          <Button danger disabled={!canDeleteSelection} onClick={() => requestRemoval({ target: 'photos' })}>
            批量删除
          </Button>
          <Button
            onClick={() => {
              setBulk(false);
              setSelection(new Set());
            }}
          >
            退出批量操作
          </Button>
        </div>
      ) : null}
      <AlbumPhotos
        album={album}
        grid={grid}
        selection={bulk ? { ids: selection, onToggle: togglePhoto } : undefined}
        onSetCover={(id) => {
          if (!album.canSetCover || id === album.coverPhotoId) return;
          if (!onSetCover(id)) return;
          notify('success', '相册封面已更新');
        }}
        onRemovePhoto={(id, moderate) => requestRemoval({ target: 'photo', id, moderate })}
        onUpload={() => setUploadOpen(true)}
      />
      <PaperModal
        title="上传照片"
        open={uploadOpen && album.canUpload}
        destroyOnHidden
        className={home.previewDialog}
        footer={null}
        width="min(44rem, calc(100% - 1.5rem))"
        styles={{ container: { background: 'var(--cream)' }, header: { background: 'transparent' } }}
        onCancel={() => setUploadOpen(false)}
      >
        {uploadOpen && album.canUpload && (
          <AlbumUploadDashboard
            onCancel={() => setUploadOpen(false)}
            onUpload={(files) => {
              if (!album.canUpload || !files.length) return;
              if (!onUpload(files)) return;
              setUploadOpen(false);
              notify('success', `已上传 ${files.length} 张照片`);
            }}
          />
        )}
      </PaperModal>
      {pending && album.canModerate && (
        <PreviewModerationReason
          limit={500}
          onClose={() => setPending(null)}
          onNext={() => setRemoval(pending)}
        />
      )}
      <PaperModal
        title={removal?.target === 'photos' ? '批量删除' : removal?.moderate ? '违规删除' : '删除'}
        open={removal !== null}
        className={home.previewDialog}
        okText="确认删除"
        cancelText="取消"
        okButtonProps={{ danger: true, disabled: removal?.target === 'photos' && !canDeleteSelection }}
        mask={{ closable: false }}
        onCancel={() => setRemoval(null)}
        onOk={confirmRemoval}
        afterClose={() => {
          const position = focusAfterRemoval.current;
          focusAfterRemoval.current = null;
          const tiles = grid.current?.children;
          if (position !== null && tiles)
            tiles[Math.min(position + 1, tiles.length - 1)]?.querySelector('button')?.focus();
        }}
      >
        {removal?.target === 'album' ? (
          <p>确定删除相册「{album.name}」及其中的所有照片吗？此操作无法撤销。</p>
        ) : photoToRemove ? (
          <p>确定删除「{previewPhotoName(photoToRemove, photoIndex)}」吗？此操作无法撤销。</p>
        ) : removal?.target === 'photos' ? (
          <>
            <p>确定删除所选的 {selectedPhotos.length} 张照片吗？此操作无法撤销。</p>
            {moderationCount > 0 ? <p>其中 {moderationCount} 张将使用管理员权限删除。</p> : null}
          </>
        ) : null}
      </PaperModal>
    </section>
  );
}
