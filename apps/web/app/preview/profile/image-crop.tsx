import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { Slider } from 'antd';
import { AVATAR_RULES } from '@artzoo/domain';
import {
  cropPixels,
  cropFrame,
  panCrop,
  wheelZoom,
  zoomCrop,
  type CropBounds,
  type CropView
} from '../../../components/members/avatar-crop';
import s from './profile-editor.module.css';

export default function ImageCrop({
  bitmap,
  bounds = bitmap,
  preview,
  view,
  change
}: {
  bitmap: ImageBitmap;
  bounds?: CropBounds;
  preview?: RefObject<HTMLCanvasElement | null>;
  view: CropView;
  change(update: (value: CropView) => CropView): void;
}) {
  const local = useRef<HTMLCanvasElement>(null);
  const canvas = preview ?? local;
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);
  const { ratio } = bounds;
  const size = ratio ? 1440 : AVATAR_RULES.outputSize;
  const label = ratio ? '封面' : '头像';
  useLayoutEffect(() => {
    const target = canvas.current;
    const context = target?.getContext('2d');
    if (!target || !context) return;
    const { width, height } = cropFrame(bounds, view.zoom);
    const { left, top } = ratio ? { left: view.x, top: view.y } : cropPixels(bounds, view);
    context.clearRect(0, 0, target.width, target.height);
    context.drawImage(bitmap, left, top, width, height, 0, 0, target.width, target.height);
  }, [bitmap, view, canvas, bounds, ratio]);
  useEffect(() => {
    const target = canvas.current;
    if (!target) return;
    function wheel(e: WheelEvent) {
      if (e.ctrlKey) return;
      e.preventDefault();
      const r = (e.currentTarget as HTMLCanvasElement).getBoundingClientRect();
      change((v) =>
        zoomCrop(
          bounds,
          v,
          wheelZoom(v.zoom, e.deltaY, e.deltaMode, r.height),
          (e.clientX - r.left) / r.width,
          (e.clientY - r.top) / r.height
        )
      );
    }
    target.addEventListener('wheel', wheel, { passive: false });
    return () => target.removeEventListener('wheel', wheel);
  }, [bounds, change, canvas]);
  return (
    <div className={s.crop} data-pause-page-wheel>
      <canvas
        ref={canvas}
        width={size}
        height={ratio ? Math.round(size / ratio) : size}
        className={ratio ? s.landscape : undefined}
        style={{ aspectRatio: ratio }}
        role="img"
        aria-label={'裁剪' + label + '预览，用方向键移动图片'}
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
          change((v) => panCrop(bounds, v, dx, dy, clientWidth, clientHeight));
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
          change((v) => panCrop(bounds, v, dx, dy, clientWidth, clientHeight));
        }}
      />
      <p>
        <span>拖动或用方向键移动图片，</span>
        <span>用滚轮或滑块缩放。</span>
      </p>
      <Slider
        min={1}
        max={4}
        step={0.01}
        value={view.zoom}
        ariaLabelForHandle={label + '缩放'}
        tooltip={{ formatter: (value) => value?.toFixed(2) + ' 倍' }}
        onChange={(z) => change((v) => zoomCrop(bounds, v, z))}
      />
    </div>
  );
}
