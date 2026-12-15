import { useId, useLayoutEffect, useRef, useState } from 'react';
import { Button } from 'antd';
import home from '../home/home-preview.module.css';
import MenuIcon from '../profile/menu-icon';
import { opensExample, type Lesson } from './lessons';
import { follow, type GuideStatus } from './spotlight';
import s from './walkthrough.module.css';

type Props = {
  lesson: Lesson;
  onLaunch(status: GuideStatus): void;
  back(): void;
  exit(): void;
};

export default function Walkthrough({ lesson, onLaunch, back, exit }: Props) {
  const instructions = useId();
  const stage = useRef<HTMLDialogElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const card = useRef<HTMLElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const tracker = useRef<ReturnType<typeof follow> | null>(null);
  const [current, display] = useState({ index: 0, version: 0 });
  const [target, request] = useState(current);
  const [status, report] = useState<GuideStatus>('waiting');
  const [, heading, detail] = lesson.steps[current.index]!;
  const last = current.index === lesson.steps.length - 1;
  const ready = status === 'ready';
  const previous = target.index < current.index;

  function move(direction: number) {
    const index = current.index + direction;
    if (!ready || index < 0) return;
    if (index === lesson.steps.length) return back();
    const reopen = direction < 0 && opensExample(lesson.steps[index]!);
    report('waiting');
    request({ index, version: current.version + Number(reopen) });
  }

  useLayoutEffect(() => {
    const el = stage.current!;
    return () => el.close();
  }, []);
  useLayoutEffect(() => {
    const el = stage.current!;
    const observer = follow(frame.current!, card.current!, lesson.steps, target.index, (state) => {
      if (state === 'ready') display(target);
      if (!el.open) onLaunch(state);
      report(state);
    });
    tracker.current = observer;
    return observer.dispose;
  }, [lesson, target, onLaunch]);
  useLayoutEffect(() => {
    if (!ready) return;
    const el = stage.current!;
    if (!el.open) el.showModal();
    card.current!.scrollTop = 0;
    tracker.current?.measure();
    next.current?.focus({ preventScroll: true });
  }, [ready, current]);

  // Stepping back across a dialog rebuilds the example. Keep the old frame
  // visible until the replacement and its highlighted control are ready.
  const versions = current.version === target.version ? [current.version] : [current.version, target.version];
  return (
    <dialog
      ref={stage}
      className={home.previewDialog + ' ' + s.stage}
      aria-label={lesson.title + '引导'}
      aria-describedby={instructions}
      data-status={status}
      onCancel={(event) => {
        event.preventDefault();
        back();
      }}
      onKeyDown={(e) => {
        if (e.altKey || e.metaKey || e.ctrlKey) return;
        if (e.key === 'ArrowRight') move(1);
        if (e.key === 'ArrowLeft') move(-1);
      }}
    >
      <span id={instructions} hidden>
        使用左右方向键切换步骤，按 Esc 返回目录。演示不会提交任何操作。
      </span>
      {versions.map((version) => (
        <iframe
          ref={version === target.version ? frame : undefined}
          key={version}
          data-standby={version !== current.version || undefined}
          src={'/preview/' + lesson.page}
          title="独立引导演示"
          inert
          tabIndex={-1}
          sandbox="allow-scripts allow-same-origin"
        />
      ))}
      <button
        className={s.spot}
        type="button"
        tabIndex={-1}
        disabled={!ready}
        onClick={() => move(1)}
        title={last ? '返回目录' : '点高亮处继续'}
        aria-label={last ? '返回目录' : '查看下一步'}
      />
      <section ref={card} className={s.tip}>
        <header>
          <span>演示 · {lesson.title}</span>
          <button aria-label="退出引导" type="button" onClick={exit}>
            ×
          </button>
        </header>
        <div aria-live="polite" aria-atomic="true">
          <h2>{heading}</h2>
          <p>{status === 'error' ? '演示未能载入。请重试，或返回目录选择其他主题。' : detail}</p>
        </div>
        <footer>
          <button type="button" onClick={back}>
            <MenuIcon name="down" />
            目录
          </button>
          {current.index > 0 && status !== 'error' && (
            <Button
              shape="round"
              aria-disabled={!ready}
              aria-busy={!ready && previous}
              onClick={() => move(-1)}
            >
              {previous && status === 'loading' ? '加载中' : '上一步'}
            </Button>
          )}
          {status === 'error' ? (
            <Button
              shape="round"
              onClick={() => {
                report('waiting');
                request({ ...target, version: target.version + 1 });
              }}
            >
              重试
            </Button>
          ) : (
            <Button
              ref={next}
              shape="round"
              type="primary"
              aria-disabled={!ready}
              aria-busy={!ready && !previous}
              onClick={() => move(1)}
            >
              {!previous && status === 'loading' ? '加载中' : last ? '知道了' : '下一步'}
            </Button>
          )}
        </footer>
      </section>
    </dialog>
  );
}
