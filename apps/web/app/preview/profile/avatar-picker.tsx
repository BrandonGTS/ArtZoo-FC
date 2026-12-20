import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import PreviewImage from '../preview-image';
import { Slider } from 'antd';
import { AVATAR_RULES } from '@artzoo/domain';
import { avatarUpload, readProfileImage, type ProfileUpload } from './profile-draft';
import {
  cropPixels,
  initialCrop,
  panCrop,
  wheelZoom,
  zoomCrop
} from '../../../components/members/avatar-crop';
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
  const [canvas, attach] = useState<HTMLCanvasElement | null>(null);
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);
  const [view, change] = useState(() => initialCrop(bitmap));
  const [open, setOpen] = useState(true);
  const size = AVATAR_RULES.outputSize;
  useLayoutEffect(() => {
    const context = canvas?.getContext('2d');
    if (!context) return;
    const { left, top, side } = cropPixels(bitmap, view);
    context.clearRect(0, 0, size, size);
    context.drawImage(bitmap, left, top, side, side, 0, 0, size, size);
  }, [bitmap, view, size, canvas]);
  useEffect(() => {
    if (!canvas) return;
    function wheel(e: WheelEvent) {
      if (e.ctrlKey) return;
      e.preventDefault();
      const r = (e.currentTarget as HTMLCanvasElement).getBoundingClientRect();
      change((v) =>
        zoomCrop(
          bitmap,
          v,
          wheelZoom(v.zoom, e.deltaY, e.deltaMode, r.height),
          (e.clientX - r.left) / r.width,
          (e.clientY - r.top) / r.height
        )
      );
    }
    canvas.addEventListener('wheel', wheel, { passive: false });
    return () => canvas.removeEventListener('wheel', wheel);
  }, [bitmap, canvas]);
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
        if (!canvas) return;
        apply(canvas.toDataURL('image/png'), view);
        setOpen(false);
      }}
    >
      <div className={s.crop} data-pause-page-wheel>
        <canvas
          ref={attach}
          width={size}
          height={size}
          role="img"
          aria-label="裁剪头像预览，用方向键移动图片"
          tabIndex={0}
          onPointerDown={(e) => {
            if (!e.isPrimary || e.button !== 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
          }}
          onPointerMove={(e) => {
            const anchor = drag.current;
            if (!anchor || anchor.id !== e.pointerId) return;
            const dx = e.clientX - anchor.x,
              dy = e.clientY - anchor.y;
            const { clientWidth, clientHeight } = e.currentTarget;
            change((v) => panCrop(bitmap, v, dx, dy, clientWidth, clientHeight));
            drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
          }}
          onLostPointerCapture={() => {
            drag.current = null;
          }}
          onKeyDown={(e) => {
            const dx = e.key === 'ArrowLeft' ? -6 : e.key === 'ArrowRight' ? 6 : 0;
            const dy = e.key === 'ArrowUp' ? -6 : e.key === 'ArrowDown' ? 6 : 0;
            if (!dx && !dy) return;
            e.preventDefault();
            const { clientWidth, clientHeight } = e.currentTarget;
            change((v) => panCrop(bitmap, v, dx, dy, clientWidth, clientHeight));
          }}
        />
        <p>拖动或用方向键移动图片，用滚轮或滑块缩放。</p>
        <Slider
          min={1}
          max={4}
          step={0.01}
          value={view.zoom}
          ariaLabelForHandle="头像缩放"
          tooltip={{ formatter: (value) => value?.toFixed(2) + ' 倍' }}
          onChange={(z) => change((v) => zoomCrop(bitmap, v, z))}
        />
      </div>
    </PaperModal>
  );
}
