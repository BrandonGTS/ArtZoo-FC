import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createTicketSession,
  playerTickets,
  stamps
} from '../../apps/web/app/preview/lotteries/ticket-session.ts';
import {
  samples,
  publishedSample,
  ticketForViewer
} from '../../apps/web/app/preview/lotteries/sample-tickets.ts';
import { previewAccess } from '../../apps/web/app/preview/profile/preview-access.ts';
import { participated } from '../../apps/web/app/preview/lotteries/ticket-state.ts';
import { deliveredNotices, visibleNotices } from '../../apps/web/app/preview/messages/inbox.ts';

const before = Date.parse('2026-12-19T15:59:59.999Z');
const owner = { id: 'owner', membership: 'MEMBER', displayName: '白桃乌龙', active: true };
const invited = { ...owner, id: 'new' };
const friend = { ...owner, id: 'friend', membership: 'FRIEND', displayName: '山岚' };
const visitor = { ...friend, id: 'anonymous', active: false };
const member = previewAccess('owner', '正式成员', 'NONE');
const guest = previewAccess('anonymous', '其他亲友', 'NONE');
const own = (session, person = owner) => playerTickets(session.snapshot(), person);
const ticket = (session, id, person = owner) => own(session, person).rows.find((row) => row.id === id);
const publish = (session, id, overrides = {}, access = member) => {
  const item = publishedSample({
    idempotencyKey: id,
    title: '月度奖券',
    kind: 'MONTHLY',
    mode: 'AUTO',
    month: '2026-12',
    audience: 'MEMBER_FRIEND',
    minDays: 1,
    drawAt: '2026-12-22T00:00:00+08:00',
    prizes: [{ quantity: 1, name: '礼盒' }],
    ...overrides
  });
  session.publish(
    { ...item, createdAt: new Date(before).toISOString(), serverNow: new Date(before).toISOString() },
    access,
    owner.displayName
  );
};

test('one daily stamp per account at Beijing midnight across all matching tickets, including later publication', () => {
  const s = createTicketSession(samples, before);
  assert.equal(ticket(s, 'coins').mine.count, 14);
  assert.equal(ticket(s, 'coins', invited).mine.count, 0);
  assert.equal(s.checkin(visitor, before), false);
  assert.equal(s.checkin(invited, before), true);
  assert.equal(s.checkin(invited, before), false);
  publish(s, 'today');
  publish(s, 'later', { minDays: 2 });
  publish(s, 'next', { month: '2027-01', drawAt: '2027-01-02T00:00:00+08:00' });
  assert.equal(ticket(s, 'today', invited).mine.state, 'ACTIVE');
  assert.equal(ticket(s, 'later', invited).mine.state, 'NONE');
  assert.equal(ticket(s, 'next', invited).mine.count, 0);
  assert.equal(ticket(s, 'today', invited).isCreator, false);
  assert.equal(s.next(), before + 1);
  s.tick(before + 1, [invited]);
  assert.equal(s.checkin(invited, before + 1), true);
  assert.equal(ticket(s, 'later', invited).mine.state, 'ACTIVE');
  assert.equal(ticket(s, 'coins', invited).mine.count, 2);
  assert.equal(ticket(s, 'coins').mine.count, 14);
  assert.equal(s.checkin(owner, before + 1), true);
  assert.equal(ticket(s, 'coins').mine.state, 'ACTIVE');
  assert.equal(ticket(s, 'coins').mine.source, 'AUTO');
  assert.equal(stamps(own(s).days, '2026-12').length, 15);
  assert.equal(ticketForViewer(ticket(s, 'coins'), guest).mine.count, null);
});

test('withdrawal from an automatic draw is permanent. Manual entry can be canceled and resumed', () => {
  const s = createTicketSession(samples, before);
  assert.equal(s.change('coins', 'join', owner, before), false);
  assert.equal(s.previewDraw('coins', owner, [owner], before), false);
  s.checkin(owner, before);
  assert.equal(s.change('coins', 'leave', owner, before), true);
  assert.equal(s.change('coins', 'leave', owner, before), false);
  s.checkin(owner, before + 1);
  assert.equal(ticket(s, 'coins').mine.count, 16);
  assert.equal(ticket(s, 'coins').mine.state, 'WITHDRAWN');
  assert.equal(s.change('coins', 'join', owner, before + 1), false);
  assert.equal(s.change('potion', 'join', owner, before), true);
  assert.equal(s.change('potion', 'join', owner, before), false);
  assert.equal(s.change('potion', 'leave', owner, before), true);
  assert.equal(s.change('potion', 'join', owner, before), true);
  assert.equal(s.change('tea', 'join', friend, before), false);
  assert.equal(s.change('potion', 'join', visitor, before), false);
});

test('a draw sends one sealed result per eligible attendee and only a scratch reveals the prize', () => {
  const s = createTicketSession(samples, before);
  const people = [owner, friend, invited];
  s.checkin(owner, before);
  s.checkin(friend, before);
  s.change('coins', 'leave', friend, before);
  assert.equal(s.previewDraw('coins', friend, people, before), false);
  assert.equal(s.previewDraw('coins', owner, people, before), true);
  assert.equal(s.previewDraw('coins', owner, people, before), false);
  const notes = (person) => deliveredNotices(s.snapshot().receipts, person.id, before + 1);
  assert.equal(notes(owner).length, 1);
  const first = notes(owner)[0];
  assert.equal(first.subjectId, 'coins');
  assert.doesNotMatch(JSON.stringify(first), /金币|中奖/);
  assert.equal(notes(friend).length, 0);
  assert.equal(notes(invited).length, 0);
  assert.equal(ticket(s, 'coins', friend).mine.prize, null);
  assert.equal(ticket(s, 'coins').result.participants, 1);
  s.reveal('coins', invited, before);
  assert.equal(own(s, invited).seen.size, 0);
  s.reveal('coins', owner, before);
  s.reveal('coins', owner, before + 1);
  assert.equal(own(s).seen.get('coins'), before);
  assert.equal(notes(owner).length, 1);
  assert.equal(notes(owner)[0].id, first.id);
  assert.match(notes(owner)[0].summary, /金币/);
  assert.deepEqual(visibleNotices(notes(owner), { [first.id]: 'deleted' }), []);
});

