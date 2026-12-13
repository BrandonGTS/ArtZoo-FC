import type { Exchange, Greeting } from './greeting';

type Conversation = { exchange?: Exchange; setExchange(value: Exchange): void };
type Notice = {
  kind: 'greeting' | 'reply';
  day?: string;
  sticker: Greeting;
  text: string;
  detail: string;
  fresh: boolean;
  markRead(): void;
};

// A member can receive both a greeting and a response to their own greeting on the same day.
export function greetingInbox(incoming: Conversation, outgoing: Conversation) {
  const greetings: Notice[] = [];
  const received = incoming.exchange;
  const sent = outgoing.exchange;
  if (received) {
    greetings.push({
      kind: 'greeting',
      day: received.day,
      sticker: received.sent,
      text: received.sent.text,
      detail: received.reply ? '已回应 · ' + received.reply.label : '回个招呼',
      fresh: !received.read,
      markRead: () => incoming.setExchange({ ...received, read: true })
    });
  }
  if (sent?.reply) {
    greetings.push({
      kind: 'reply',
      day: sent.day,
      sticker: sent.reply,
      text: '回应了你 · ' + sent.reply.label,
      detail: '刚刚',
      fresh: !sent.replyRead,
      markRead: () => outgoing.setExchange({ ...sent, replyRead: true })
    });
  }
  const respond =
    received && !received.reply
      ? (reply: Greeting) => incoming.setExchange({ ...received, read: true, reply })
      : undefined;
  return { greetings, respond };
}
