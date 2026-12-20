import test from 'node:test';
import assert from 'node:assert/strict';
import { ownsActivity, previewActivities } from '../fixtures/activities/activities-preview-data.ts';
import { personalActivityPage } from '../../apps/web/app/preview/my-activities/activity-list.ts';
import { previewPages } from '../../apps/web/app/preview/preview-pages.ts';
import { previewAccess, previewRestriction } from '../../apps/web/app/preview/profile/preview-access.ts';
import { albumForViewer, createPreviewAlbums, visibleAlbums } from '../fixtures/album/album-preview-data.ts';
import { ticketForViewer, samples } from '../fixtures/lottery/sample-tickets.ts';
import { participated } from '../../apps/web/app/preview/lotteries/ticket-state.ts';
import { createWishSession } from '../fixtures/wishes/wish-session.ts';

const visitor = previewAccess('anonymous', '正式成员', 'SUPER_ADMIN');
const friend = previewAccess('friend', '其他亲友', 'NONE');
const member = previewAccess('owner', '正式成员', 'NONE');

test('a signed-out viewer cannot inherit a profile, membership, or previous management rights', () => {
  assert.equal(visitor.membership, null);
  for (const right of ['signed', 'admin', 'superAdmin', 'canHost', 'canPublishWish', 'canCreateLottery'])
    assert.equal(visitor[right], false, right);
  assert.equal(visitor.canEnterLottery('MEMBER'), false);
  assert.equal(visitor.canEnterLottery('MEMBER_FRIEND'), false);
});

test('management and participation are independent even for invited friends on the owner profile', () => {
  for (const duty of ['NONE', 'ADMIN', 'SUPER_ADMIN']) {
    const access = previewAccess('owner', '其他亲友', duty);
    assert.equal(access.admin, duty !== 'NONE');
    assert.equal(access.superAdmin, duty === 'SUPER_ADMIN');
    assert.equal(access.canCreateLottery, access.admin);
    assert.equal(access.canPublishWish, false);
    assert.equal(access.canHost, false);
    assert.equal(access.canEnterLottery('MEMBER'), false);
    assert.equal(access.canEnterLottery('MEMBER_FRIEND'), true);
  }
  assert.ok(member.canHost && member.canPublishWish && member.canCreateLottery);
  assert.ok(member.canEnterLottery('MEMBER'));
  assert.equal(member.admin, false);
});

test('formal members only manage their own activities, even after changing viewers', () => {
  const second = previewAccess('guest', '正式成员', 'ADMIN');
  assert.ok(member.canHost && second.canHost);
  const sample = previewActivities.find((item) => item.id === 'treasure-maps');
  assert.ok(ownsActivity(sample, member.viewer));
  assert.equal(ownsActivity(sample, second.viewer), false);
  const created = { ...sample, id: 'new', creatorId: second.viewer, owned: true };
  assert.equal(ownsActivity(created, member.viewer), false);
  assert.equal(ownsActivity(created, null), false);
  assert.equal(ownsActivity(created, second.viewer), true);
  const invited = { ...created, creatorId: 'invited-member' };
  assert.equal(ownsActivity(invited, member.viewer), false);
  assert.ok(ownsActivity(invited, 'invited-member'));
  const activity = { ...created, owned: ownsActivity(created, member.viewer) };
  // The endpoint filters by viewer. A row visible through a registration must
  // never give its reader organizer controls (also exercised on PostgreSQL).
  const page = personalActivityPage({
    items: [{ ...activity, registration: { scene: 'GAME', seatNumber: 1 } }],
    now: Date.now(),
    page: 1,
    total: 1,
    totalPages: 1
  });
  assert.equal(page.rows.length, 1);
  assert.equal(page.rows[0].activity.owned, false);
  assert.equal(page.rows[0].registration.seatNumber, 1);
});

test('public albums are explicitly visible and have no guest upload or photo controls', () => {
  const all = createPreviewAlbums();
  const visible = visibleAlbums(all, visitor.signed);
  assert.ok(visible.length > 0 && visible.length < all.length);
  assert.ok(visible.some((album) => album.artwork));
  assert.equal(visibleAlbums(all, friend.signed).length, all.length);
  assert.deepEqual(
    visible,
    all.filter((album) => album.visibility === 'PUBLIC')
  );
  for (const album of visible) {
    const view = albumForViewer(album, visitor, true);
    assert.equal(view.canUpload || view.canSetCover || view.canDelete || view.canModerate, false);
    assert.equal(
      view.photos.some((photo) => photo.canDelete),
      false
    );
  }
});

