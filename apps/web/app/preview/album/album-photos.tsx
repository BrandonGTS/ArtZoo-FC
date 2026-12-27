'use client';

import { useSearchParams } from 'next/navigation';
import { openDetail, closeDetail } from '../list-navigation';
import DetailModal from '../detail-modal';
import PreviewImage from '../preview-image';
import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { useHydrated } from '../../../components/account/use-hydrated';
import { ListPagination } from '../../../components/collection-controls';
import { Button } from 'antd';
import { errorDetail } from '../client';
import { photoStep } from './album-viewer-client';
import OperationMenu, { type OperationMenuItem } from '../../../components/operation-menu';
import { useFeedbackMessage } from '../../../components/use-feedback-message';
import { usePreviewAlbums } from './preview-albums';
import { samePhoto } from './featured';
import controlStyles from '../preview-icon-controls.module.css';
import PreviewOperationIcon from '../preview-operation-icon';
import AlbumPhotoViewer from './album-photo-viewer';
import { previewPhotoName, type PreviewAlbum } from './album-preview-data';
import styles from './album-preview.module.css';

type ViewerProps = {
  album: PreviewAlbum;
  returnTo: '相册' | '首页' | '活动';
  page: number;
  totalPages: number;
  missing: boolean;
  loading?: boolean;
  error?: string;
  onRetry?(): void;
  onPageChange(page: number): void;
  grid?: RefObject<HTMLUListElement | null>;
};
export function usePhotoViewer({
  album,
  returnTo,
  page,
  totalPages,
  missing,
  loading = false,
  error,
  onRetry,
  onPageChange,
  grid
}: ViewerProps) {
  const hydrated = useHydrated();
  const photoId = useSearchParams().get('photoId')?.toLowerCase();
  const albumPath = '/album/' + encodeURIComponent(album.id);
  const [turn, turnTo] = useState<{ page: number; index: number; from: string }>();
  const [lastIndex, rememberIndex] = useState(0);
  const arrived = turn && (page === turn.page || turn.page > totalPages);
  const selectedIndex =
    turn && arrived
      ? Math.min(turn.index, album.photos.length - 1)
      : album.photos.findIndex((item) => item.id === (turn?.from ?? photoId));
  if (selectedIndex >= 0 && selectedIndex !== lastIndex) rememberIndex(selectedIndex);
  const index = selectedIndex < 0 ? lastIndex : selectedIndex;
  function replacePhoto(id?: string) {
    const url = new URL(location.href);
    if (id) url.searchParams.set('photoId', id);
    else url.searchParams.delete('photoId');
    const { astraDetail, astraList } = history.state ?? {};
    history.replaceState({ astraDetail, astraList }, '', url);
  }
  function close() {
    turnTo(undefined);
    closeDetail(albumPath);
  }
  // A page read must not locate the previous photo. Replace this history
  // entry with the new id only once its page arrives, keeping Back one step.
  function changePhoto(next: number) {
    if (loading || turn || !photoId) return;
    const target = photoStep(page, 24, album.count, next);
    if (!target) return;
    if (target.page === page) {
      const photo = album.photos[target.index];
      if (photo) replacePhoto(photo.id);
      return;
    }
    turnTo({ ...target, from: photoId });
    replacePhoto();
    onPageChange(target.page);
  }
  useLayoutEffect(() => {
    if (!turn) return;
    const back = () => turnTo(undefined);
    window.addEventListener('popstate', back);
    return () => window.removeEventListener('popstate', back);
  }, [turn]);
  const destination = arrived && !loading && !error ? album.photos[selectedIndex] : undefined;
  if (turn && arrived && !loading && !error && (!destination || destination.id === photoId))
    turnTo(undefined);
  useLayoutEffect(() => {
    if (destination && destination.id !== photoId) replacePhoto(destination.id);
  }, [destination, photoId]);
  const viewer = (
    <>
      {hydrated && (photoId !== undefined || turn) && selectedIndex < 0 && (
        <DetailModal
          open
          title={loading || error ? '查看照片' : '照片暂时无法查看'}
          footer={null}
          onCancel={close}
        >
          {loading ? (
            <p role="status">正在加载照片…</p>
          ) : error ? (
            <p role="alert">
              {error} {onRetry && <Button onClick={onRetry}>重试</Button>}
            </p>
          ) : (
            <p role="status">{missing ? '照片可能已移除，或当前账号没有查看权限。' : '照片暂时无法查看。'}</p>
          )}
        </DetailModal>
      )}
      <AlbumPhotoViewer
        origin={returnTo}
        album={album}
        index={index}
        open={selectedIndex >= 0}
        onChange={changePhoto}
        onClose={close}
        offset={(page - 1) * 24}
        total={album.count}
        loading={loading || (!!turn && !error)}
        error={error}
        onRetry={onRetry}
        afterClose={() =>
          grid?.current?.children[index + 1]?.querySelector('button')?.focus({ preventScroll: true })
        }
      />
    </>
  );
  return { viewer, albumPath, photoId, turn };
}

