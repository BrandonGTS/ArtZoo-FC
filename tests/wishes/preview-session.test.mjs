import test from 'node:test';
import assert from 'node:assert/strict';
import { nextPaperStack } from '../../apps/web/app/preview/wishes/scatter-papers.js';
import { createWishSession } from '../../apps/web/app/preview/wishes/wish-session.ts';
import { previewAccess } from '../../apps/web/app/preview/profile/preview-access.ts';
import {
  deliveredNotices,
  visibleNotices,
  setStatus,
  initialView,
  inboxPage
} from '../../apps/web/app/preview/messages/inbox.ts';

const names = { owner: '白桃乌龙', guest: '月下团子' };
const sample = {
  id: 'fishing',
  title: '海钓',
  body: '等一班船',
  category: '探索冒险',
  time: '周六',
  author: '我',
  mine: true,
  count: 1,
  comments: []
};

test('board and profiles use the same wishes and only the author can remove a wish', () => {
  const session = createWishSession([]);
  session.publish(sample, previewAccess('owner', '正式成员', 'NONE'));
  assert.equal(session.list('owner', names)[0].mine, true);
  assert.equal(session.list('guest', names, 'guest').length, 0);
  assert.equal(session.list('guest', names, 'owner')[0].author, names.owner);
  session.remove(sample.id, 'guest');
  assert.equal(session.list('guest', names, 'owner')[0].mine, false);
  session.remove(sample.id, 'owner');
  assert.deepEqual(session.list('owner', names), []);
  assert.deepEqual(session.list('guest', names, 'owner'), []);
});

test('publishing follows current membership and attributes posts to the signed-in account', () => {
  const session = createWishSession([]);
  const promoted = previewAccess('friend', '正式成员', 'NONE');
  const demoted = previewAccess('owner', '其他亲友', 'SUPER_ADMIN');
  const invited = previewAccess('friend', '正式成员', 'NONE', 'new-member');
  assert.equal(session.publish(sample, demoted), false);
  assert.equal(session.publish(sample, promoted), true);
  assert.equal(session.publish(sample, invited), false);
  const values = { ...names, friend: '山岚', 'new-member': '新成员' };
  assert.equal(session.list('friend', values, 'friend')[0].mine, true);
  assert.equal(session.list('new-member', values)[0].author, '山岚');
  assert.equal(session.publish({ ...sample, id: 'another' }, invited), true);
  session.remove('another', 'friend');
  assert.equal(session.list('friend', values, 'new-member')[0].mine, false);
  assert.equal(
    session.publish({ ...sample, id: 'denied' }, previewAccess('friend', '其他亲友', 'NONE')),
    false
  );
});

test('interest follows the viewer, with the same total on the board and the profile', () => {
  const session = createWishSession([sample]);
  const set = (viewer, interested) => session.update(sample.id, viewer, { interested, replies: [] });
  set('owner', true);
  assert.equal(session.discussion(sample.id, 'owner', names).interested, false);
  set('guest', true);
  set('guest', true);
  const own = session.list('owner', names, 'owner')[0],
    other = session.list('guest', names)[0];
  assert.equal(own.count, 2);
  assert.equal(other.count + Number(other.interested), own.count);
  assert.equal(session.discussion(sample.id, 'guest', names).interested, true);
  set('guest', false);
  assert.equal(session.list('owner', names, 'owner')[0].count, 1);
});

test('replies retain their author and parent across identity changes and reset with the preview', () => {
  const session = createWishSession([sample]);
  const read = (viewer) => session.discussion(sample.id, viewer, names);
  session.update(sample.id, 'guest', {
    interested: true,
    replies: [{ id: 'a', author: '我', text: '一起去', mine: true }]
  });
  const owner = read('owner');
  assert.equal(owner.replies[0].author, names.guest);
  assert.equal(owner.replies[0].mine, false);
  session.update(sample.id, 'owner', {
    ...owner,
    replies: [...owner.replies, { id: 'b', author: '我', text: '好', mine: true, parentId: 'a' }]
  });
  const { replies } = read('guest');
  assert.equal(replies[0].mine, true);
  assert.equal(replies[1].mine, false);
  assert.equal(replies[1].author, names.owner);
  assert.equal(replies[1].parentId, 'a');
  assert.deepEqual(createWishSession([sample]).discussion(sample.id, 'guest', names), {
    interested: false,
    replies: []
  });
});

