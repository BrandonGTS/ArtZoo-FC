import { useEffect, useRef, useState } from 'react';
import PreviewImage from '../preview-image';
import ImageCrop from './image-crop';
import { avatarUpload, readProfileImage, type ProfileUpload } from './profile-draft';
import { initialCrop } from '../../../components/members/avatar-crop';
import PaperModal from '../../../components/ui/paper-modal';
import { Icon } from './preview-account';
import { profileDialog } from './profile-dialog';
import s from './profile-editor.module.css';

export type AvatarChoice = { preview: string; upload: ProfileUpload };

type Props = {
  owner: string;
  src: string;
  busy: boolean;
  preparing(value: boolean): void;
  onChange(choice: AvatarChoice): void;
};

export default function AvatarPicker({ owner, src, busy, preparing, onChange }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [image, setImage] = useState<{ bitmap: ImageBitmap; file: File }>();
  const [error, fail] = useState('');
  useEffect(() => () => image?.bitmap.close(), [image]);
  async function choose(file: File) {
    fail('');
    preparing(true);
    try {
      const source = await readProfileImage(file);
      if (input.current) setImage({ bitmap: source, file });
      else source.close();
    } catch (e) {
      fail(e instanceof Error ? e.message : '图片无法读取，请重新选择。');
    } finally {
      preparing(false);
    }
  }
  return (
    <div className={s.picker}>
      <input
        ref={input}
        hidden
        type="file"
        accept="image/jpeg,image/png,image/webp"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void choose(file);
        }}
      />
      <button
        type="button"
        className={s.portrait}
        aria-label="更换头像"
        disabled={busy}
        onClick={() => input.current?.click()}
      >
        <PreviewImage avatarSize={200} src={src} alt="头像预览" />
        <span>
          <Icon name="camera" />
        </span>
      </button>
      {busy && <span role="status">正在读取图片…</span>}
      {error && (
        <span className={s.error} role="alert">
          {error}
        </span>
      )}
      {image && (
        <Crop
          bitmap={image.bitmap}
          close={() => setImage(undefined)}
          apply={(preview, view) =>
            onChange({ preview, upload: avatarUpload(owner, image.file, image.bitmap, view) })
          }
        />
      )}
    </div>
  );
}

function Crop({
  bitmap,
  close,
  apply
}: {
  bitmap: ImageBitmap;
  close(): void;
  apply(preview: string, view: ReturnType<typeof initialCrop>): void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [view, change] = useState(() => initialCrop(bitmap));
  const [open, setOpen] = useState(true);
  return (
    <PaperModal
      {...profileDialog}
      width={480}
      title="裁剪头像"
      open={open}
      afterClose={close}
      onCancel={() => setOpen(false)}
      cancelText="取消"
      okText="使用头像"
      onOk={() => {
        if (!canvas.current) return;
        apply(canvas.current.toDataURL('image/png'), view);
        setOpen(false);
      }}
    >
      <ImageCrop bitmap={bitmap} preview={canvas} view={view} change={change} />
    </PaperModal>
  );
}
