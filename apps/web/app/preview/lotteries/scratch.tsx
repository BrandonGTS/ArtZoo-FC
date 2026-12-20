import { useLayoutEffect, useRef, type PointerEvent } from 'react';
import { theme } from 'antd';
import { scratchEnough } from './reveal-client';
import styles from './tickets.module.css';

export type FoilState = 'pending' | 'offline' | 'retry';

export default function Scratch({
  reveal,
  focus,
  state
}: {
  reveal?: () => void;
  focus?: boolean;
  state?: FoilState;
}) {
  const blocked = state === 'pending' || state === 'offline';
  const label =
    state === 'pending'
      ? '揭晓中…'
      : state === 'offline'
        ? '联网后重试'
        : state === 'retry'
          ? '点击重试'
          : '刮开查看';
  const {
    token: { colorTextBase, colorWhite, colorInfo }
  } = theme.useToken();
  const foil = useRef<HTMLCanvasElement>(null);
  const stroke = useRef<{ id: number; x: number; y: number } | null>(null);
  const dragged = useRef(false);
  useLayoutEffect(() => {
    const canvas = foil.current!;
    if (canvas.parentElement) delete canvas.parentElement.dataset.scratched;
    stroke.current = null;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    ctx.globalCompositeOperation = 'source-over';
    const silver = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
    const metal = `color-mix(in srgb, ${colorInfo} 22%, ${colorTextBase})`;
    [44, 7, 30, 11, 37].forEach((depth, i) =>
      silver.addColorStop(i / 4, `color-mix(in srgb, ${metal} ${depth}%, ${colorWhite})`)
    );
    ctx.fillStyle = silver;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = colorWhite;
    ctx.globalAlpha = 0.48;
    for (let y = 0; y < canvas.height; y += 8) {
      for (let x = y % 16; x < canvas.width; x += 16) ctx.fillRect(x, y, 3, 3);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'destination-out';
    ctx.lineCap = 'round';
    ctx.lineWidth = 62;
  }, [colorInfo, colorTextBase, colorWhite, state]);

  function scratch(event: PointerEvent<HTMLButtonElement>) {
    const canvas = foil.current!;
    const ctx = canvas.getContext('2d');
    const previous = stroke.current;
    if (blocked || !ctx || event.pointerId !== previous?.id) return;
    const { clientX: x, clientY: y } = event;
    if (Math.hypot(x - previous.x, y - previous.y) < 4) return;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    dragged.current = true;
    event.currentTarget.dataset.scratched = '';
    ctx.beginPath();
    ctx.moveTo((previous.x - rect.left) * scaleX, (previous.y - rect.top) * scaleY);
    ctx.lineTo((x - rect.left) * scaleX, (y - rect.top) * scaleY);
    ctx.stroke();
    stroke.current = { id: event.pointerId, x, y };
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    if (scratchEnough(data)) {
      stroke.current = null;
      reveal?.();
    }
  }

  const canvas = <canvas width={320} height={240} ref={foil} aria-hidden="true" />;
  if (!reveal)
    return (
      <div className={styles.foil} role="status">
        {canvas}
        <span>待揭晓</span>
      </div>
    );
  return (
    <button
      className={styles.foil}
      autoFocus={focus}
      type="button"
      aria-busy={state === 'pending' || undefined}
      aria-disabled={blocked || undefined}
      aria-label={state ? label : '刮开或点击揭晓结果'}
      onPointerDown={(event) => {
        if (blocked || !event.isPrimary || event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        dragged.current = false;
        stroke.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
      }}
      onPointerMove={scratch}
      onLostPointerCapture={() => {
        stroke.current = null;
      }}
      onClick={(event) => {
        if (!blocked && (event.detail === 0 || !dragged.current)) reveal();
      }}
    >
      {canvas}
      <span role="status">{label}</span>
    </button>
  );
}
