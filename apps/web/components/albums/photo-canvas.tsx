'use client';
import Image from 'next/image';
import { Button } from 'antd';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import './photo-canvas.css';

export function ToolIcon({ kind }: { kind: 'back' | 'previous' | 'next' | 'plus' | 'minus' }) {
  return (
    <svg
      aria-hidden="true"
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {kind === 'back' ? (
        <path d="M20 12H4m7-7-7 7 7 7" />
      ) : kind === 'previous' ? (
        <path d="m15 5-7 7 7 7" />
      ) : kind === 'next' ? (
        <path d="m9 5 7 7-7 7" />
      ) : kind === 'plus' ? (
        <path d="M5 12h14M12 5v14" />
      ) : (
        <path d="M5 12h14" />
      )}
    </svg>
  );
}
type PhotoCanvasImage = { description: string; originalName: string; rotation: number } & (
  { previewUrl: string; width?: number; height?: number } | { color: string; width: number; height: number }
);

export function PhotoCanvas({ photo, navigation }: { photo: PhotoCanvasImage; navigation: ReactNode }) {
  const viewport = useRef<HTMLDivElement>(null),
    drag = useRef<{ id: number; x: number; y: number; startX: number; startY: number } | null>(null);
  const [size, setSize] = useState({ width: 1, height: 1 }),
    [zoom, setZoom] = useState(1),
    [pan, setPan] = useState({ x: 0, y: 0 }),
    [dragging, setDragging] = useState(false);
  const [loadedSize, setLoadedSize] = useState<{ url: string; width: number; height: number }>();
  const measured = 'previewUrl' in photo && loadedSize?.url === photo.previewUrl ? loadedSize : undefined;
  const width = Math.max(1, photo.width ?? measured?.width ?? 1);
  const height = Math.max(1, photo.height ?? measured?.height ?? 1);
  const showDimensions = 'previewUrl' in photo && Boolean((photo.width && photo.height) || measured);
  const sideways = photo.rotation % 180 !== 0;
  const fit = Math.min(
      size.width / (sideways ? height : width),
      size.height / (sideways ? width : height),
      1
    ),
    scale = fit * zoom;
  const imageStyle = {
    width: width * scale,
    height: height * scale,
    left: `calc(50% + ${pan.x}px)`,
    top: `calc(50% + ${pan.y}px)`,
    transform: `translate(-50%, -50%) rotate(${photo.rotation || 0}deg)`
  };
  function adjust(factor: number) {
    setZoom((value) => Math.max(0.25, Math.min(16 / Math.max(fit, 0.01), value * factor)));
  }
  useEffect(() => {
    const node = viewport.current;
    if (!node) return;
    const observer = new ResizeObserver((entries) => {
      const box = entries[0]?.contentRect;
      if (box) setSize({ width: box.width, height: box.height });
    });
    observer.observe(node);
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      setZoom((value) => Math.max(0.25, Math.min(64, value * (event.deltaY < 0 ? 1.15 : 1 / 1.15))));
    };
    node.addEventListener('wheel', wheel, { passive: false });
    return () => {
      observer.disconnect();
      node.removeEventListener('wheel', wheel);
    };
  }, []);
  return (
    <>
      <div
        className={`album-photo-canvas${dragging ? ' is-dragging' : ''}`}
        ref={viewport}
        tabIndex={0}
        role="group"
        aria-label="照片预览，可滚轮缩放、拖动查看；聚焦后方向键平移，加减键缩放，Home适应窗口"
        onKeyDown={(event) => {
          if (event.altKey || event.ctrlKey || event.metaKey) return;
          const step = event.shiftKey ? 160 : 80;
          const directions: Record<string, [number, number]> = {
            ArrowLeft: [step, 0],
            ArrowRight: [-step, 0],
            ArrowUp: [0, step],
            ArrowDown: [0, -step]
          };
          const direction = directions[event.key];
          if (direction) setPan((value) => ({ x: value.x + direction[0]!, y: value.y + direction[1]! }));
          else if (event.key === '+' || event.key === '=') adjust(1.25);
          else if (event.key === '-' || event.key === '_') adjust(1 / 1.25);
          else if (event.key === 'Home') {
            setZoom(1);
            setPan({ x: 0, y: 0 });
          } else return;
          event.preventDefault();
          event.stopPropagation();
        }}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.preventDefault();
          drag.current = {
            id: event.pointerId,
            x: event.clientX,
            y: event.clientY,
            startX: pan.x,
            startY: pan.y
          };
          event.currentTarget.setPointerCapture(event.pointerId);
          setDragging(true);
        }}
        onPointerMove={(event) => {
          const pointer = drag.current;
          if (pointer?.id === event.pointerId)
            setPan({
              x: pointer.startX + event.clientX - pointer.x,
              y: pointer.startY + event.clientY - pointer.y
            });
        }}
        onPointerUp={(event) => {
          if (drag.current?.id === event.pointerId) {
            drag.current = null;
            setDragging(false);
            if (event.currentTarget.hasPointerCapture(event.pointerId))
              event.currentTarget.releasePointerCapture(event.pointerId);
          }
        }}
        onPointerCancel={() => {
          drag.current = null;
          setDragging(false);
        }}
      >
        {'previewUrl' in photo ? (
          <Image
            unoptimized
            draggable={false}
            src={photo.previewUrl}
            alt={photo.description || photo.originalName}
            width={width}
            height={height}
            style={imageStyle}
            onLoad={
              photo.width && photo.height
                ? undefined
                : ({ currentTarget: image }) => {
                    if (image.naturalWidth && image.naturalHeight) {
                      setLoadedSize({
                        url: photo.previewUrl,
                        width: image.naturalWidth,
                        height: image.naturalHeight
                      });
                    }
                  }
            }
          />
        ) : (
          <span
            role="img"
            aria-label={photo.originalName}
            style={{ ...imageStyle, position: 'absolute', background: photo.color, pointerEvents: 'none' }}
          />
        )}
      </div>
      <div className="album-photo-bottom">
        <p className="album-photo-filename" title={photo.originalName}>
          {photo.originalName}
          {showDimensions ? (
            <span>
              {' '}
              ({width} × {height})
            </span>
          ) : null}
        </p>
        <div className="album-photo-toolbar">
          <div className="album-photo-zoom">
            <Button
              type="text"
              aria-label="放大照片"
              onClick={() => adjust(1.25)}
              icon={<ToolIcon kind="plus" />}
            />
            <Button
              type="text"
              aria-label="缩小照片"
              onClick={() => adjust(1 / 1.25)}
              icon={<ToolIcon kind="minus" />}
            />
            <Button
              type="text"
              aria-label="按原始尺寸一比一查看"
              onClick={() => {
                setZoom(1 / Math.max(fit, 0.001));
                setPan({ x: 0, y: 0 });
              }}
            >
              1:1
            </Button>
            <Button
              type="text"
              onClick={() => {
                setZoom(1);
                setPan({ x: 0, y: 0 });
              }}
              aria-label="适应窗口"
            >
              适应
            </Button>
            <span className="album-photo-scale" aria-live="polite">
              {Math.round(scale * 100)}%
            </span>
          </div>
          {navigation}
        </div>
      </div>
    </>
  );
}
