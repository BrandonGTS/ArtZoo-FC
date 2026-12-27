import Image from 'next/image';
import {
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type PointerEvent,
  type ReactNode
} from 'react';
import { ToolIcon } from '../../../components/albums/photo-canvas';
import type { PreviewPhoto } from './album-preview-data';
import {
  fitImage,
  fitted,
  swipeAction,
  transformView,
  viewportBox,
  type Point,
  type View
} from './photo-gestures';
import s from './mobile-photo-viewer.module.css';

const phone =
  '(width < 37.5rem), (pointer: coarse) and (orientation: landscape) and (height <= 31rem) and (width < 60rem)';
const horizontal = '(orientation: landscape)';
function subscribe(update: () => void) {
  const media = [matchMedia(phone), matchMedia(horizontal)];
  for (const m of media) m.addEventListener('change', update);
  return () => {
    for (const m of media) m.removeEventListener('change', update);
  };
}
function mode() {
  return !matchMedia(phone).matches ? 'desktop' : matchMedia(horizontal).matches ? 'landscape' : 'portrait';
}
export function useViewerMode() {
  return useSyncExternalStore(subscribe, mode, () => 'desktop' as const);
}

type Props = {
  photo: PreviewPhoto;
  name: string;
  title: string;
  origin: string;
  position: number;
  total: number;
  loading: boolean;
  error?: string;
  retry?: () => void;
  close: () => void;
  step: (delta: number) => void;
  children: ReactNode;
};

export default function MobilePhotoViewer({ landscape, ...props }: Props & { landscape: boolean }) {
  const [hidden, hide] = useState(landscape);
  return <PhotoStage key={props.photo.id} {...props} hidden={hidden} hide={hide} />;
}

const center = { x: 0, y: 0 };
const distance = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y);
type Gesture = { start: Point; view: View; span: number; multi: boolean; moved: boolean; time: number };

