import test from 'node:test';
import assert from 'node:assert/strict';
import {
  inAudience,
  nextAttempt,
  localPage,
  canReviewTicket,
  participated
} from '../../apps/web/app/preview/lotteries/ticket-state.ts';

test('the ticket can offer check-in before reaching the day target only within its audience', () => {
  const friend = { membership: 'FRIEND', eligible: false, count: 2 };
  assert.equal(inAudience({ audience: 'MEMBER', mine: friend }), false);
  assert.equal(inAudience({ audience: 'MEMBER_FRIEND', mine: friend }), true);
  assert.equal(inAudience({ audience: 'MEMBER', mine: { ...friend, membership: 'MEMBER' } }), true);
});

test('a lost response permits a retry, but leaving and rejoining starts a new command', () => {
  const join = nextAttempt('join');
  assert.equal(nextAttempt('join', join).key, join.key);
  const leave = nextAttempt('leave', join);
  assert.notEqual(leave.key, join.key);
  assert.equal(nextAttempt('leave', leave).key, leave.key);
  assert.notEqual(nextAttempt('join', leave).key, join.key);
});

test('a delayed or reordered draw index still navigates to the requested ticket', () => {
  const entries = Array.from({ length: 11 }, (_, i) => ({ id: String(i), title: 'ArtZoo ' + i }));
  assert.equal(localPage([], '', 1, '10').page, 1);
  assert.equal(localPage(entries, '', 1, '10').page, 3);
  assert.equal(localPage(entries.slice(1), '', 1, '10').page, 2);
  const results = localPage(entries, 'zoo 1', 3, '9');
  assert.equal(results.page, 1);
  assert.deepEqual(
    results.items.map((row) => row.id),
    ['1', '10']
  );
});

test('only entered draws have tickets, and a missed ticket expires seven days after reveal', () => {
  const draw = { state: 'DRAWN', result: {}, mine: { state: 'ACTIVE', prize: null } };
  const now = Date.parse('2030-08-01T00:00:00Z');
  const weekAgo = now - 7 * 86400000;
  assert.equal(participated({ ...draw, state: 'CANCELLED' }), false);
  assert.equal(participated({ ...draw, mine: { state: 'WITHDRAWN' } }), false);
  assert.equal(canReviewTicket(draw, undefined, now), false);
  assert.equal(canReviewTicket(draw, weekAgo + 1, now), true);
  assert.equal(canReviewTicket(draw, weekAgo, now), false);
  assert.equal(canReviewTicket({ ...draw, mine: { ...draw.mine, prize: '礼盒' } }, weekAgo, now), true);
});
