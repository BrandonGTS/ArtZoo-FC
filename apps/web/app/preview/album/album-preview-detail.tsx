'use client';

import { Button, ConfigProvider } from 'antd';
import dynamic from 'next/dynamic';
import { useId, useRef, useState } from 'react';
import OperationMenu, { type OperationMenuItem } from '../../../components/operation-menu';
import PaperModal from '../../../components/ui/paper-modal';
import DetailModal from '../detail-modal';
import { useFeedbackMessage } from '../../../components/use-feedback-message';
import home from '../home/home-preview.module.css';
import controlStyles from '../preview-icon-controls.module.css';
import PreviewOperationIcon from '../preview-operation-icon';
import AlbumPhotos, { usePhotoViewer } from './album-photos';
import { PreviewModerationReason } from '../../../components/content-moderation-dialog';
import { useSearchParams } from 'next/navigation';
import { isMemberId } from '@artzoo/domain';
import { ALBUM_VISIBILITY_LABELS } from '../../../content/album-publicity';
import { apiWrite, errorDetail } from '../client';
import { usePreviewAccount } from '../profile/preview-account';
import RelatedLink from '../wishes/related-link';
import { activityLabel, albumActivity, checkActivityUpload } from './album-activity';
import { useHydrated } from '../../../components/account/use-hydrated';
import { closeDetail, detailSection } from '../list-navigation';
import { useListState } from '../list-history';
import { useAlbumRead } from './use-album-read';
import { albumChanged, previewPhotoName, type Album, type PhotoPage } from './album-preview-data';
import styles from './album-preview.module.css';

type Removal =
  | { target: 'album'; moderate: boolean }
  | { target: 'photo'; id: string; moderate: boolean }
  | { target: 'photos' };

const AlbumUploadDashboard = dynamic(() => import('./album-upload-dashboard'), {
  ssr: false,
  loading: () => <p role="status">正在加载选图工具…</p>
});

function usePhotoPage(record: Album) {
  const [requested, turn] = useListState('photos:' + record.id, 1);
  const photoId = useSearchParams().get('photoId');
  const photoQuery = new URLSearchParams({ id: record.id });
  if (photoId && isMemberId(photoId)) photoQuery.set('locate', photoId);
  else photoQuery.set('page', String(requested));
  const photos = useAlbumRead<PhotoPage>('albums/photos?' + photoQuery, record.id);
  const page = photos.data?.page ?? requested;
  const [seen, recordPage] = useState<PhotoPage>();
  if (photos.data && !photos.loading && photos.data !== seen) {
    recordPage(photos.data);
    if (photoId && page !== requested) turn(page);
  }
  const album = { ...record, photos: photos.data?.items ?? [] };
  return {
    album,
    page,
    totalPages: photos.data?.totalPages ?? 0,
    missing: !!photos.data?.missing || (!!photoId && !isMemberId(photoId)),
    onPageChange: turn,
    loading: photos.loading,
    error: photos.error,
    onRetry: photos.refresh
  };
}

export function HomePhoto({ id }: { id: string }) {
  const selected = useAlbumRead<Album>('albums/detail?id=' + encodeURIComponent(id));
  return (
    <ConfigProvider>
      {selected.data ? (
        <FeaturedPhoto album={selected.data} />
      ) : (
        <DetailModal open title="查看照片" onCancel={() => closeDetail('/')} footer={null}>
          {selected.error ? (
            <p role="alert">
              {selected.error} <Button onClick={selected.refresh}>重试</Button>
            </p>
          ) : (
            <p role="status">正在加载照片…</p>
          )}
        </DetailModal>
      )}
    </ConfigProvider>
  );
}

function FeaturedPhoto({ album }: { album: Album }) {
  const props = usePhotoPage(album);
  return usePhotoViewer({ ...props, returnTo: '首页' }).viewer;
}

