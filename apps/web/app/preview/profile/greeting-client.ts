import { isMemberId as isUuid, toBeijingParts } from '@artzoo/domain';
import { AccountApiError } from '../../../components/account/api';
import { stickers } from '../../../components/stickers/sticker-codec';
import { apiRead, apiWrite, errorDetail } from '../client';
import type { Notice } from '../messages/inbox';

const sticker = (id: string) => stickers.find((item) => item.id === id)!.url;
export const greetings = [
  { label: '挥手', url: '/artzoo/preview/profile/wave.webp', text: '向你挥了挥手' },
  { label: '比心', url: sticker('07'), text: '向你比了个心' },
  { label: '拥抱', url: sticker('10'), text: '给了你一个拥抱' },
  { label: '欢呼', url: sticker('01'), text: '为你欢呼' },
  { label: '摸头', url: sticker('11'), text: '摸了摸你的头' },
  { label: '送花', url: '/artzoo/preview/profile/flowers.webp', text: '送了你一束花' }
];

export type Greeting = (typeof greetings)[number];

export const greetingFor = (label?: string | null) => greetings.find((item) => item.label === label);

export function greetingQuery(viewer: string, to: string | null) {
  return to && isUuid(viewer) && isUuid(to) && viewer !== to ? 'greetings?to=' + to : null;
}

// The server chooses the business date. This timer only schedules a new read.
export function untilBeijingMidnight(now: number) {
  const { hour, minute, second, millisecond } = toBeijingParts(now);
  return 86400000 - (((hour * 60 + minute) * 60 + second) * 1000 + millisecond);
}

export function greetingNotice(item: Notice): Notice {
  if (item.type !== '打招呼') return item;
  const sticker = item.subjectId && isUuid(item.subjectId) ? greetingFor(item.stickerLabel) : undefined;
  return {
    ...item,
    sticker,
    canRespond: !!sticker && item.canRespond === true && !item.answer,
    answer: sticker ? item.answer : undefined
  };
}

// Keep a picker open during an interrupted refresh. A fresh server result
// always wins, including revoked access and a reply made on another device.
export function currentGreeting(items: Notice[] | undefined, selected: Notice | undefined, code?: string) {
  if (!selected) return;
  const current =
    items?.find((item) => item.id === selected.id) ??
    (!items && code === 'NETWORK_ERROR' ? selected : undefined);
  if (current?.canRespond && current.subjectId === selected.subjectId) return current;
}

function invalid(): never {
  throw new AccountApiError({ code: 'SERVICE_UNAVAILABLE', message: '暂时无法确认招呼状态，请稍后重试。' });
}

function validDay(day: string) {
  return typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day);
}

export async function readGreeting(path: string, signal: AbortSignal) {
  const result = await apiRead<{ day: string; sent: string | null }>(path, signal);
  signal.throwIfAborted();
  if (!validDay(result?.day) || (result.sent !== null && !greetingFor(result.sent))) invalid();
  return result;
}

export function staleGreeting(error: unknown) {
  return ['NOT_FOUND', 'CONFLICT'].includes(errorDetail(error).code);
}

// Retain the key across retries in this editor, never across different greetings.
export function createGreetingWriter() {
  let pending = false;
  let last: { key: string; id: string } | undefined;
  return async function write(subject: { to: string; day: string } | { id: string }, item: Greeting) {
    if (pending) throw new AccountApiError({ code: 'BUSY', message: '正在发送，请稍候。' });
    const sticker = item.label;
    if (!greetingFor(sticker)) invalid();
    const key = JSON.stringify([subject, sticker]);
    if (last?.key !== key) last = { key, id: crypto.randomUUID() };
    pending = true;
    try {
      if ('to' in subject) {
        const result = await apiWrite<{ id: string; sent: string; day: string }>(
          'greetings/send',
          { to: subject.to, sticker },
          last.id
        );
        if (
          typeof result?.id !== 'string' ||
          !isUuid(result.id) ||
          result.sent !== sticker ||
          !validDay(result.day)
        )
          invalid();
      } else {
        const result = await apiWrite<{ id: string; answer: string }>(
          'greetings/respond',
          { id: subject.id, sticker },
          last.id
        );
        if (result?.id !== subject.id || result.answer !== sticker) invalid();
      }
    } finally {
      pending = false;
    }
  };
}