function PhotoStage({
  photo,
  name,
  title,
  origin,
  position,
  total,
  loading,
  error,
  retry,
  close,
  step,
  children,
  hidden,
  hide
}: Props & { hidden: boolean; hide: (value: boolean) => void }) {
  const stage = useRef<HTMLDivElement>(null);
  const [screen, resize] = useState({ width: innerWidth, height: innerHeight });
  const [natural, measure] = useState(
    'url' in photo ? undefined : { width: Math.round(1200 * photo.ratio), height: 1200 }
  );
  const [view, render] = useState(fitted);
  const current = useRef(fitted);
  const [info, showInfo] = useState(false);
  const [failed, fail] = useState(false);
  const [attempt, reload] = useState(0);
  const [drag, setDrag] = useState<Point>(center);
  const pointers = useRef(new Map<number, Point>());
  const gesture = useRef<Gesture>(null);
  const tap = useRef<{ at: Point; timer: number }>(null);
  const image = fitImage(natural ?? screen, screen);
  const zoomed = view.scale > 1;
  const box = viewportBox(view, image, screen);
  const problem = error || (failed ? '这张照片暂时无法显示' : undefined);
  const visible = !hidden || !!problem;

  function display(next: View) {
    current.current = next;
    render(next);
  }
  function clearTap() {
    if (tap.current) window.clearTimeout(tap.current.timer);
    tap.current = null;
  }
  useLayoutEffect(() => {
    const el = stage.current!;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth && el.clientHeight) resize({ width: el.clientWidth, height: el.clientHeight });
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      clearTap();
    };
  }, []);
  function zoom(scale: number, at: Point = center) {
    clearTap();
    display(transformView(current.current, scale, at, at, image, screen));
    hide(false);
    showInfo(false);
  }
  function point(e: PointerEvent<HTMLDivElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - r.left - r.width / 2, y: e.clientY - r.top - r.height / 2 };
  }
  function contact() {
    const [a, b] = pointers.current.values();
    if (!a) return null;
    return b
      ? { start: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, span: Math.max(distance(a, b), 1) }
      : { start: a, span: 0 };
  }
  function down(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0 || pointers.current.size >= 2) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, point(e));
    const multi = pointers.current.size === 2;
    if (multi) {
      clearTap();
      setDrag(center);
    }
    gesture.current = { ...contact()!, view: current.current, multi, moved: false, time: e.timeStamp };
  }
  function move(e: PointerEvent<HTMLDivElement>) {
    const g = gesture.current;
    if (!g || !pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, point(e));
    const { start: target, span } = contact()!;
    if (!g.moved && !g.multi && distance(g.start, target) < 8) return;
    clearTap();
    g.moved = true;
    if (g.multi || g.view.scale > 1) {
      const scale = g.span ? (g.view.scale * span) / g.span : g.view.scale;
      display(transformView(g.view, scale, g.start, target, image, screen));
      if (g.span) {
        showInfo(false);
        hide(false);
      }
    } else {
      const dx = target.x - g.start.x,
        dy = target.y - g.start.y;
      setDrag(Math.abs(dx) > Math.abs(dy) ? { x: dx * 0.35, y: 0 } : { x: 0, y: Math.max(0, dy * 0.55) });
    }
  }
  function up(e: PointerEvent<HTMLDivElement>) {
    const g = gesture.current;
    if (!g || !pointers.current.delete(e.pointerId)) return;
    const remaining = contact();
    setDrag(center);
    if (remaining) {
      gesture.current = { ...g, ...remaining, view: current.current, multi: true };
      return;
    }
    gesture.current = null;
    const end = point(e);
    const action = swipeAction(end.x - g.start.x, end.y - g.start.y, g.view.scale > 1, g.multi);
    if (action === 'close') return close();
    if (action) return step(action === 'next' ? 1 : -1);
    if (g.moved || g.multi || distance(g.start, end) > 10 || e.timeStamp - g.time > 450) return;
    if (tap.current && distance(tap.current.at, end) < 36) {
      zoom(zoomed ? 1 : 2.5, end);
    } else {
      clearTap();
      tap.current = {
        at: end,
        timer: window.setTimeout(() => {
          tap.current = null;
          if (info) showInfo(false);
          else hide(!hidden);
        }, 260)
      };
    }
  }
  function cancel(e: PointerEvent<HTMLDivElement>) {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.clear();
    gesture.current = null;
    clearTap();
    setDrag(center);
  }
  const transform =
    'translate3d(' + (view.x + drag.x) + 'px,' + (view.y + drag.y) + 'px,0) scale(' + view.scale + ')';
  return (
    <div
      className={s.viewer}
      data-immersive={!visible || undefined}
      data-zoomed={zoomed || undefined}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && info) {
          e.stopPropagation();
          showInfo(false);
        }
      }}
    >
      <div
        className={s.stage}
        ref={stage}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={cancel}
        onLostPointerCapture={cancel}
      >
        {!problem &&
          ('url' in photo ? (
            <Image
              key={attempt}
              src={photo.url}
              alt={name}
              fill
              unoptimized
              draggable={false}
              style={{ transform }}
              onLoad={({ currentTarget: i }) => measure({ width: i.naturalWidth, height: i.naturalHeight })}
              onError={() => fail(true)}
            />
          ) : (
            <span
              role="img"
              aria-label={name}
              style={{ width: image.width, height: image.height, background: photo.color, transform }}
            />
          ))}
      </div>
      <button type="button" className={s.reveal} onClick={() => hide(!visible)}>
        {visible ? '隐藏看图工具' : '显示看图工具'}
      </button>
      {problem && (
        <div className={s.problem}>
          <span role="alert">{problem}</span>
          {(!error || retry) && (
            <button
              type="button"
              onClick={() => {
                if (error) retry?.();
                else {
                  fail(false);
                  reload(attempt + 1);
                }
              }}
            >
              重试
            </button>
          )}
        </div>
      )}
      {visible && (
        <>
          <div className={s.header}>
            <button type="button" aria-label={'返回' + origin} onClick={close}>
              <ToolIcon kind="back" />
            </button>
            <div>
              <strong>{title}</strong>
              <span role="status">{loading ? '正在加载…' : position + ' / ' + total}</span>
            </div>
            <button type="button" aria-label="照片信息" aria-expanded={info} onClick={() => showInfo(!info)}>
              <svg
                viewBox="0 0 24 24"
                width="22"
                height="22"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <circle cx="12" cy="12" r="9" />
                <path d="M12 11v5m0-9v.2" />
              </svg>
            </button>
          </div>
          {info && (
            <div className={s.info}>
              <strong>{name}</strong>
              {natural && (
                <span>
                  {natural.width} × {natural.height} px
                </span>
              )}
            </div>
          )}
          {zoomed && natural && !problem && (
            <div
              aria-hidden="true"
              className={s.map}
              style={{
                width: Math.min(112, (80 * natural.width) / natural.height),
                aspectRatio: String(natural.width / natural.height)
              }}
            >
              {'url' in photo && <Image src={photo.url} alt="" fill unoptimized />}
              <i
                style={{
                  left: box.left * 100 + '%',
                  top: box.top * 100 + '%',
                  width: box.width * 100 + '%',
                  height: box.height * 100 + '%'
                }}
              />
            </div>
          )}
          <div className={s.bottom}>
            {!problem && (
              <div className={s.tools}>
                {zoomed && (
                  <>
                    <button type="button" aria-label="缩小照片" onClick={() => zoom(view.scale / 1.5)}>
                      <ToolIcon kind="minus" />
                    </button>
                    <span>{Number(view.scale.toFixed(2))}×</span>
                  </>
                )}
                <button
                  type="button"
                  disabled={!natural || view.scale >= 16}
                  aria-label="放大照片"
                  onClick={() => zoom(view.scale * 1.5)}
                >
                  <ToolIcon kind="plus" />
                </button>
                {!zoomed && (
                  <button
                    type="button"
                    disabled={!natural}
                    aria-label="按原始尺寸一比一查看"
                    onClick={() => natural && zoom(natural.width / image.width)}
                  >
                    1:1
                  </button>
                )}
                <button type="button" className={s.fit} aria-label="适应窗口" onClick={() => zoom(1)}>
                  <svg
                    viewBox="0 0 24 24"
                    width="19"
                    height="19"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M3 9V4h5m8 0h5v5M3 15v5h5m8 0h5v-5" />
                  </svg>
                  {zoomed && '全图'}
                </button>
              </div>
            )}
            {!zoomed && total > 1 && (
              <div className={s.navigation}>
                <button
                  type="button"
                  data-step="previous"
                  aria-label="上一张照片"
                  disabled={loading || position === 1 || !!error}
                  onClick={() => step(-1)}
                >
                  <ToolIcon kind="previous" />
                </button>
                {children}
                <button
                  type="button"
                  data-step="next"
                  aria-label="下一张照片"
                  disabled={loading || position === total || !!error}
                  onClick={() => step(1)}
                >
                  <ToolIcon kind="next" />
                </button>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
