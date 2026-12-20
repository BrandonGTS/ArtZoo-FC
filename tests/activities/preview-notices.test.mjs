import test from 'node:test';
import assert from 'node:assert/strict';
import { previewActivities } from '../../apps/web/app/preview/activities/activities-preview-data.ts';
import { book, rosterFor, saveSchedule } from '../../apps/web/app/preview/activities/activity-session.ts';
import { deliveredNotices, setStatus, visibleNotices } from '../../apps/web/app/preview/messages/inbox.ts';

const now = Date.parse('2026-12-19T15:59:25Z');
const game = previewActivities.find((item) => item.id === 'treasure-maps');
const offline = { ...previewActivities.find((item) => item.id === 'board-game-meetup'), creatorId: 'host' };
const actor = { id: 'guest', name: '月下团子', restricted: false };
const invited = { ...actor, id: 'invited' };
const seat = (seatNumber) => ({ scene: 'GAME', seatNumber });
const initial = (...activities) => ({ activities, roster: {}, receipts: [] });
const join = (s, person, selection, activity = game) =>
  book(s, activity.id, person, { action: 'register', selection }, now);
const inbox = (s, id) => deliveredNotices(s.receipts, id, now + 60000);

test('a real booking and withdrawal notify the host once each, while switching seats is silent', () => {
  const s = initial(game);
  const first = seat(4),
    second = seat(6);
  const joined = join(s, actor, first);
  assert.equal(inbox(joined, 'owner').length, 1);
  assert.equal(inbox(joined, 'owner')[0].name, actor.name);
  assert.equal(inbox(joined, 'owner')[0].subjectId, game.id);
  assert.equal(inbox(joined, 'owner')[0].day, 1);
  assert.deepEqual(inbox(joined, 'guest'), []);
  assert.equal(join(joined, actor, first), joined);
  assert.equal(join(joined, invited, first), joined);
  const moved = book(joined, game.id, actor, { action: 'move', from: first, selection: second }, now);
  assert.equal(moved.roster.guest[game.id].selection, second);
  assert.equal(moved.receipts, joined.receipts);
  const left = book(moved, game.id, actor, { action: 'withdraw', selection: second }, now + 1);
  assert.equal(book(left, game.id, actor, { action: 'withdraw', selection: second }, now + 1), left);
  const notices = inbox(left, 'owner');
  assert.match(notices[0].text, /退出/);
  assert.equal(notices.length, 2);
  const deleted = setStatus({}, [notices[1].id], 'deleted');
  assert.deepEqual(visibleNotices(notices, deleted), notices.slice(0, 1));
  assert.equal(
    inbox(saveSchedule(left, [{ ...game, canceled: true }], 'owner', false, now + 2), 'guest').length,
    0
  );
});

test('only active accounts receive changed times and cancellations, with separate receipts for repeated changes', () => {
  const s = join(join(initial(game), actor, seat(4)), invited, seat(5));
  const revised = { ...game, startsAt: '2026-11-22T22:00:00+08:00' };
  const save = (s, item, who = 'owner') => saveSchedule(s, [item], who, false, now);
  for (const id of [null, 'guest', 'invited']) assert.equal(save(s, revised, id).receipts, s.receipts);
  assert.equal(save(s, { ...game, durationMinutes: 30 }).receipts, s.receipts);
  const after = save(s, revised);
  assert.equal(save(after, revised).receipts, after.receipts);
  assert.equal(after.roster.invited[game.id].freeWithdrawal, true);
  const canceled = save(after, { ...revised, canceled: true });
  assert.equal(save(canceled, { ...revised, canceled: true }).receipts, canceled.receipts);
  for (const id of ['guest', 'invited']) {
    const [cancel, move] = inbox(canceled, id);
    assert.equal(move.subjectId, game.id);
    assert.match(move.summary, /21:30.*22:00/);
    assert.equal(cancel.type, '我的报名');
    assert.match(cancel.text, /取消/);
    assert.notEqual(cancel.id, move.id);
  }
  assert.deepEqual(inbox(canceled, 'anonymous'), []);
  assert.equal(inbox(canceled, 'owner').length, 2);
  assert.equal(join(canceled, { ...actor, id: 'other' }, seat(8)), canceled);
});

test('visitors, blocked members, occupied seats and stale submissions do not create notices or bookings', () => {
  const s = initial(game);
  assert.equal(join(s, { ...actor, id: 'anonymous' }, seat(4)), s);
  assert.equal(join(s, { ...actor, restricted: true }, seat(4)), s);
  for (const n of [0, 1, 3, 9]) assert.equal(join(s, actor, seat(n)), s);
  const joined = join(s, invited, seat(8));
  const publicView = rosterFor(joined.roster, game, 'anonymous', { invited: '隐私' });
  assert.equal(publicView.registeredCount, game.registeredCount + 1);
  assert.equal(publicView.registrationSeats[7].member, undefined);
  const self = join(initial(game), { ...actor, id: 'owner' }, seat(4));
  assert.deepEqual(self.receipts, []);
});

test('offline sign-up confirms to the attendee and host; an end-only change reaches the attendee', () => {
  const joined = join(initial(offline), { ...actor, restricted: true }, { scene: 'OFFLINE' }, offline);
  assert.equal(inbox(joined, 'host')[0].type, '我的招募');
  assert.equal(inbox(joined, 'guest')[0].type, '我的报名');
  const after = saveSchedule(
    joined,
    [{ ...offline, durationMinutes: offline.durationMinutes + 15 }],
    'host',
    false,
    now
  );
  assert.match(inbox(after, 'guest')[0].summary, /结束时间/);
  assert.equal(inbox(after, 'host').length, 1);
});

test('a series shares the first roster but sends one formation receipt and links the changed period', () => {
  const series = previewActivities
    .filter((i) => i.mode === 'SERIES')
    .map((i) => ({ ...i, dutyType: undefined }));
  const first = series[0];
  const s = join(initial(...series), actor, seat(8), first);
  assert.match(inbox(s, 'owner')[0].text, /满员/);
  assert.equal(inbox(s, 'guest').length, 1);
  const formed = saveSchedule(
    s,
    series.map((i) => ({ ...i, confirmed: true })),
    'owner',
    false,
    now
  );
  assert.equal(inbox(formed, 'guest').length, 2);
  assert.match(inbox(formed, 'guest')[0].text, /成团/);
  const second = formed.activities[1];
  const canceled = saveSchedule(formed, [{ ...second, canceled: true }], 'owner', false, now);
  assert.equal(inbox(canceled, 'guest')[0].subjectId, second.id);
  assert.equal(inbox(canceled, 'guest').length, 3);
});

test('a late confirmation never overwrites an occupied seat or erases the original booking', () => {
  const first = seat(4);
  const target = seat(6);
  const joined = join(initial(game), actor, first);
  const taken = join(joined, invited, target);
  const move = { action: 'move', from: first, selection: target };
  assert.notEqual(taken, joined);
  assert.equal(book(taken, game.id, actor, move, now), taken);
  assert.equal(taken.roster[actor.id][game.id].selection, first);
  assert.equal(taken.roster[invited.id][game.id].selection, target);
  const left = book(taken, game.id, invited, { action: 'withdraw', selection: target }, now + 1);
  const moved = book(left, game.id, actor, move, now + 2);
  assert.equal(moved.roster[actor.id][game.id].selection, target);
  assert.equal(book(moved, game.id, actor, { action: 'withdraw', selection: first }, now + 3), moved);
});
