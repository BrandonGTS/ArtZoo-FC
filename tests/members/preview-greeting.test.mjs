import test from 'node:test';
import assert from 'node:assert/strict';
import { greetingInbox } from '../../apps/web/app/preview/profile/greeting-inbox.ts';

const wave = { label: '挥手', text: '向你挥了挥手', url: 'wave.webp' };
const heart = { label: '比心', text: '向你比了个心', url: 'heart.webp' };

function conversation(exchange) {
  return {
    exchange,
    setExchange(value) {
      this.exchange = value;
    }
  };
}

test('reading and answering a greeting preserves the response to the other direction', () => {
  const incoming = conversation({ sent: wave, read: false });
  const outgoing = conversation({ sent: heart, read: true, reply: wave });
  const inbox = () => greetingInbox(incoming, outgoing);
  const { greetings } = inbox();
  assert.deepEqual(
    greetings.map((item) => item.kind),
    ['greeting', 'reply']
  );
  greetings[0].markRead();
  assert.deepEqual(
    inbox().greetings.map((item) => item.fresh),
    [false, true]
  );
  inbox().respond(heart);
  assert.equal(incoming.exchange.reply, heart);
  assert.equal(outgoing.exchange.reply, wave);
  assert.equal(inbox().respond, undefined);
  inbox().greetings[1].markRead();
  assert.ok(inbox().greetings.every((item) => !item.fresh));
  assert.equal(greetingInbox(outgoing, incoming).greetings[1].fresh, true);
});

test('sending a greeting never allows replying to yourself or replying to a response', () => {
  const incoming = conversation();
  const outgoing = conversation({ sent: wave, read: false });
  assert.deepEqual(greetingInbox(incoming, outgoing).greetings, []);
  greetingInbox(outgoing, incoming).respond(heart);
  const inbox = greetingInbox(incoming, outgoing);
  assert.equal(inbox.greetings.length, 1);
  assert.equal(inbox.greetings[0].sticker, heart);
  assert.equal(inbox.respond, undefined);
});
