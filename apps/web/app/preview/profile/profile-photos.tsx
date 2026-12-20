import PreviewImage from '../preview-image';
import { useRef, useState } from 'react';
import { ListPagination } from '../../../components/collection-controls';
import AlbumPhotoViewer from '../album/album-photo-viewer';
import { memberPhotos } from '../album/album-preview-data';
import { usePreviewAlbums } from '../album/preview-albums';
import album from '../album/album-preview.module.css';
import s from './profile-content.module.css';

const pageSize = 12;

export default function ProfilePhotos({ memberId }: { memberId: string }) {
  const { albums } = usePreviewAlbums();
  const photos = memberPhotos(albums, memberId);
  const [requested, setPage] = useState(1);
  const [index, select] = useState(0);
  const [open, show] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  if (!photos.length) return <p className={s.noPhotos}>还没有上传照片</p>;

  const totalPages = Math.ceil(photos.length / pageSize);
  const page = Math.min(requested, totalPages);
  const start = (page - 1) * pageSize;
  return (
    <>
      <ul className={album.photos + ' ' + s.photos} aria-label="个人照片">
        {photos.slice(start, start + pageSize).map((photo, i) => (
          <li key={photo.id}>
            <button
              type="button"
              className={album.photoTile}
              aria-label={'查看' + photo.albumName + ' · ' + photo.name}
              aria-haspopup="dialog"
              onClick={(event) => {
                trigger.current = event.currentTarget;
                select(start + i);
                show(true);
              }}
            >
              <PreviewImage fill src={photo.url} alt="" />
            </button>
            <small title={photo.albumName}>{photo.albumName}</small>
          </li>
        ))}
      </ul>
      <ListPagination
        numbered
        label="个人照片分页"
        page={page}
        totalPages={totalPages}
        onPageChange={setPage}
        getScrollContainer={(nav) => nav.closest<HTMLElement>('.ant-modal-body, [data-preview-page]')}
      />
      <AlbumPhotoViewer
        origin="个人主页"
        album={{ name: '个人照片', photos }}
        open={open}
        index={index}
        onChange={select}
        onClose={() => show(false)}
        afterClose={() => trigger.current?.focus({ preventScroll: true })}
      />
    </>
  );
}
