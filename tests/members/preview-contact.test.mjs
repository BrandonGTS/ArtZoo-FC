import assert from 'node:assert/strict';
import test from 'node:test';
import { samples } from '../fixtures/messages/inbox.ts';
import {
  canManageContacts,
  contactLimited,
  previewAdminPhone,
  processContact
} from '../fixtures/contact/preview-contact.ts';
import { contactNotice, validateContact } from '../../apps/web/app/preview/contact/preview-contact.ts';
import {
  inboxPage,
  initialView,
  setStatus,
  visibleNotices
} from '../../apps/web/app/preview/messages/inbox.ts';
import { greetingInbox } from '../../apps/web/app/preview/profile/greeting-inbox.ts';

const now = Date.parse('2026-01-01T16:01:00Z');
const entry = {
  id: 'contact-first',
  qq: '123456789',
  message: '想申请加入部队。\n晚上在线。',
  createdAt: now
};
const view = { ...initialView, category: '系统', only: true };

test('only the signed-in demo administrator sees contact requests, never a guest, alias or invitee', () => {
  const admin = { member: 'owner', demo: true, phone: previewAdminPhone };
  assert.equal(canManageContacts('owner', admin), true);
  assert.equal(canManageContacts('anonymous', admin), false);
  assert.equal(canManageContacts('guest', admin), false);
  assert.equal(canManageContacts('owner', { ...admin, demo: false }), false);
  assert.equal(canManageContacts('owner', { ...admin, phone: previewAdminPhone.slice(-4) }), false);
  assert.equal(canManageContacts('owner', { ...admin, phone: '13800000612' }), false);
});

test('switching back to the owner after a different login never restores the old inbox access', () => {
  const login = { member: 'guest', demo: true, phone: previewAdminPhone };
  assert.equal(canManageContacts('owner'), false);
  assert.equal(canManageContacts('guest', login), false);
  assert.equal(canManageContacts('owner', login), false);
});

test('QQ and text are validated independently, including the site sticker policy', () => {
  assert.deepEqual(validateContact(entry), {});
  assert.deepEqual(validateContact({ qq: '12345', message: '字'.repeat(500) }), {});
  assert.deepEqual(validateContact({ qq: '123456789012', message: '你好 😊' }), {});
  for (const qq of ['', '1234', '012345', '9999999999999', '123a56'])
    assert.ok(validateContact({ ...entry, qq }).qq);
  for (const message of ['', ' \n ', '字'.repeat(501), '有\u0000控制符', '图片[rs1:07]'])
    assert.ok(validateContact({ ...entry, message }).message);
  assert.deepEqual(Object.keys(validateContact({ qq: '', message: '' })), ['qq', 'message']);
});

test('an accepted request consumes the local limits, including after processing', () => {
  const done = processContact([entry], entry.id, '管理员', now);
  assert.equal(contactLimited(done, entry.qq, now + 59999), true);
  assert.equal(contactLimited(done, entry.qq, now + 60000), false);
  assert.equal(contactLimited(done, '88888', now), false);
  const three = [0, 1, 2].map((i) => ({ ...entry, createdAt: now + i * 60000 }));
  assert.equal(contactLimited(three, entry.qq, now + 86399999), true);
  assert.equal(contactLimited(three, entry.qq, now + 86400000), false);
  const burst = Array.from({ length: 10 }, (_, i) => ({ ...entry, qq: String(10000 + i) }));
  assert.equal(contactLimited(burst, entry.qq, now), true);
  assert.equal(contactLimited(burst, entry.qq, now + 60000), false);
});

test('only generic metadata reaches either inbox, grouped by Beijing date', () => {
  const item = contactNotice(entry, now);
  assert.deepEqual(item, {
    id: entry.id,
    name: '访客留言',
    text: '',
    type: '系统',
    target: 'contact',
    icon: 'mail',
    processed: false,
    fresh: true,
    createdAt: entry.createdAt,
    day: 0,
    time: '刚刚'
  });
  assert.equal(inboxPage([item], initialView).unread.length, 1);
  assert.deepEqual(inboxPage([item], view).rows, [item]);
  assert.deepEqual(inboxPage([item], { ...view, category: '互动' }).rows, []);
  const yesterday = contactNotice({ ...entry, createdAt: now - 120000 }, now);
  assert.equal(yesterday.day, 1);
  assert.equal(yesterday.time, '2 分钟前');
  assert.equal(contactNotice(entry, now + 2 * 86400000).day, 2);
});

