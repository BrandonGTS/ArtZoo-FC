import { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import { errorDetail } from '../client';
import { greetings, type Greeting } from './greeting-client';
export { greetings, type Greeting };
import s from './greeting.module.css';

const stickerMoves = new Map([
  ['ArrowLeft', -1],
  ['ArrowRight', 1],
  ['ArrowUp', -3],
  ['ArrowDown', 3]
]);
export type Exchange = {
  day?: string;
  sent: Greeting;
  sentAt?: number;
  read: boolean;
  reply?: Greeting;
  repliedAt?: number;
  replyRead?: boolean;
};

export type GreetingConversation = {
  exchange?: Exchange;
  setExchange?(value: Exchange): Promise<void>;
};

export function GreetingPicker({
  name,
  reply = false,
  dialog = false,
  close,
  send
}: {
  name: string;
  reply?: boolean;
  dialog?: boolean;
  close(): void;
  send(item: Greeting): Promise<void>;
}) {
  const first = useRef<HTMLButtonElement>(null);
  const dismiss = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState('');
  const locked = useRef(false);
  useEffect(() => {
    if (reply) first.current?.focus({ preventScroll: true });
  }, [reply]);

  async function choose(item: Greeting) {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    fail('');
    try {
      await send(item);
      if (dismiss.current) close();
    } catch (reason) {
      fail(errorDetail(reason).message);
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }
  return (
    <div className={s.picker} data-pause-page-wheel="">
      <div className={s.title}>
        <strong>
          {reply ? '回复' : '向'}
          {name}
          {reply ? '' : '打招呼'}
        </strong>
        <button
          type="button"
          role={dialog ? undefined : 'menuitem'}
          tabIndex={dialog ? undefined : -1}
          ref={dismiss}
          aria-label={reply ? '返回消息' : '关闭打招呼'}
          onClick={close}
        >
          <svg
            aria-hidden="true"
            width="20"
            height="20"
            viewBox="0 0 24 24"
            stroke="currentColor"
            strokeWidth="1.6"
          >
            <path d="M5 5l14 14M19 5 5 19" />
          </svg>
        </button>
      </div>
      <div
        className={s.options}
        data-greetings=""
        onKeyDown={(event) => {
          // Only the sticker grid has two-dimensional navigation.
          const step = stickerMoves.get(event.key);
          if (!step) return;
          event.preventDefault();
          event.stopPropagation();
          const buttons = Array.from(event.currentTarget.querySelectorAll('button'));
          const index = buttons.indexOf(event.target as HTMLButtonElement);
          (buttons[index + step] ?? dismiss.current)?.focus();
        }}
      >
        {greetings.map((item, index) => (
          <button
            type="button"
            key={item.label}
            role={dialog ? undefined : 'menuitem'}
            tabIndex={dialog ? undefined : -1}
            ref={index === 0 ? first : undefined}
            aria-disabled={busy}
            data-menu-initial={index === 0 ? '' : undefined}
            onClick={() => void choose(item)}
          >
            <Image unoptimized src={item.url} alt="" width={80} height={96} />
            {item.label}
          </button>
        ))}
      </div>
      {error && <p role="alert">{error}</p>}
      <div className={s.privacy} role="status">
        <svg
          aria-hidden="true"
          width="16"
          height="16"
          viewBox="0 0 24 24"
          stroke="currentColor"
          strokeWidth="1.7"
          fill="none"
        >
          <rect x="4" y="10" width="16" height="12" rx="2" />
          <path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v4" />
        </svg>
        {busy ? '正在发送…' : reply ? '仅你们可见' : '仅你们可见 · 每天一次'}
      </div>
    </div>
  );
}
