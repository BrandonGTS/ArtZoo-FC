import assert from 'node:assert/strict';
import test from 'node:test';
import { interact, postsFor, mentionOptions } from '../../apps/web/app/preview/daily/daily-session.ts';
import {
  deliveredNotices,
  visibleNotices,
  setStatus,
  inboxPage,
  initialView
} from '../../apps/web/app/preview/messages/inbox.ts';

const at = Date.parse('2026-12-19T15:59:45Z');
const people = ['小云', '小云', '月下', '山岚', '旧友'].map((name, i) => ({
  id: 'member-' + i,
  name,
  avatar: '/avatar-' + i,
  location: ['陆行鸟', i ? '紫水栈桥' : '红玉海'],
  active: i !== 4
}));
const [a, b, c, d, e] = people.map((person) => person.id);
const empty = { posts: [], receipts: [] };
function write(state, id, author, body, postId, parentId, mentions = [], photos = []) {
  return interact(
    state,
    people,
    author,
    { kind: 'publish', id, postId, parentId, content: { body, mentions, photos } },
    at
  );
}
const like = (state, id, replyId) =>
  interact(state, people, id, { kind: 'like', postId: 'post', replyId }, at);
const inbox = (state, member) => deliveredNotices(state.receipts, member, at + 30000);
const view = (state, id) => postsFor(state.posts, id, people)[0];
const original = write(empty, 'post', a, '周末的海边');
const first = write(original, 'first', b, '我也想去', 'post');

test('author and reaction state use individual accounts, even for matching names and roles', () => {
  const state = like(like(first, a), b, 'first');
  assert.equal(view(state, a).mine, true);
  assert.equal(view(state, b).mine, false);
  assert.equal(view(state, b).author, '小云');
  assert.equal(view(state, b).location, '陆行鸟·红玉海');
  assert.equal(view(state, a).liked, true);
  assert.equal(view(state, b).liked, false);
  assert.equal(view(state, a).replies[0].mine, false);
  assert.equal(view(state, b).replies[0].mine, true);
  assert.equal(view(state, a).replies[0].liked, false);
  assert.equal(view(state, b).replies[0].liked, true);
  assert.equal(view(state, 'anonymous').mine, false);
  assert.equal(inbox(state, a).length, 1);
  assert.deepEqual(inbox(state, b), []);
  assert.equal(postsFor(state.posts, b, [{ ...people[0], name: '新昵称' }])[0].author, '新昵称');
});

test('a threaded reply reaches the author, parent and explicit mentions once each, excluding its sender', () => {
  const reply = write(
    first,
    'second',
    c,
    '@小云（红玉海） @小云（紫水栈桥） @山岚 @月下 明天见',
    'post',
    'first',
    [a, b, c, d, d]
  );
  assert.deepEqual(
    view(reply, c).replies.map((r) => r.id),
    ['first', 'second']
  );
  assert.equal(inbox(reply, a).length, 2);
  assert.equal(inbox(reply, b).length, 1);
  assert.match(inbox(reply, b)[0].text, /回复/);
  assert.equal(inbox(reply, c).length, 0);
  assert.equal(inbox(reply, d).length, 1);
  assert.match(inbox(reply, d)[0].text, /提到/);
  const notes = [a, b, d].map((id) => inbox(reply, id)[0]);
  assert.equal(new Set(notes.map((n) => n.id)).size, 3);
  for (const row of notes) {
    assert.equal(row.subjectId, 'post');
    assert.equal(row.replyId, 'second');
    assert.equal(row.icon, 'reply');
    assert.equal(row.day, 1);
    assert.equal(row.fresh, true);
  }
  const status = setStatus({}, [notes[0].id], 'deleted');
  assert.equal(visibleNotices(inbox(reply, b), status).length, 1);
  const byAuthor = write(first, 'reply', a, '回复评论', 'post', 'first');
  assert.equal(inbox(byAuthor, a).length, 1);
  assert.equal(inbox(byAuthor, b).length, 1);
});

test('mention picker disambiguates names and only selected, present and enabled members receive notices', () => {
  const options = mentionOptions(people);
  assert.deepEqual(
    options.map((m) => m.label),
    ['小云（红玉海）', '小云（紫水栈桥）', '月下', '山岚']
  );
  const state = write(empty, 'share', d, '@小云（紫水栈桥） @月下 @旧友 @山岚', undefined, undefined, [
    a,
    b,
    e,
    d
  ]);
  assert.deepEqual(
    state.receipts.map((n) => n.to),
    [b]
  );
  const [receipt] = inbox(state, b);
  assert.equal(receipt.subjectId, 'share');
  assert.equal(receipt.replyId, undefined);
  assert.equal(receipt.target, 'comment');
  assert.match(receipt.text, /提到了你/);
  assert.deepEqual(write(empty, 'post', c, '转发给 @山岚岭', undefined, undefined, [d]).receipts, []);
});

test('likes on posts and replies are separate and repeated toggles cannot revive a notice', () => {
  const state = like(like(first, c), c, 'first');
  const [liked] = inbox(state, a);
  assert.equal(liked.type, '点赞收藏');
  assert.equal(liked.subjectId, 'post');
  assert.equal(liked.icon, 'heart');
  assert.equal(inbox(state, b)[0].replyId, 'first');
  assert.equal(inboxPage(inbox(state, a), { ...initialView, category: '互动', type: '评论' }).rows.length, 1);
  assert.equal(
    inboxPage(inbox(state, a), { ...initialView, category: '互动', type: '点赞收藏' }).rows.length,
    1
  );
  const marks = setStatus({}, [liked.id], 'deleted');
  const unlike = like(state, c);
  assert.equal(view(unlike, c).liked, false);
  const again = like(unlike, c);
  assert.equal(view(again, c).liked, true);
  assert.equal(again.receipts.length, state.receipts.length);
  assert.deepEqual(
    visibleNotices(inbox(again, a), marks).map((n) => n.type),
    ['评论']
  );
});

test('photo-only comments are valid, empty inputs, absent threads and visitors cannot write', () => {
  const photo = { id: 'upload', name: '海湾', url: 'blob:example' };
  const added = write(original, 'photo', b, '', 'post', undefined, [], [photo]);
  assert.equal(view(added, a).replies[0].photos[0], photo);
  assert.equal(inbox(added, a)[0].summary, '图片');
  for (const id of ['anonymous', 'missing', e]) {
    assert.equal(like(original, id), original);
    assert.equal(write(original, 'note', id, '不应发布', 'post'), original);
  }
  assert.equal(write(original, 'note', b, '  ', 'post'), original);
  assert.equal(write(original, 'note', b, 'hello', 'gone'), original);
  assert.equal(write(original, 'note', b, 'hello', 'post', 'gone'), original);
  assert.equal(like(original, b, 'gone'), original);
  assert.equal(like(empty, b), empty);
});

test('profile daily list filters the posts by author and still treats the reader as the actor', () => {
  const state = write(like(first, b), 'other', b, '同名作者的分享');
  const profile = postsFor(state.posts, b, people, a);
  assert.deepEqual(
    profile.map((p) => p.id),
    ['post']
  );
  assert.equal(profile[0].mine, false);
  assert.equal(profile[0].liked, true);
  assert.equal(profile[0].replies[0].mine, true);
  assert.equal(profile[0].replies[0].authorId, b);
  assert.deepEqual(postsFor(state.posts, b, people, c), []);
  assert.deepEqual(
    postsFor(state.posts, b, people).map((p) => p.id),
    ['other', 'post']
  );
});
