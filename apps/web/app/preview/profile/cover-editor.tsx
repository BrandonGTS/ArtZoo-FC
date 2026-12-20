import { useEffect, useLayoutEffect, useState, type RefObject } from 'react';
import Image from 'next/image';
import PaperModal from '../../../components/ui/paper-modal';
import { PreviewCoverInput } from '../preview-cover-input';
import { createImageBatch } from '../media-client';
import { coverPosition, objectPosition, readProfileImage, type ProfileUpload } from './profile-draft';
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
  const [draft, change] = useState(() => coverPosition(edit.initial));
  const [image, setImage] = useState<{ upload: ProfileUpload; url: string }>();
  useEffect(
    () => () => {
      if (image) URL.revokeObjectURL(image.url);
    },
    [image]
  );
  const [error, fail] = useState(''),
    [busy, setBusy] = useState(false);
  const [ratio, setRatio] = useState<number>();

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
  return (
    <PaperModal
      {...edit.dialog}
      title="更换封面"
      onOk={() => !busy && edit.save(draft, image?.upload)}
      okButtonProps={{ disabled: edit.blocked || busy }}
    >
      {edit.notice}
      <div className={s.form} data-pause-page-wheel inert={edit.busy || busy}>
        <Image
          unoptimized
          width={460}
          height={155}
          src={image?.url ?? edit.initial.cover}
          alt="图片预览"
          className={s.banner}
          style={{ aspectRatio: ratio, objectPosition: objectPosition(draft) }}
        />
        <div className={s.upload}>
          <PreviewCoverInput
            label="选择封面"
            onChange={async (e) => {
              const input = e.currentTarget;
              const file = input.files?.[0];
              if (!file || busy) return;
              e.target.value = '';
              fail('');
              setBusy(true);
              try {
                const bitmap = await readProfileImage(file);
                bitmap.close();
                if (!input.isConnected) return;
                const upload = createImageBatch(edit.initial.id, [file], 'cover');
                setImage({ upload, url: URL.createObjectURL(file) });
                change(coverPosition());
                edit.clearError();
              } catch {
                fail('请选择不超过 10 MiB 的有效静态 JPG、PNG 或 WebP 图片。');
              } finally {
                setBusy(false);
              }
            }}
          />
        </div>
        {(['coverX', 'coverY'] as const).map((axis) => (
          <label className={s.position} key={axis}>
            {axis === 'coverX' ? '水平位置' : '垂直位置'}
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={draft[axis]}
              aria-valuetext={draft[axis] + '%'}
              onChange={(event) => {
                edit.clearError();
                change({ ...draft, [axis]: event.currentTarget.valueAsNumber });
              }}
            />
            <span aria-hidden="true">{draft[axis]}%</span>
          </label>
        ))}
      </div>
      {busy && <span role="status">正在读取图片…</span>}
      {error && <span role="alert">{error}</span>}
    </PaperModal>
  );
}
