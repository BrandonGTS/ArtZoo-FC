'use client';

import { Button } from 'antd';
import { useEffect, useId, useRef, useState } from 'react';
import { ListPagination } from '../../../components/collection-controls';
import PaperModal from '../../../components/ui/paper-modal';
import { useAstra } from '../client';
import PreviewImage from '../preview-image';
import AlbumPhotoViewer from '../album/album-photo-viewer';
import type { PhotoPage } from '../album/album-preview-data';
import { usePreviewAlbums } from '../album/preview-albums';
import { photoStep, profilePhotosPath, readProfilePhotos } from '../album/album-viewer-client';
import { usePreviewAccount } from './preview-account';
import album from '../album/album-preview.module.css';
import s from './profile-content.module.css';

type View = { id: string; pending?: number };
const size = 12;

export default function ProfilePhotos({ memberId }: { memberId: string }) {
  const { viewerId, logged } = usePreviewAccount();
  return logged ? <Gallery key={viewerId + memberId} viewer={viewerId} member={memberId} /> : null;
}

function Gallery({ member, viewer }: { member: string; viewer: string }) {
  const layer = useId();
  const grid = useRef<HTMLUListElement>(null);
  const [query, request] = useState<{ page: number; locate?: string }>({ page: 1 });
  const [view, select] = useState<View>();
  const [open, show] = useState(false);
  const { scope } = usePreviewAlbums();
  const [seen, track] = useState(scope);
  if (seen !== scope) {
    track(scope);
    // A change in another tab may have moved the current photo to a different page.
    if (open && view?.pending === undefined && view?.id) request({ page: query.page, locate: view.id });
  }
  const { data, error, loading, refresh } = useAstra(
    profilePhotosPath(member, query.page, query.locate),
    viewer + ':' + scope,
    0,
    readProfilePhotos
  );
  const [previous, remember] = useState<PhotoPage>();
  if (data && previous !== data) remember(data);
  if (error && previous) remember(undefined);
  // Keep the current slide mounted while its neighbouring batch is in flight.
  const page = data ?? (open && loading ? previous : undefined);
  if (data && !loading && view?.pending !== undefined) {
    const destination = data.items[Math.min(view.pending, data.items.length - 1)];
    select({ id: destination?.id ?? '' });
  }
  const index = page?.items.findIndex((photo) => photo.id === view?.id) ?? -1;
  useEffect(() => {
    const sync = () => show(history.state?.astraPhotoView === layer);
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, [layer]);
  function enter(id: string) {
    history.pushState(
      { astraAuthors: history.state?.astraAuthors, astraPhotoView: layer },
      '',
      location.href
    );
    select({ id });
    show(true);
  }
  function close() {
    if (history.state?.astraPhotoView === layer) history.back();
    else show(false);
  }
  function change(index: number) {
    if (!page || !view || loading) return;
    const step = photoStep(page.page, size, page.total, index);
    if (!step) return;
    if (step.page === page.page) {
      const photo = page.items[step.index];
      if (photo) select({ id: photo.id });
    } else {
      select({ id: view.id, pending: step.index });
      request({ page: step.page });
    }
  }
  const status = loading ? (
    <p className={s.noPhotos} role="status">
      正在加载照片…
    </p>
  ) : error ? (
    <p className={s.noPhotos} role="alert">
      {error} <Button onClick={refresh}>重试</Button>
    </p>
  ) : (
    <p className={s.noPhotos} role="status">
      {open ? '照片可能已移除，或当前账号没有查看权限。' : '还没有上传照片'}
    </p>
  );
  return (
    <>
      {page?.items.length ? (
        <>
          <ul ref={grid} className={album.photos + ' ' + s.photos} aria-label="个人照片">
            {page.items.map((photo) => (
              <li key={photo.id}>
                <button
                  type="button"
                  className={album.photoTile}
                  aria-label={'查看' + photo.albumName + ' · ' + photo.name}
                  aria-haspopup="dialog"
                  onClick={() => enter(photo.id)}
                >
                  <PreviewImage fill src={photo.thumbnail} alt="" />
                </button>
                <small title={photo.albumName}>{photo.albumName}</small>
              </li>
            ))}
          </ul>
          <ListPagination
            numbered
            label="个人照片分页"
            page={page.page}
            totalPages={page.totalPages}
            loading={loading}
            onPageChange={(page) => request({ page })}
            getScrollContainer={(nav) => nav.closest<HTMLElement>('.ant-modal-body, [data-preview-page]')}
          />
          {index >= 0 && (
            <AlbumPhotoViewer
              origin="个人主页"
              album={{ name: '个人照片', photos: page.items }}
              open={open}
              index={index}
              offset={(page.page - 1) * size}
              total={page.total}
              loading={loading}
              onChange={change}
              onClose={close}
              afterClose={() =>
                grid.current?.children[index]?.querySelector('button')?.focus({ preventScroll: true })
              }
            />
          )}
        </>
      ) : (
        !open && status
      )}
      {open && index < 0 && (
        <PaperModal
          open
          title={loading || error ? '个人照片' : '照片暂时无法查看'}
          footer={null}
          onCancel={close}
        >
          {status}
        </PaperModal>
      )}
    </>
  );
}