const community = [
  'owner',
  'guest',
  'friend',
  'inactive',
  ...Array.from({ length: 12 }, (_, index) => 'member' + index)
].map((id) => ({
  id,
  name: id === 'friend' ? names.guest : (names[id] ?? id),
  avatar: '/members/' + id,
  active: id !== 'inactive'
}));
const freshWish = { ...sample, count: 0 };
test('repainting a just-published card for different viewers does not compound its interest count', () => {
  const board = createWishSession([]);
  const card = { ...freshWish };
  board.publish(card, previewAccess('owner', '正式成员', 'NONE'));
  board.update(card.id, 'friend', { interested: true, replies: [] }, community);
  for (const viewer of ['friend', 'owner', 'anonymous', 'friend', 'owner']) {
    Object.assign(card, board.list(viewer, names, undefined, community)[0]);
    assert.equal(card.count + Number(card.interested), 1);
    assert.equal(card.mine, viewer === 'owner');
  }
});
const seenBy = (session, account) => deliveredNotices(session.receipts, account, Date.now());
const update = (session, viewer, interested, reply) => {
  const { replies } = session.discussion(sample.id, viewer, names);
  session.update(
    sample.id,
    viewer,
    {
      interested,
      replies: reply ? [...replies, { mine: true, author: '我', text: '出发', ...reply }] : replies
    },
    community
  );
};
test('the visible list and total follow active identities, most recent first, independently of nickname and page size', () => {
  const ids = community.slice(4).map((p) => p.id);
  const board = createWishSession([{ ...sample, count: ids.length }], ids);
  const list = () => board.interestIds(sample.id, community);
  assert.deepEqual(list(), [...ids].reverse());
  for (const id of ['anonymous', 'owner', 'inactive', 'missing']) update(board, id, true);
  assert.equal(list().length, 12);
  for (const id of ['guest', 'friend', 'guest']) update(board, id, true);
  assert.deepEqual(list().slice(0, 2), ['friend', 'guest']);
  update(board, 'guest', false);
  assert(!list().includes('guest'));
  update(board, 'guest', true);
  assert.deepEqual(list().slice(0, 2), ['guest', 'friend']);
  for (const viewer of ['guest', 'owner', 'friend', 'anonymous']) {
    const item = board.list(viewer, names, 'owner', community)[0];
    assert.equal(item.count + Number(item.interested), list().length);
  }
  const later = community.map((p) => (p.id === 'guest' ? { ...p, active: false } : p));
  assert.equal(board.list('owner', names, 'owner', later)[0].count, 13);
  assert(!board.interestIds(sample.id, later).includes('guest'));
  assert.equal(seenBy(board, 'owner').length, 2);
  assert.equal(seenBy(board, 'anonymous').length, 0);
  assert.equal(seenBy(board, 'guest').length, 0);
});

test('an interest receipt survives cancel and redo once only, even after its deletion in the inbox', () => {
  const board = createWishSession([sample], ['friend']);
  update(board, 'friend', false);
  update(board, 'friend', true);
  assert.equal(board.receipts.length, 0);
  update(board, 'guest', true);
  const [notice] = seenBy(board, 'owner');
  assert.equal(notice.icon, 'heart');
  assert.equal(notice.summary, sample.title);
  assert.equal(notice.subjectId, sample.id);
  const marks = setStatus({}, [notice.id], 'deleted');
  update(board, 'guest', false);
  update(board, 'guest', true);
  assert.equal(board.receipts.length, 1);
  assert.deepEqual(visibleNotices(seenBy(board, 'owner'), marks), []);
});