export default function AlbumPhotos(
  props: ViewerProps & {
    grid: RefObject<HTMLUListElement | null>;
    selection?: { ids: ReadonlySet<string>; onToggle: (id: string) => void };
    onUpload: () => void;
    onSetCover: (id: string) => void;
    onRemovePhoto: (id: string, moderate: boolean) => void;
  }
) {
  const {
    album,
    page,
    totalPages,
    loading = false,
    error,
    onRetry,
    onPageChange,
    grid,
    selection,
    onUpload,
    onSetCover,
    onRemovePhoto
  } = props;
  const { viewer, albumPath, photoId, turn } = usePhotoViewer(props);
  const { feature, slides, error: featureError, loading: featureLoading, revalidate } = usePreviewAlbums();
  const restoreMenu = useRef(false);
  useLayoutEffect(() => {
    if (!restoreMenu.current || featureLoading) return;
    restoreMenu.current = false;
    if (feature && document.activeElement === document.body)
      grid.current
        ?.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')
        ?.focus({ preventScroll: true });
  }, [feature, featureLoading, grid]);
  const { notify, contextHolder } = useFeedbackMessage();

  return (
    <>
      {contextHolder}
      {album.canFeature && featureError && !selection && !photoId && !error && !!album.photos.length && (
        <p role="status">
          暂时无法读取首页精选。
          <Button
            loading={featureLoading}
            onClick={() => {
              restoreMenu.current = true;
              revalidate();
            }}
          >
            重新加载精选
          </Button>
        </p>
      )}
      <ul className={styles.photos} aria-label="照片缩略图" ref={grid} aria-busy={loading}>
        <li className={styles.uploadItem} hidden={!album.canUpload || !!selection}>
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
          const featured = picked && album.canFeature && !selection;
          if (album.canSetCover) {
            items.push({ key: 'cover', label: '设为封面', disabled: album.coverPhotoId === photo.id });
          }
          if (feature && album.canFeature)
            items.push({ key: 'feature', label: picked ? '取消首页精选' : '设为首页精选' });
          if (photo.canDelete) items.push({ key: 'delete', label: '删除', danger: true });
          if (photo.canModerate && !photo.canDelete)
            items.push({ key: 'moderate', label: '违规删除', danger: true });
          return (
            <li className={styles.photoItem} key={photo.id}>
              <button
                className={styles.photoTile}
                type="button"
                aria-label={`${selection ? '选择' : '查看'} ${name}`}
                aria-pressed={selected}
                disabled={Boolean(
                  selection && (loading || error || (!photo.canDelete && !photo.canModerate))
                )}
                aria-haspopup={selection ? undefined : 'dialog'}
                onClick={() => {
                  if (selection) {
                    selection.onToggle(photo.id);
                    return;
                  }
                  openDetail(albumPath + '?photoId=' + encodeURIComponent(photo.id));
                }}
              >
                <PreviewImage src={photo.thumbnail} alt="" width={480} height={270} />
                <span
                  className={styles.photoPosition}
                  data-featured={featured || undefined}
                  aria-hidden="true"
                >
                  <span className={styles.photoNumber}>{String(photo.position).padStart(2, '0')}</span>
                  {featured && (
                    <>
                      <span className={styles.photoNumber}> · </span>精选
                    </>
                  )}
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
                    disabled={loading || !!error}
                    icon={<PreviewOperationIcon />}
                    compositeKeyboard
                    onAction={async (action) => {
                      if (action === 'cover') onSetCover(photo.id);
                      else if (action === 'feature' && album.canFeature) {
                        try {
                          if (await feature?.(ref, picked ? 'remove' : 'add'))
                            notify('success', picked ? '已取消首页精选' : '已加入首页精选');
                        } catch (reason) {
                          notify('error', errorDetail(reason).message);
                        }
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
      {photoId === undefined && !turn && loading && !album.photos.length && (
        <p role="status" className={styles.empty}>
          正在加载照片…
        </p>
      )}
      {photoId === undefined && !turn && !loading && error && (
        <p role="alert" className={styles.empty}>
          {error} {onRetry && <Button onClick={onRetry}>重试</Button>}
        </p>
      )}
      {!album.photos.length && !loading && !error && (
        <p role="status" className={styles.empty}>
          暂无照片
        </p>
      )}
      <ListPagination
        numbered
        label="相册照片分页"
        page={page}
        totalPages={totalPages}
        loading={loading}
        onPageChange={onPageChange}
        getScrollContainer={(node) => node.closest<HTMLElement>('[data-preview-page]')}
      />
      {viewer}
    </>
  );
}