export default function AlbumPreviewDetail({
  album: record,
  onBack,
  onEdit
}: {
  album: Album;
  onBack(): void;
  onEdit(): void;
}) {
  const parent = useHydrated() ? detailSection() : undefined;
  const returnTo = parent === '/' ? '首页' : parent === '/activities' ? '活动' : '相册';
  const photoPage = usePhotoPage(record);
  const { album, page, onPageChange: turn } = photoPage;
  const linked = albumActivity(album);
  const { access } = usePreviewAccount();
  const expectedViewer = access.accountId;
  const [posting, post] = useState(false);
  const [opened, setOpened] = useState<{ version: number; viewer: string }>();
  const [retryVersion, retry] = useState(false);
  const [reason, explain] = useState('');
  const [writing, update] = useState(false);
  const guard = useRef(false);
  const ticket = useRef<{ id: string; version: number } | undefined>(undefined);
  const coverTicket = useRef<{ id: string; key: string } | undefined>(undefined);
  const changed = () => window.dispatchEvent(new Event(albumChanged));
  const { notify, contextHolder } = useFeedbackMessage();
  const titleId = useId();
  const grid = useRef<HTMLUListElement>(null);
  const focusAfterRemoval = useRef<number | null>(null);
  const [tiles, setTiles] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const detailsId = useId();
  const [bulk, setBulk] = useState(false);
  const [selection, setSelection] = useState<ReadonlySet<string>>(() => new Set());
  const uploadOpen = !!opened && album.canUpload && !album.uploadsClosed && opened.viewer === expectedViewer;
  // Revocation destroys this upload session. Rejoining never revives an old selection.
  if (opened && !uploadOpen) setOpened(undefined);
  function toggleUpload(open: boolean) {
    setOpened(open && album.canUpload ? { version: album.version, viewer: expectedViewer } : undefined);
    retry(false);
    post(false);
  }
  const uploadVersion = retryVersion ? album.version : (opened?.version ?? album.version);
  function rejectUpload(cause: unknown) {
    const { code, message } = errorDetail(cause);
    if (code === 'CONFLICT') {
      retry(true);
      changed();
    } else if (
      ['FORBIDDEN', 'NOT_FOUND', 'UNAUTHENTICATED', 'ACCOUNT_DISABLED', 'SESSION_CHANGED'].includes(code)
    ) {
      toggleUpload(false);
      changed();
      notify('error', message);
    }
  }
  async function beforeUpload(signal: AbortSignal) {
    try {
      await checkActivityUpload(album, signal);
    } catch (cause) {
      if (!signal.aborted) rejectUpload(cause);
      throw cause;
    }
  }
  async function submitPhotos(items: { name: string; url: string }[], requestId: string) {
    try {
      await apiWrite(
        'albums/upload',
        { id: album.id, version: uploadVersion, photos: items, expectedViewer },
        requestId
      );
      toggleUpload(false);
      notify('success', '已上传 ' + items.length + ' 张照片');
      turn(Math.ceil((album.count + items.length) / 24));
      changed();
    } catch (e) {
      rejectUpload(e);
      throw e;
    }
  }
  function failed(e: unknown) {
    const { code, message } = errorDetail(e);
    notify('error', message);
    if (['CONFLICT', 'FORBIDDEN', 'NOT_FOUND'].includes(code)) {
      setRemoval(null);
      setSelection(new Set());
      changed();
    }
  }
  async function setCover(photoId: string) {
    if (!album.canSetCover || photoId === album.coverPhotoId || guard.current) return;
    guard.current = true;
    const key = photoId + ':' + album.version;
    if (coverTicket.current?.key !== key) coverTicket.current = { id: crypto.randomUUID(), key };
    try {
      await apiWrite(
        'albums/cover',
        { id: album.id, photoId, version: album.version, expectedViewer },
        coverTicket.current.id
      );
      changed();
      notify('success', '相册封面已更新');
    } catch (e) {
      failed(e);
    } finally {
      guard.current = false;
    }
  }
  const [removal, setRemoval] = useState<Removal | null>(null);
  const [pending, setPending] = useState<Removal | null>(null);
  function requestRemoval(target: Removal) {
    if (guard.current) return;
    ticket.current = { id: crypto.randomUUID(), version: album.version };
    explain('');
    if (target.target === 'photos' ? moderationCount > 0 : target.moderate) setPending(target);
    else setRemoval(target);
  }
  const photoIndex =
    removal?.target === 'photo' ? album.photos.findIndex((photo) => photo.id === removal.id) : -1;
  const photoToRemove = album.photos[photoIndex];
  const selectedPhotos = album.photos.filter((photo) => selection.has(photo.id));
  const moderationCount = selectedPhotos.filter((photo) => !photo.canDelete).length;
  const canDeleteSelection =
    selectedPhotos.length > 0 &&
    selectedPhotos.length === selection.size &&
    selectedPhotos.every((photo) => photo.canDelete || photo.canModerate);
  const canSelectPhotos = album.photos.some((photo) => photo.canDelete || photo.canModerate);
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

  async function confirmRemoval() {
    if (!removal || guard.current || !ticket.current) return;
    const moderate = removal.target === 'photos' ? moderationCount > 0 : removal.moderate;
    const photoIds =
      removal.target === 'album' ? undefined : removal.target === 'photos' ? [...selection] : [removal.id];
    if (removal.target === 'photos' && !canDeleteSelection) return;
    guard.current = true;
    update(true);
    try {
      await apiWrite(
        'albums/remove',
        {
          id: album.id,
          expectedViewer,
          version: ticket.current.version,
          photoIds,
          intent: moderate ? 'moderate' : 'delete',
          ...(moderate ? { reason } : {})
        },
        ticket.current.id
      );
      setRemoval(null);
      if (!photoIds) {
        onBack();
        changed();
        return;
      }
      if (removal.target === 'photo') focusAfterRemoval.current = photoIndex;
      setSelection(new Set());
      setBulk(false);
      turn(Math.min(page, Math.max(1, Math.ceil((album.count - photoIds.length) / 24))));
      notify('success', '已删除 ' + photoIds.length + ' 张照片');
      changed();
    } catch (e) {
      failed(e);
    } finally {
      guard.current = false;
      update(false);
    }
  }
  return (
    <section className={styles.gallery} aria-labelledby={titleId} data-tiles={bulk || tiles || undefined}>
      {contextHolder}
      <button className={styles.back} type="button" onClick={onBack}>
        <span className={styles.backText}>← 返回{returnTo}</span>
        <svg
          aria-hidden="true"
          width="22"
          height="22"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M15 5l-7 7 7 7" />
        </svg>
      </button>
      <header className={styles.detailHeader} data-expanded={expanded || undefined}>
        <div className={styles.detailHeading}>
          <h1 className={styles.galleryTitle} id={titleId}>
            {album.name}
          </h1>
          {!bulk && album.canUpload && !album.uploadsClosed && (
            <button
              className={styles.mobileUpload}
              type="button"
              aria-haspopup="dialog"
              onClick={() => toggleUpload(true)}
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M12 16V3m-6 6 6-6M12 3l6 6M4 15v5h16v-5" />
              </svg>
              上传照片
            </button>
          )}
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
          <span>
            {album.date}
            <span className={styles.created}>创建</span>
          </span>
          <span>{album.count} 张照片</span>
          {linked && (
            <span>
              关联活动 ·{' '}
              <RelatedLink source={'album:' + album.id} href={'/activities/' + linked.id}>
                {activityLabel(linked)}
              </RelatedLink>
            </span>
          )}
        </p>
        <div className={styles.galleryTools}>
          <button
            type="button"
            aria-expanded={expanded}
            aria-controls={detailsId}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? '收起' : '详情'}
            <svg
              aria-hidden="true"
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            >
              <path d={expanded ? 'M6 15l6-6 6 6' : 'M6 9l6 6 6-6'} />
            </svg>
          </button>
          {!bulk && (
            <button
              type="button"
              aria-label={tiles ? '切换到原比例视图' : '切换到三列视图'}
              onClick={() => setTiles(!tiles)}
            >
              <svg
                aria-hidden="true"
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinejoin="round"
              >
                <path
                  d={
                    tiles
                      ? 'M3 3h18v7H3zM3 14h18v7H3z'
                      : 'M3 3h4v4H3zM10 3h4v4h-4zM17 3h4v4h-4zM3 10h4v4H3zM10 10h4v4h-4zM17 10h4v4h-4zM3 17h4v4H3zM10 17h4v4h-4zM17 17h4v4h-4z'
                  }
                />
              </svg>
            </button>
          )}
        </div>
        {album.description && <p className={styles.description}>{album.description}</p>}
        <dl id={detailsId} className={styles.permissions}>
          <div>
            <dt>可见范围</dt>
            <dd>{ALBUM_VISIBILITY_LABELS[album.visibility]}</dd>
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
        returnTo={returnTo}
        {...photoPage}
        grid={grid}
        selection={bulk ? { ids: selection, onToggle: togglePhoto } : undefined}
        onPageChange={(next) => {
          setSelection(new Set());
          turn(next);
        }}
        onSetCover={(id) => void setCover(id)}
        onRemovePhoto={(id, moderate) => requestRemoval({ target: 'photo', id, moderate })}
        onUpload={() => toggleUpload(true)}
      />
      <PaperModal
        title="上传照片"
        open={uploadOpen}
        destroyOnHidden
        className={home.previewDialog}
        footer={null}
        width="min(44rem, calc(100% - 1.5rem))"
        styles={{ container: { background: 'var(--cream)' }, header: { background: 'transparent' } }}
        closable={!posting}
        keyboard={!posting}
        mask={{ closable: !posting }}
        onCancel={() => {
          if (!posting) toggleUpload(false);
        }}
      >
        {uploadOpen && (
          <>
            {album.visibility === 'PUBLIC' && (
              <p>照片预览图对访客公开，也可能入选首页。已保存的副本无法追回。</p>
            )}
            <AlbumUploadDashboard
              version={uploadVersion}
              beforeUpload={album.activityId ? beforeUpload : undefined}
              onBusyChange={post}
              onCancel={() => toggleUpload(false)}
              onUpload={submitPhotos}
            />
          </>
        )}
      </PaperModal>
      {pending && (
        <PreviewModerationReason
          limit={500}
          onClose={() => setPending(null)}
          onNext={(reason) => {
            explain(reason);
            setRemoval(pending);
          }}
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
        confirmLoading={writing}
        onCancel={() => {
          if (!writing) setRemoval(null);
        }}
        onOk={confirmRemoval}
        afterClose={() => {
          const position = focusAfterRemoval.current;
          focusAfterRemoval.current = null;
          const tiles = grid.current?.children;
          if (position !== null && tiles)
            tiles[Math.min(position + 1, tiles.length - 1)]?.querySelector('button')?.focus();
        }}
      >
        {reason && <p>处理原因　{reason}</p>}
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
