import { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import { errorDetail } from '../client';
import { stickers } from '../../../components/stickers/sticker-codec';
import s from './greeting.module.css';

const sticker = (id: string) => stickers.find((item) => item.id === id)!.url;
const stickerMoves = new Map([
  ['ArrowLeft', -1],
  ['ArrowRight', 1],
  ['ArrowUp', -3],
  ['ArrowDown', 3]
]);
export const greetings = [
  { label: '挥手', url: '/artzoo/preview/profile/wave.webp', text: '向你挥了挥手' },
  { label: '比心', url: sticker('07'), text: '向你比了个心' },
  { label: '拥抱', url: sticker('10'), text: '给了你一个拥抱' },
  { label: '欢呼', url: sticker('01'), text: '为你欢呼' },
  { label: '摸头', url: sticker('11'), text: '摸了摸你的头' },
  { label: '送花', url: '/artzoo/preview/profile/flowers.webp', text: '送了你一束花' }
];

export type Greeting = (typeof greetings)[number];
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

type ConversationFor = (sender: string, recipient: string) => GreetingConversation;
const unavailable: ConversationFor = () => ({});

// Without a service the picker can show stickers, but cannot mark one as sent.
export function useGreetingExchange(conversation: ConversationFor = unavailable) {
  return { conversation };
}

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
  send?(item: Greeting): void | Promise<void>;
}) {
  const first = useRef<HTMLButtonElement>(null);
  const dismiss = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState('');
  useEffect(() => {
    if (reply) (send ? first : dismiss).current?.focus({ preventScroll: true });
  }, [reply, send]);

  async function choose(item: Greeting) {
    if (!send || busy) return;
    setBusy(true);
    fail('');
    try {
      await send(item);
    } catch (reason) {
      fail(errorDetail(reason).message);
    } finally {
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
          data-menu-initial={!send ? '' : undefined}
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
            disabled={!send || busy}
            data-menu-initial={send && index === 0 ? '' : undefined}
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
        {!send ? '打招呼暂未开放' : busy ? '正在发送…' : reply ? '仅你们可见' : '仅你们可见 · 每天一次'}
      </div>
    </div>
  );
}