test('only new live draws run on deadline, using current eligibility, account ownership and the correct month', () => {
  const s = createTicketSession(samples, before);
  publish(s, 'denied', {}, guest);
  assert.equal(ticket(s, 'denied'), undefined);
  publish(s, 'live', { audience: 'MEMBER' });
  publish(s, 'canceled');
  assert.equal(s.change('canceled', 'cancel', invited, before), false);
  assert.equal(s.change('canceled', 'cancel', owner, before), true);
  s.checkin(invited, before);
  s.checkin(friend, before);
  const end = Date.parse(ticket(s, 'live').drawAt);
  s.tick(end - 1, [owner, friend, invited]);
  assert.equal(ticket(s, 'live').state, 'OPEN');
  s.tick(end, [owner, friend, { ...invited, active: false }]);
  assert.equal(ticket(s, 'live').result.participants, 1);
  assert.equal(ticket(s, 'live').mine.prize, '礼盒');
  assert.equal(ticket(s, 'live', invited).mine.prize, null);
  assert.equal(ticket(s, 'canceled').state, 'CANCELLED');
  assert.equal(ticket(s, 'tea').state, 'OPEN');
  assert.equal(s.snapshot().receipts.length, 1);
  s.tick(end + 1, [owner, friend, invited]);
  assert.equal(s.snapshot().receipts.length, 1);
  const jan = Date.parse('2027-01-01T00:00:00+08:00');
  s.tick(jan, [owner, friend, invited]);
  assert(s.checkin(owner, jan));
  assert.equal(stamps(own(s).days, '2027-01').length, 1);
  assert.equal(ticket(s, 'coins').result.participants, 1);
  assert.equal(ticket(s, 'coins', friend).mine.prize, '1,000 万金币');
  assert.equal(ticket(s, 'coins').mine.prize, null);
  s.remove('live', member);
  assert.ok(ticket(s, 'live'));
  s.remove('live', previewAccess('owner', '正式成员', 'SUPER_ADMIN'));
  assert.equal(ticket(s, 'live'), undefined);
});

test('a new account has no inherited entries, prize labels or past wins from its demo profile', () => {
  const session = createTicketSession(samples, before);
  const { rows, days, seen } = own(session, invited);
  assert.equal(days.length, 0);
  assert.equal(seen.size, 0);
  for (const row of rows) {
    const visible = ticketForViewer(row, previewAccess('owner', '正式成员', 'NONE', invited.id));
    assert.equal(visible.mine.state, 'NONE');
    assert.equal(visible.mine.prize, null);
    assert.ok(!visible.result?.winners.some((w) => w.gameNickname === '你'));
  }
});

test('regaining access after a draw does not create a scratch ticket for a disqualified entrant', () => {
  for (const changed of [{ active: false }, { membership: 'FRIEND' }]) {
    const session = createTicketSession(samples, before);
    const demoted = { ...invited, ...changed };
    for (const person of [owner, invited]) assert(session.change('tea', 'join', person, before));
    assert.equal(session.previewDraw('tea', demoted, [owner, demoted], before), false);
    assert.equal(ticket(session, 'tea', invited).mine.state, 'ACTIVE');
    assert(session.previewDraw('tea', owner, [owner, demoted], before));
    assert.equal(ticket(session, 'tea').result.participants, 1);
    assert.equal(participated(ticket(session, 'tea', invited)), false);
    session.reveal('tea', invited, before + 1);
    assert.equal(own(session, invited).seen.has('tea'), false);
    assert.deepEqual(
      session.snapshot().receipts.map((event) => event.to),
      [owner.id]
    );
  }
});

test('two participants with equal nicknames share one prize pool and reveal independently', () => {
  const session = createTicketSession(samples, before);
  const people = [owner, invited];
  publish(session, 'prize', { kind: 'ORDINARY', mode: 'MANUAL', month: null, minDays: null });
  for (const person of people) assert(session.change('prize', 'join', person, before));
  assert(session.previewDraw('prize', owner, people, before));
  const { result } = ticket(session, 'prize');
  assert.equal(result.participants, 2);
  assert.equal(result.winners.length, 1);
  const winners = people.filter((p) => ticket(session, 'prize', p).mine.prize);
  assert.equal(winners.length, 1);
  const winner = winners[0],
    other = people.find((p) => p !== winner);
  session.reveal('prize', winner, before + 10);
  const notice = (person) => session.snapshot().receipts.find((item) => item.to === person.id);
  assert.match(notice(winner).text, /中奖/);
  assert.doesNotMatch(notice(other).text, /中奖/);
  assert.equal(own(session, other).seen.size, 0);
  session.reveal('prize', other, before + 15);
  assert.match(notice(other).text, /谢谢参与/);
  assert.equal(session.snapshot().receipts.length, 2);
});
