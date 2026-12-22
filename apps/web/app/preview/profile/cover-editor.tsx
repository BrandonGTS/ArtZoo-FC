import { useEffect, useLayoutEffect, useMemo, useState, type RefObject } from 'react';
import PaperModal from '../../../components/ui/paper-modal';
import { PreviewCoverInput } from '../preview-cover-input';
import { createImageBatch, mediaVariant } from '../media-client';
import { coverPosition, readProfileImage, type ProfileUpload } from './profile-draft';
import { coverView, croppedCover, moveCover } from './cover-crop';
import ImageCrop from './image-crop';
import { profileDialog } from './profile-dialog';
import { useProfileEdit } from './use-profile-edit';
import s from './profile.module.css';

export default function CoverEditor({
  cover,
  close
}: {
  cover: RefObject<HTMLDivElement | null>;
  close(): void;
}) {
  const edit = useProfileEdit(close);
  const [draft, change] = useState(() => ({ ...coverPosition(edit.initial), zoom: 1 }));
  const [image, setImage] = useState<{ bitmap: ImageBitmap; upload?: ProfileUpload }>();
  const [error, fail] = useState(''),
    [busy, setBusy] = useState(true);
  const [ratio, setRatio] = useState(3);

  useEffect(() => {
    let cancelled = false;
    const source = new window.Image();
    source.src = mediaVariant(edit.initial.cover, 'original');
    source
      .decode()
      .then(() => createImageBitmap(source))
      .then((bitmap) => {
        if (cancelled) bitmap.close();
        else setImage({ bitmap });
      })
      .catch(() => {
        if (!cancelled) fail('未能读取原封面，请重新打开或选择新图片。');
      })
      .finally(() => {
        if (!cancelled) setBusy(false);
      });
    return () => {
      cancelled = true;
    };
  }, [edit.initial.cover]);
  useEffect(() => () => image?.bitmap.close(), [image]);

  // The height cap makes the crop depend on the actual width of the profile.
  useLayoutEffect(() => {
    const banner = cover.current;
    if (!banner) return;
    const sync = () => {
      const { width, height } = banner.getBoundingClientRect();
      if (height) setRatio(width / height);
    };
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(banner);
    return () => observer.disconnect();
  }, [cover]);

  const zoomed = draft.zoom > 1;
  const upload = useMemo(
    () => (image && zoomed ? croppedCover(edit.initial.id, image.bitmap, ratio, draft) : image?.upload),
    [draft, edit.initial.id, image, ratio, zoomed]
  );
  const position = zoomed
    ? coverPosition()
    : { coverX: Math.round(draft.coverX), coverY: Math.round(draft.coverY) };
  const initial = coverPosition(edit.initial);
  const unchanged = !upload && initial.coverX === position.coverX && initial.coverY === position.coverY;
  const disabled = edit.blocked || busy || !image || unchanged || !!error;
  const bounds = image && { width: image.bitmap.width, height: image.bitmap.height, ratio };
  return (
    <PaperModal
      {...profileDialog}
      {...edit.dialog}
      width={800}
      title="更换封面"
      onOk={() => !disabled && edit.save(position, upload)}
      okButtonProps={{ disabled }}
    >
      {edit.notice}
      <div className={s.form} data-pause-page-wheel inert={edit.busy || busy}>
        {image && bounds && (
          <ImageCrop
            bitmap={image.bitmap}
            bounds={bounds}
            view={coverView(bounds, zoomed ? draft : { ...position, zoom: 1 })}
            change={(move) => {
              fail('');
              edit.clearError();
              change((current) => moveCover(bounds, current, move));
            }}
          />
        )}
        <div className={s.upload}>
          <PreviewCoverInput
            label="选择封面"
            disabled={busy || edit.busy}
            onChange={async (e) => {
              const input = e.currentTarget;
              const file = input.files?.[0];
              if (!file || busy) return;
              input.value = '';
              fail('');
              setBusy(true);
              try {
                const bitmap = await readProfileImage(file);
                if (!input.isConnected) return bitmap.close();
                const next = createImageBatch(edit.initial.id, [file], 'cover');
                setImage({ bitmap, upload: next });
                change({ ...coverPosition(), zoom: 1 });
                edit.clearError();
              } catch {
                fail('请选择不超过 10 MiB 的有效静态 JPG、PNG 或 WebP 图片。');
              } finally {
                setBusy(false);
              }
            }}
          />
        </div>
        <small>
          <span>放大后保存会裁剪封面。</span>
          <span>要恢复完整画面，需重新选择原图。</span>
        </small>
      </div>
      {busy && <span role="status">正在读取图片…</span>}
      {error && <span role="alert">{error}</span>}
    </PaperModal>
  );
}
