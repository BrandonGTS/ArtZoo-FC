import { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import { beijingDateKey, BEIJING_OFFSET_MS } from '@artzoo/domain';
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

export function useGreetingExchange() {
  const [exchanges, update] = useState<Record<string, Exchange>>({});
  const active = Object.keys(exchanges).length > 0;
  useEffect(() => {
    if (!active) return;
    const day = 86400000;
    const timer = window.setTimeout(() => update({}), day - ((Date.now() + BEIJING_OFFSET_MS) % day));
    return () => window.clearTimeout(timer);
  }, [active]);
  return {
    conversation(sender: string, recipient: string) {
      const key = sender + '/' + recipient;
      return {
        exchange: exchanges[key],
        setExchange(value: Exchange) {
          const sentAt = value.sentAt ?? Date.now();
          const day = value.day ?? beijingDateKey(sentAt);
          update((all) => ({ ...all, [key]: { ...value, day, sentAt } }));
        }
      };
    }
  };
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
  send(item: Greeting): void;
}) {
  const first = useRef<HTMLButtonElement>(null);
  const dismiss = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (reply) first.current?.focus({ preventScroll: true });
  }, [reply]);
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
            data-menu-initial={index === 0 ? '' : undefined}
            onClick={() => send(item)}
          >
            <Image unoptimized src={item.url} alt="" width={80} height={96} />
            {item.label}
          </button>
        ))}
      </div>
      <div className={s.privacy}>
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
        仅你们可见{!reply && ' · 每天一次'}
      </div>
    </div>
  );
}
