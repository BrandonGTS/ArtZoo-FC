import test from 'node:test';
import assert from 'node:assert/strict';
import { setStatus, visibleNotices } from '../../apps/web/app/preview/messages/inbox.ts';
import { greetingInbox, greetingNotices } from '../../apps/web/app/preview/profile/greeting-inbox.ts';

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

test('same-name members have separate greeting, response and read histories in both directions', () => {
  const people = ['invite-a', 'invite-b', 'recipient'].map((id) => ({
    id,
    name: '云',
    avatar: id,
    active: true
  }));
  const exchanges = new Map();
  function between(from, to) {
    const key = from + '/' + to;
    if (!exchanges.has(key)) exchanges.set(key, conversation());
    return exchanges.get(key);
  }
  const items = (id) => greetingNotices(id, people, between);
  const send = (from, to, sentAt) =>
    between(from, to).setExchange({ day: '2026-12-19', sentAt, sent: wave, read: false });
  send('invite-a', 'recipient', 1);
  send('invite-b', 'recipient', 2);
  send('recipient', 'recipient', 3);
  send('recipient', 'invite-a', 4);
  send('recipient', 'invite-b', 5);
  const [second, first] = items('recipient');
  assert.deepEqual(
    items('recipient').map((item) => item.avatar),
    ['invite-b', 'invite-a']
  );
  assert.notEqual(first.id, second.id);
  first.markRead();
  assert.deepEqual(
    items('recipient').map((item) => item.fresh),
    [true, false]
  );
  items('recipient')[1].respond(heart);
  assert.equal(items('recipient')[1].respond, undefined);
  assert.equal(typeof items('recipient')[0].respond, 'function');
  assert.deepEqual(
    items('invite-a').map((item) => item.sticker),
    [heart, wave]
  );
  assert.deepEqual(
    items('invite-b').map((item) => item.sticker),
    [wave]
  );
  const incoming = items('invite-a')[1];
  const status = setStatus({}, [incoming.id], 'read');
  assert.equal(visibleNotices(items('invite-b'), status)[0].fresh, true);
  assert.deepEqual(
    visibleNotices(items('invite-a'), status).map((item) => item.fresh),
    [true, false]
  );
  people[1].active = false;
  people[1].name = '新名字';
  assert.equal(items('recipient')[0].name, '新名字');
  assert.equal(items('recipient')[0].respond, undefined);
  assert.deepEqual(items('anonymous'), []);
});