test('a response reaches the wish and parent authors once each and only in the wish inbox', () => {
  const board = createWishSession([freshWish]);
  update(board, 'guest', false, { id: 'g', text: '@其他人 我能带图' });
  update(board, 'friend', false, { id: 'f', parentId: 'g' });
  update(board, 'owner', false, { id: 'o', parentId: 'g' });
  update(board, 'guest', false, { id: 'reply', parentId: 'o' });
  update(board, 'friend', false, { id: 'foreign', parentId: 'missing' });
  update(board, 'inactive', false, { id: 'inactive' });
  update(board, 'anonymous', false, { id: 'anonymous' });
  const owner = seenBy(board, 'owner'),
    guest = seenBy(board, 'guest');
  assert.deepEqual(
    owner.map((n) => n.replyId),
    ['g', 'f', 'reply']
  );
  assert.deepEqual(
    guest.map((n) => n.replyId),
    ['f', 'o']
  );
  assert.equal(board.receipts.length, 5);
  assert.equal(new Set(board.receipts.map((n) => n.id)).size, 5);
  assert.equal(board.discussion(sample.id, 'owner', names).replies.length, 4);
  assert.equal(guest[0].icon, 'reply');
  assert.equal(guest[0].avatar, '/members/friend');
  const view = { ...initialView, category: '互动', type: '心愿' };
  assert.deepEqual(inboxPage(owner, view).unread, owner);
  assert.deepEqual(inboxPage(owner, { ...view, type: '评论' }).rows, []);
  assert.deepEqual(inboxPage(owner, { ...view, type: '点赞收藏' }).rows, []);
  const response = (entries) => entries.find((notice) => notice.replyId === 'f');
  const marks = setStatus({}, [response(owner).id], 'read');
  assert.equal(response(visibleNotices(owner, marks)).fresh, false);
  assert.equal(response(visibleNotices(guest, marks)).fresh, true);
  assert.equal(visibleNotices(owner, marks).filter((notice) => notice.fresh).length, 2);
});

test('deleted targets retain a usable receipt without exposing removed text', () => {
  const board = createWishSession([freshWish]);
  update(board, 'guest', true, { id: 'g', text: '不再显示的留言' });
  update(board, 'guest', true, { id: 'p', text: '', files: [{}] });
  assert.equal(seenBy(board, 'owner').at(-1).summary, '图片回复');
  board.update(sample.id, 'guest', { interested: true, replies: [] }, community);
  const before = seenBy(board, 'owner');
  assert.equal(before[0].summary, sample.title);
  assert.equal(before[1].summary, '这条回复已删除');
  board.remove(sample.id, 'friend');
  assert.equal(seenBy(board, 'owner')[0].summary, sample.title);
  board.remove(sample.id, 'owner');
  const after = seenBy(board, 'owner');
  assert.deepEqual(
    before.map((n) => n.id),
    after.map((n) => n.id)
  );
  assert(after.every((n) => n.summary === '这张心愿单已删除'));
});

test('a large wish board rotates unread papers without hiding the last small batch', () => {
  const wishes = Array.from({ length: 1000 }, (_, id) => ({ id: String(id) }));
  const shown = new Set();
  for (let turn = 0; turn < 143; turn++) {
    const stack = nextPaperStack(wishes, shown, 20);
    assert.equal(stack.length, 20);
    assert.equal(new Set(stack).size, 20);
    // Only seven titles made it out from under the other papers this time.
    const readable = stack.slice(0, Math.min(7, wishes.length - shown.size));
    for (const paper of readable) {
      assert.equal(shown.has(paper.id), false);
      shown.add(paper.id);
    }
  }
  assert.equal(shown.size, 1000);
  assert.equal(wishes[0].id, '0');
  assert.deepEqual(nextPaperStack(wishes, shown, 20), wishes.slice(0, 20));
  assert.equal(shown.size, 0);
  assert.deepEqual(nextPaperStack([], shown, 20), []);
});

test('unread papers remain eligible after covering, publishing and removing other papers', () => {
  const wishes = ['new', 'covered', 'seen'].map((id) => ({ id }));
  const seen = new Set(['removed', 'seen']);
  assert.deepEqual(nextPaperStack(wishes, seen, 2), wishes.slice(0, 2));
  seen.add('new');
  assert.equal(nextPaperStack(wishes, seen, 2)[0].id, 'covered');
  assert.deepEqual(
    wishes.map((wish) => wish.id),
    ['new', 'covered', 'seen']
  );
});
