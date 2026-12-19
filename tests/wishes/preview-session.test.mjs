import test from 'node:test';
import assert from 'node:assert/strict';
import { createWishSession } from '../../apps/web/app/preview/wishes/wish-session.ts';
import { previewAccess } from '../../apps/web/app/preview/profile/preview-access.ts';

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
