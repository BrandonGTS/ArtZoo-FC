import assert from 'node:assert/strict';
import test from 'node:test';
import { samples } from '../fixtures/messages/inbox.ts';
import {
  closeNotice,
  inboxPage,
  initialView,
  setStatus,
  visibleNotices
} from '../../apps/web/app/preview/messages/inbox.ts';

const moves = [{ label: '挥手', text: '向你挥了挥手' }, { label: '比心' }];
const items = samples(false, moves, undefined, assert.fail);
const ids = (rows) => rows.map((item) => item.id);

test('only the current subcategory is marked, across pages and independently of the other account', () => {
  const activity = { ...initialView, category: '活动', type: '我的报名', only: true };
  const before = visibleNotices(items, {});
  const { unread } = inboxPage(before, activity);
  assert.deepEqual(ids(unread), ['move']);
  const read = setStatus({}, ids(unread), 'read');
  const after = visibleNotices(items, read);
  assert.deepEqual(inboxPage(after, activity).rows, []);
  assert.deepEqual(ids(inboxPage(after, initialView).unread), ['wave', 'comment', 'response']);
  assert.deepEqual(ids(inboxPage(before, activity).rows), ['move']);
  assert.deepEqual(ids(inboxPage(after, { ...activity, only: false, type: '我的招募' }).rows), [
    'join',
    'organize'
  ]);
  assert.deepEqual(inboxPage(after, { ...activity, category: '互动' }).rows, []);
});

test('deleting a notice cannot erase its source or be reversed by a later batch undo', () => {
  const original = visibleNotices(items, {});
  const batch = ids(inboxPage(original, initialView).unread);
  const marks = setStatus({}, batch, 'read');
  const deleted = setStatus(marks, ['comment'], 'deleted');
  const restored = visibleNotices(items, setStatus(deleted, batch, 'unread'));
  assert.deepEqual(ids(inboxPage(restored, initialView).unread), ['wave', 'move', 'response']);
  assert.ok(!ids(restored).includes('comment'));
  assert.ok(ids(restored).includes('like'));
  assert.ok(ids(original).includes('comment'));
});

test('numbered pages clamp after the last items are deleted and a fully empty inbox stays empty', () => {
  const page = { ...initialView, page: 2 };
  const second = inboxPage(items, page);
  assert.equal(second.totalPages, 2);
  const marks = setStatus({}, ids(second.rows), 'deleted');
  assert.equal(inboxPage(visibleNotices(items, marks), page).page, 1);
  const empty = visibleNotices(items, setStatus(marks, ids(items), 'deleted'));
  assert.deepEqual(inboxPage(empty, page), { rows: [], unread: [], page: 1, totalPages: 0 });
});

test('the sample greeting can be answered once and never responds to a response', () => {
  let answer;
  const inbox = () =>
    samples(false, moves, answer, (item) => {
      answer = item;
    });
  inbox()
    .find((item) => item.id === 'wave')
    .respond(moves[1]);
  const receipt = inbox().find((item) => item.id === 'wave');
  assert.equal(receipt.answer, '已回应 · 比心');
  assert.equal(receipt.respond, undefined);
  assert.equal(inbox().find((item) => item.id === 'response').respond, undefined);
});

test('notices identify local dialogs without navigating or selecting a different profile', () => {
  for (const guest of [false, true]) {
    const notices = samples(guest, moves, undefined, assert.fail);
    assert.deepEqual(
      notices.filter((m) => m.target).map((m) => m.target),
      ['comment', 'fishing', 'prize', 'treasure-maps', 'like', 'coins', 'treasure-maps']
    );
    assert.match(notices.find((m) => m.id === 'prize').summary, guest ? /冬日礼盒/ : /限定坐骑/);
    assert.equal(new Set(ids(notices)).size, notices.length);
    assert.ok(!notices.some((item) => item.href || item.text.includes('相册')));
  }
});

test('the open row keeps its position in unread-only until dismissed, without reviving deleted notices', () => {
  const view = { ...initialView, only: true };
  const read = visibleNotices(items, { comment: 'read' });
  const open = inboxPage(read, view, 'comment');
  assert.deepEqual(ids(open.rows), ids(inboxPage(items, view).rows));
  assert.deepEqual(ids(open.unread), ['wave', 'move', 'response']);
  assert.deepEqual(ids(inboxPage(read, view).rows), ids(open.unread));
  assert.deepEqual(
    ids(inboxPage(visibleNotices(items, { comment: 'deleted' }), view, 'comment').rows),
    ids(open.unread)
  );
});

test('Escape after a daily notice cannot also close the activity or skip the underlying page', () => {
  const location = new URL('http://localhost/preview/daily?notice=move');
  let steps = 0;
  const history = { state: { astraNotice: 'move' }, back: () => steps++, replaceState: assert.fail };
  closeNotice('comment', { location, history });
  assert.equal(steps, 0);
  closeNotice('move', { location, history });
  assert.equal(steps, 1);
});

test('direct links dismiss only the matching notice and preserve the selected member', () => {
  const location = new URL('http://localhost/preview/members?view=guest&notice=comment#profile');
  const history = {
    state: null,
    back: assert.fail,
    replaceState: (_, __, url) => {
      location.href = url.href;
    }
  };
  closeNotice('comment', { location, history });
  assert.equal(location.href, 'http://localhost/preview/members?view=guest#profile');
  closeNotice('comment', { location, history: { ...history, replaceState: assert.fail } });
});

test('the profile opened from an interest list owns Back while the wish notice stays underneath', () => {
  const location = new URL('http://localhost/preview/messages?notice=wish%3Asample');
  const history = { state: { astraAuthors: ['visit'] }, back: assert.fail, replaceState: assert.fail };
  closeNotice('wish:sample', { location, history });
  assert.equal(location.searchParams.get('notice'), 'wish:sample');
});