test('album creator, uploader, moderator and active registration have different rights', () => {
  const albums = createPreviewAlbums();
  const restricted = albums.find((album) => album.creatorId === 'owner' && album.uploadMode === 'creator');
  assert.equal(albumForViewer(restricted, member, false).canSetCover, true);
  const moderator = previewAccess('friend', '其他亲友', 'ADMIN');
  const other = albumForViewer(restricted, moderator, true);
  assert.equal(other.canModerate, true);
  assert.equal(other.canUpload || other.canSetCover || other.canDelete, false);
  const linked = albums.find((album) => album.activityId);
  assert.equal(albumForViewer(linked, moderator, false).canUpload, false);
  assert.equal(albumForViewer(linked, friend, true).canUpload, true);
  const shared = albums.find((album) => album.uploadMode === 'community');
  shared.photos[0].uploader = 'friend';
  assert.equal(albumForViewer(shared, friend, false).photos[0].canDelete, true);
  assert.equal(albumForViewer(shared, member, false).photos[0].canDelete, false);
});

test('a guest sees public lottery results without personal progress, pending reveals, or prize ownership', () => {
  const visible = samples.map((ticket) => ticketForViewer(ticket, visitor));
  assert.ok(visible.some((ticket) => ticket.result?.winners.length));
  assert.equal(visible.some(participated), false);
  for (const row of visible) {
    assert.equal(row.isCreator || row.mine.eligible, false);
    assert.equal(row.mine.count, null);
    assert.equal(row.mine.joinedAt, null);
    assert.equal(row.mine.prize, null);
    assert.equal(row.mine.state, 'NONE');
    assert.ok(!row.result?.winners.some((person) => person.gameNickname === '你'));
  }
  assert.ok(samples.some(participated));
  const original = samples.find((row) => row.audience === 'MEMBER' && row.mine.state === 'ACTIVE');
  assert.equal(ticketForViewer(original, friend).mine.state, 'NONE');
  assert.equal(ticketForViewer(original, member).mine.state, 'ACTIVE');
});

test('wishes stay readable, guest writes are ignored, and a friend can join the discussion', () => {
  const wish = { id: 'public', mine: true, author: '我', count: 0, comments: [] };
  const names = { owner: '白桃乌龙', friend: '山岚' };
  const board = createWishSession([wish]);
  const entry = { interested: true, replies: [{ id: 'reply', mine: true, text: '一起去' }] };
  board.update('public', 'anonymous', entry);
  board.remove('public', 'anonymous', true);
  board.publish({ ...wish, id: 'other' }, friend);
  assert.deepEqual(board.discussion('public', 'anonymous', names), { interested: false, replies: [] });
  assert.equal(board.list('anonymous', names).length, 1);
  board.update('public', 'friend', entry);
  assert.equal(board.list('anonymous', names)[0].count, 1);
  assert.equal(board.discussion('public', 'anonymous', names).replies[0].author, names.friend);
  assert.equal(board.discussion('public', 'friend', names).interested, true);
});

test('preview gates keep public pages readable, and private destinations require a signed-in viewer', () => {
  for (const path of previewPages.map((page) => page.href)) {
    assert.equal(previewRestriction(path, visitor), undefined);
    assert.equal(previewRestriction(path, visitor, 'expired'), 'expired');
    assert.equal(previewRestriction(path, visitor, 'disabled'), 'disabled');
    assert.equal(previewRestriction(path, member, 'expired'), undefined);
  }
  for (const name of [
    'profile',
    'members',
    'messages',
    'my-activities',
    'activity-penalties',
    'management'
  ]) {
    const path = '/preview/' + name;
    assert.equal(previewRestriction(path, visitor), 'login');
    assert.equal(previewRestriction(path, visitor, 'disabled'), 'disabled');
    for (const actor of [friend, member])
      assert.equal(previewRestriction(path, actor), name === 'management' ? 'management' : undefined);
  }
});

test('direct wish form links follow participation rights independently of management access', () => {
  for (const role of ['NONE', 'ADMIN', 'SUPER_ADMIN']) {
    const invited = previewAccess('owner', '其他亲友', role);
    const signed = previewAccess('friend', '正式成员', role);
    assert.equal(
      previewRestriction('/preview/management', invited),
      role === 'NONE' ? 'management' : undefined
    );
    for (const part of ['new', 'draft/edit', 'draft/activity']) {
      const path = '/preview/wishes/' + part;
      assert.equal(previewRestriction(path, visitor), 'login');
      assert.equal(previewRestriction(path, invited), 'wish');
      assert.equal(previewRestriction(path, signed), undefined);
    }
    assert.equal(previewRestriction('/preview/wishes', invited), undefined);
  }
});
