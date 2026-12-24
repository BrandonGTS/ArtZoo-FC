import { useLayoutEffect, useRef, useState } from 'react';
import type { Lesson } from './lessons';
import { follow } from './spotlight';
import s from './walkthrough.module.css';

type Props = { lesson: Lesson; role: string; back(): void; onward?(): void; exit(): void };
export default function Walkthrough({ lesson, role, back, exit, onward }: Props) {
  const stage = useRef<HTMLDialogElement>(null),
    frame = useRef<HTMLIFrameElement>(null),
    card = useRef<HTMLElement>(null),
    ring = useRef<HTMLDivElement>(null);
  const [index, set] = useState(0),
    [round, restart] = useState(0),
    [small, fold] = useState(false);
  const [, heading, body] = lesson.steps[index]!;
  const last = index === lesson.steps.length - 1;
  const src = lesson.page === 'home' ? '/' : '/' + lesson.page;
  function move(delta: number) {
    if (last && delta === 1) return (onward ?? back)();
    if (delta < 0) restart((n) => n + 1);
    set((i) => Math.max(0, i + delta));
    fold(false);
  }
  useLayoutEffect(() => {
    const dialog = stage.current!;
    dialog.showModal();
    function receive(e: MessageEvent) {
      if (
        e.source === frame.current?.contentWindow &&
        e.origin === location.origin &&
        e.data === 'astra:directory'
      )
        back();
    }
    window.addEventListener('message', receive);
    return () => {
      window.removeEventListener('message', receive);
      dialog.close();
    };
  }, [back]);
  useLayoutEffect(() => {
    return follow(frame.current!, ring.current!, card.current!, lesson, index, () => set(index + 1), back);
  }, [lesson, index, round, back]);
  return (
    <dialog
      ref={stage}
      className={s.stage}
      aria-label={lesson.title}
      onCancel={(e) => {
        e.preventDefault();
        back();
      }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft' && index > 0) move(-1);
        if (e.key === 'ArrowRight') move(1);
      }}
    >
      <iframe
        key={round}
        ref={frame}
        title={'模拟操作 · ' + lesson.title}
        data-astra-practice={role}
        sandbox="allow-scripts allow-same-origin allow-forms"
        src={src}
      />
      <div ref={ring} hidden className={s.ring} />
      <section ref={card} className={s.card} data-small={small}>
        <header>
          <button onClick={() => fold(!small)} aria-expanded={!small}>
            {small ? '展开' : '收起'}引导
          </button>
          <strong>
            练习 · {index + 1} / {lesson.steps.length}
          </strong>
          <button onClick={exit}>退出</button>
        </header>
        <div hidden={small}>
          <div aria-live="polite">
            <h2>{heading}</h2>
            <p>{body}</p>
          </div>
          <small>虚拟数据 · 操作仅在本次练习中生效</small>
          <footer>
            <button onClick={back}>目录</button>
            <button
              onClick={() => {
                set(0);
                restart((n) => n + 1);
              }}
            >
              重来
            </button>
            <button disabled={!index} onClick={() => move(-1)}>
              上一步
            </button>
            <button className={s.primary} onClick={() => move(1)}>
              {last ? (onward ? '下一课' : '完成') : '下一步'}
            </button>
          </footer>
        </div>
      </section>
    </dialog>
  );
}
