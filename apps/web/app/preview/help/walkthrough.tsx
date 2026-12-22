import { useId, useLayoutEffect, useRef, useState } from 'react';
import { Button } from 'antd';
import { DialogCloseButton } from '../../../components/ui/paper-modal';
import home from '../home/home-preview.module.css';
import MenuIcon from '../profile/menu-icon';
import type { Lesson } from './lessons';
import Example from './example';
import { follow } from './spotlight';
import s from './walkthrough.module.css';

type Props = {
  lesson: Lesson;
  back(): void;
  exit(): void;
};

export default function Walkthrough({ lesson, back, exit }: Props) {
  const instructions = useId();
  const title = useId();
  const stage = useRef<HTMLDialogElement>(null);
  const card = useRef<HTMLElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const spot = useRef<HTMLButtonElement>(null);
  const [index, display] = useState(0);
  const [, heading, detail] = lesson.steps[index]!;
  const last = index === lesson.steps.length - 1;

  function move(direction: -1 | 1) {
    if (last && direction === 1) return back();
    display(Math.max(0, index + direction));
  }

  useLayoutEffect(() => {
    const dialog = stage.current!;
    const tip = card.current!;
    dialog.showModal();
    // In older browsers the same card stays positioned inside the modal.
    if ('popover' in HTMLElement.prototype) tip.showPopover();
    return () => {
      if ('popover' in HTMLElement.prototype && tip.matches(':popover-open')) tip.hidePopover();
      dialog.close();
    };
  }, []);

  useLayoutEffect(() => {
    const tip = card.current!;
    tip.scrollTop = 0;
    const dispose = follow(stage.current!, spot.current!, tip);
    next.current?.focus({ preventScroll: true });
    return dispose;
  }, [index]);

  return (
    <dialog
      ref={stage}
      className={home.previewDialog + ' ' + s.stage}
      aria-label={lesson.title + '引导'}
      aria-describedby={instructions}
      onCancel={(event) => {
        event.preventDefault();
        back();
      }}
      onKeyDown={(event) => {
        if (event.altKey || event.metaKey || event.ctrlKey) return;
        if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
        event.preventDefault();
        move(event.key === 'ArrowRight' ? 1 : -1);
      }}
    >
      <span id={instructions} hidden>
        使用左右方向键切换步骤，按 Esc 返回目录。演示不会提交任何操作。
      </span>
      <Example lesson={lesson} index={index} />
      <button
        ref={spot}
        className={s.spot}
        type="button"
        tabIndex={-1}
        onClick={() => move(1)}
        title={last ? '返回目录' : '点高亮处继续'}
        aria-label={last ? '返回目录' : '查看下一步'}
      />
      <section ref={card} className={s.tip} popover="manual" role="dialog" aria-labelledby={title}>
        <header>
          <span>
            演示 · {lesson.title}　{index + 1} / {lesson.steps.length}
          </span>
          <DialogCloseButton aria-label="退出引导" onClick={exit} />
        </header>
        <div aria-live="polite" aria-atomic="true">
          <h2 id={title}>{heading}</h2>
          <p>{detail}</p>
        </div>
        <footer>
          <button type="button" onClick={back}>
            <MenuIcon name="down" />
            目录
          </button>
          {index > 0 && (
            <Button shape="round" onClick={() => move(-1)}>
              上一步
            </Button>
          )}
          <Button ref={next} shape="round" type="primary" onClick={() => move(1)}>
            {last ? '知道了' : '下一步'}
          </Button>
        </footer>
      </section>
    </dialog>
  );
}