test('yesterday’s requests cannot displace today’s messages from the bell or first page', () => {
  const older = Array.from({ length: 7 }, (_, i) =>
    contactNotice({ ...entry, id: 'contact-' + i, createdAt: now - 120000 }, now)
  );
  const today = [
    { id: 'greeting', day: 0 },
    { id: 'move', day: 0 }
  ];
  const messages = visibleNotices([...older, ...today], {});
  const ids = (rows) => rows.map((row) => row.id);
  assert.deepEqual(ids(messages.slice(0, 5)), ['greeting', 'move', 'contact-0', 'contact-1', 'contact-2']);
  assert.deepEqual(ids(inboxPage(messages, initialView).rows), ids([...today, ...older.slice(0, 5)]));
  assert.deepEqual(ids(inboxPage(messages, view).rows), ids(older));
});

test('the bell and first page interleave real requests with sample messages by their displayed age', () => {
  const at = Date.parse('2026-01-02T05:30:00Z');
  const moves = [{ text: '向你挥了挥手' }, { label: '比心' }];
  const examples = samples(false, moves, undefined, assert.fail, at);
  const request = (minutes) =>
    contactNotice({ ...entry, id: 'contact-' + minutes, createdAt: at - minutes * 60000 }, at);
  const merge = (minutes) => visibleNotices([...minutes.map(request), ...examples], {});
  const ids = (rows) => rows.map((row) => row.id);
  const old = merge([150, 151, 152, 153, 154]);
  assert.deepEqual(ids(old.slice(0, 5)), ['wave', 'comment', 'move', 'response', 'contact-150']);
  const mixed = merge([0, 5, 15, 30, 180]);
  const expected = ['contact-0', 'wave', 'contact-5', 'comment', 'contact-15', 'move', 'contact-30'];
  assert.deepEqual(ids(inboxPage(mixed, initialView).rows), expected);
  assert.deepEqual(ids(mixed.slice(0, 5)), expected.slice(0, 5));
  const prior = merge([17 * 60, 72 * 60 + 1]).filter((row) => row.day > 0);
  assert.deepEqual(ids(prior), [
    'prize',
    'contact-1020',
    'join',
    'system',
    'like',
    'draw',
    'contact-4321',
    'organize'
  ]);
});

test('new greetings and replies stay reachable when five visitor messages already fill the bell', () => {
  const wave = { label: '挥手', text: '向你挥了挥手' };
  const incoming = { exchange: { sent: wave, sentAt: now - 1, read: false } };
  const outgoing = { exchange: { sent: wave, sentAt: now - 5, reply: wave, repliedAt: now + 1 } };
  const greetings = greetingInbox(incoming, outgoing).greetings.map((row) => ({
    id: row.kind,
    day: 0,
    createdAt: row.createdAt
  }));
  const contacts = Array.from({ length: 5 }, (_, i) =>
    contactNotice({ ...entry, id: 'contact-' + i, createdAt: now - i * 2 }, now)
  );
  const ids = (items) => items.map((item) => item.id);
  const mixed = visibleNotices([...contacts, ...greetings], { 'contact-0': 'read' });
  assert.deepEqual(ids(mixed.slice(0, 5)), ['reply', 'contact-0', 'greeting', 'contact-1', 'contact-2']);
  assert.deepEqual(ids(visibleNotices(greetings, {})), ['greeting', 'reply']);
});

test('reading, undoing and dismissing a reminder never process it or remove its source', () => {
  const notices = [contactNotice(entry, now)];
  const read = setStatus({}, [entry.id], 'read');
  const seen = visibleNotices(notices, read);
  assert.equal(seen[0].processed, false);
  assert.deepEqual(inboxPage(seen, view).rows, []);
  assert.deepEqual(inboxPage(seen, view, entry.id).rows, seen);
  assert.deepEqual(visibleNotices(notices, setStatus(read, [entry.id], 'unread')), notices);
  const deleted = setStatus(read, [entry.id], 'deleted');
  assert.deepEqual(visibleNotices(notices, deleted), []);
  assert.equal(entry.processed, undefined);
});

test('only the selected request is processed and its first handler and timestamp are preserved', () => {
  const other = { ...entry, id: 'contact-second' };
  const records = [other, entry];
  const done = processContact(records, entry.id, '白桃乌龙', now + 1000);
  assert.equal(done[0], other);
  assert.equal(entry.processed, undefined);
  assert.deepEqual(done[1].processed, { name: '白桃乌龙', at: now + 1000 });
  assert.deepEqual(processContact(done, entry.id, '另一位管理员', now + 2000), done);
  assert.deepEqual(processContact(records, 'missing', '管理员', now), records);
  const restored = visibleNotices([contactNotice(done[1], now)], { [entry.id]: 'unread' });
  assert.equal(restored[0].processed, true);
  assert.equal(restored[0].fresh, true);
  assert.ok(!JSON.stringify(restored).includes('白桃乌龙'));
});
