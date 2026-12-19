import assert from 'node:assert/strict';
import test from 'node:test';
import { previewAccess } from '../../apps/web/app/preview/profile/preview-access.ts';
import {
  albumActivity,
  albumForViewer,
  appendPhotos,
  createPreviewAlbums,
  linkableActivities,
  memberPhotos,
  saveAlbum,
  visibleAlbums
} from '../../apps/web/app/preview/album/album-preview-data.ts';
import { previewActivities } from '../../apps/web/app/preview/activities/activities-preview-data.ts';
import {
  changeFeature,
  featuredSlides,
  initialFeatures,
  retainFeatures
} from '../../apps/web/app/preview/album/featured.ts';

const now = Date.parse('2026-12-31T16:05:00Z');
const actor = previewAccess('owner', '正式成员', 'NONE', 'registered');
const peer = previewAccess('owner', '正式成员', 'NONE', 'peer');
const admin = previewAccess('owner', '正式成员', 'ADMIN', 'moderator');
const visitor = previewAccess('anonymous', '正式成员', 'ADMIN', 'registered');
const friend = previewAccess('friend', '其他亲友', 'NONE', 'invited');
const origin = createPreviewAlbums();
const basic = {
  name: '  海边散步纪念  ',
  description: '  一起看海  ',
  category: '摄影',
  visibility: 'MEMBERS',
  uploadMode: 'creator',
  uploadsClosed: false
};
const create = (access = actor, input = basic, activities = []) =>
  saveAlbum(origin, access, '新成员', input, activities, now);
const edit = (album, patch, person = actor) =>
  saveAlbum([album], person, '新昵称', { ...album, ...patch }, [], now, album.id);
const photo = { id: 'p', name: '散步', url: 'blob:example' };
const first = create();
const author = previewAccess('owner', '正式成员', 'NONE');

test('new members do not inherit album, upload, or photo controls from the sample owner', () => {
  const sample = origin.find((a) => a.creatorId === 'owner');
  const view = albumForViewer(sample, actor, false);
  assert.equal(
    view.canSetCover || view.canEdit || view.canDelete || view.canUpload || view.canModerate,
    false
  );
  assert(view.photos.every((p) => !p.canDelete));
  assert.equal(appendPhotos(sample, [photo], actor, false), sample);
  assert.equal(albumForViewer(sample, author, false).canEdit, true);
  const mod = albumForViewer(sample, admin, true);
  assert.equal(mod.canModerate, true);
  assert.equal(mod.canEdit || mod.canUpload || mod.canDelete, false);
  assert.equal(typeof edit(sample, { name: '越权改名' }, admin), 'string');
});

test('signed members and friends can create while malformed and conflicting drafts fail', () => {
  assert.equal(first.name, '海边散步纪念');
  assert.equal(first.description, '一起看海');
  assert.equal(first.date, '1月1日');
  assert.equal(first.creatorId, actor.accountId);
  assert.equal(create(friend).creatorId, friend.accountId);
  assert.equal(typeof create(visitor), 'string');
  for (const patch of [
    { name: '  ' },
    { name: 'x'.repeat(101) },
    { description: '夜'.repeat(2001) },
    { name: ' ' + origin[0].name },
    { uploadMode: 'activity' }
  ])
    assert.equal(typeof create(actor, { ...basic, ...patch }), 'string');
  assert.equal(typeof edit(first, { name: '他人更名' }, peer), 'string');
  assert.equal(typeof edit(first, { name: '游客更名' }, visitor), 'string');
});

test('renaming preserves creator, identity and first cover; visibility and upload rights change immediately', () => {
  const published = appendPhotos(first, [photo, { ...photo, id: 'p2' }], actor, false);
  assert.equal(published.coverPhotoId, photo.id);
  assert.equal(published.photos[0].uploader, actor.accountId);
  assert.deepEqual(visibleAlbums([published], false), []);
  const changed = edit(published, {
    name: '海边',
    category: '日常',
    uploadMode: 'community',
    visibility: 'PUBLIC'
  });
  for (const key of ['id', 'creator', 'creatorId', 'date', 'photos', 'coverPhotoId'])
    assert.equal(changed[key], published[key]);
  assert.equal(changed.name, '海边');
  assert.equal(changed.category, '日常');
  assert.deepEqual(visibleAlbums([changed], false), [changed]);
  assert.equal(albumForViewer(changed, visitor, true).canUpload, false);
  assert.equal(appendPhotos(changed, [photo], visitor, true), changed);
  assert.equal(albumForViewer(changed, friend, false).canUpload, true);
  const closed = edit(changed, { uploadsClosed: true, visibility: 'MEMBERS' });
  assert.deepEqual(visibleAlbums([closed], false), []);
  assert.equal(albumForViewer(closed, actor, true).canUpload, false);
  assert.equal(appendPhotos(closed, [photo], peer, true), closed);
  assert.equal(albumForViewer(edit(closed, { uploadsClosed: false }), friend, false).canUpload, true);
});

test('a contributor manages their own uploads only, and removing photos cannot undo contributor history', () => {
  const opened = edit(first, { uploadMode: 'community' });
  const mine = appendPhotos(opened, [photo], actor, false);
  assert.equal(albumForViewer(mine, actor, false).canDelete, true);
  const shared = appendPhotos(mine, [{ ...photo, id: 'new', uploader: 'spoof' }], peer, false);
  assert.equal(shared.coverPhotoId, 'p');
  assert.equal(shared.photos[1].uploader, peer.accountId);
  assert.deepEqual(
    albumForViewer(shared, peer, false).photos.map((p) => p.canDelete),
    [false, true]
  );
  assert.deepEqual(
    albumForViewer(shared, actor, false).photos.map((p) => p.canDelete),
    [true, true]
  );
  const empty = edit({ ...shared, photos: [], coverPhotoId: null }, { name: '还在' });
  assert.equal(albumForViewer(empty, actor, false).canDelete, false);
  assert.equal(albumForViewer(empty, actor, false).canEdit, true);
  assert.equal(albumForViewer(empty, peer, false).canSetCover, false);
});

test('linked albums require the host, fix the activity and require active registration to upload', () => {
  const game = previewActivities.find((a) => a.id === 'treasure-maps');
  const linked = { ...basic, activityId: game.id };
  const activities = [game];
  assert.deepEqual(linkableActivities(activities, [], actor), []);
  assert.equal(typeof create(actor, linked, activities), 'string');
  assert.equal(typeof create(author, linked, [{ ...game, canceled: true }]), 'string');
  const album = create(author, linked, activities);
  assert.equal(album.category, '活动');
  assert.equal(album.uploadMode, 'activity');
  assert.deepEqual(linkableActivities(activities, [album], author), []);
  assert.equal(typeof edit(album, { activityId: undefined }, author), 'string');
  assert.equal(edit(album, { uploadMode: 'community' }, author).uploadMode, 'activity');
  assert.equal(appendPhotos(album, [photo], peer, false), album);
  assert.equal(appendPhotos(album, [photo], friend, true).photos[0].uploader, friend.accountId);
  const period = (id) => ({
    ...game,
    id: 'period-' + id,
    mode: 'SERIES',
    period: { number: id, seriesId: 'week' }
  });
  assert.deepEqual(
    linkableActivities([period(1), period(2)], [], author).map((a) => a.id),
    ['period-1']
  );
  assert.deepEqual(linkableActivities([{ ...game, creatorId: 'peer' }], [], author), []);
});

test('a series album accepts another active date of the same series only', () => {
  const first = { id: 'a', mode: 'SERIES', title: '周末合影', period: { seriesId: 'week', number: 1 } };
  const second = { ...first, id: 'b', period: { seriesId: 'week', number: 2 } };
  const canceled = { activity: { ...first, canceled: true }, wasRegistered: true };
  const active = { activity: second, registration: { seat: 3 } };
  assert.deepEqual(albumActivity([canceled, active], 'a'), { activityTitle: first.title, registered: true });
  assert.equal(albumActivity([canceled], 'a').registered, false);
  assert.equal(albumActivity([active], 'missing').registered, false);
  const other = { ...second, period: { ...second.period, seriesId: 'other' } };
  assert.equal(albumActivity([canceled, { ...active, activity: other }], 'a').registered, false);
});

test('personal photos follow uploader, album visibility and removals without leaking other contributions', () => {
  const album = create(actor, { ...basic, uploadMode: 'community' });
  const own = appendPhotos(album, [photo], actor, false);
  const both = appendPhotos(own, [{ ...photo, id: 'q', name: '朋友的照片' }], peer, false);
  const other = { ...both, id: 'other', visibility: 'PUBLIC', name: '另一本相册' };
  const albums = [both, other];
  const photos = memberPhotos(visibleAlbums(albums, true), actor.accountId);
  assert.deepEqual(
    photos.map((p) => p.name),
    ['散步', '散步']
  );
  assert.notEqual(photos[0].id, photos[1].id);
  assert.deepEqual(memberPhotos(visibleAlbums(albums, false), actor.accountId), [photos[1]]);
  assert.equal(photos[1].albumName, other.name);
  assert.deepEqual(
    memberPhotos([both], peer.accountId).map((p) => p.name),
    ['朋友的照片']
  );
  assert.deepEqual(memberPhotos([own], peer.accountId), []);
  assert.deepEqual(memberPhotos(origin, actor.accountId), []);
  assert.equal(memberPhotos(origin, 'writer-pine').length, 3);
  assert.ok(memberPhotos(origin, 'owner').every((p) => p.url));
});

const publicPhotos = origin.filter((a) => a.visibility === 'PUBLIC');
const ref = (album, position = 0) => ({ albumId: album.id, photoId: album.photos[position].id });
const [sea, second] = publicPhotos;
const detail = ref(sea, 1);
const featured = initialFeatures(origin);

test('only administrators can feature actual public photos, independently of ownership and visibility to the viewer', () => {
  const members = origin.find((a) => a.visibility === 'MEMBERS' && 'url' in a.photos[0]);
  assert.equal(albumForViewer(members, admin, false).canFeature, false);
  assert.equal(albumForViewer(sea, admin, false).canFeature, true);
  for (const access of [visitor, author, actor, peer, friend]) {
    assert.equal(albumForViewer(sea, access, false).canFeature, false);
    for (const action of ['add', 'remove', 'up', 'down'])
      assert.equal(
        changeFeature(origin, featured, access, action === 'add' ? detail : featured[1], action),
        featured
      );
  }
  const placeholder = ref(
    sea,
    sea.photos.findIndex((p) => 'color' in p)
  );
  for (const invalid of [
    placeholder,
    ref(members),
    { ...detail, photoId: 'missing' },
    { ...detail, albumId: 'missing' }
  ]) {
    assert.equal(changeFeature(origin, featured, admin, invalid, 'add'), featured);
    assert.deepEqual(featuredSlides(origin, [invalid]), []);
  }
  assert.deepEqual(featuredSlides(origin, featured), featuredSlides(visibleAlbums(origin, false), featured));
  assert.equal(featured.length, publicPhotos.length);
});

test('a pick identifies the photo within its album and reorders without losing another pick', () => {
  const add = (picks, entry) => changeFeature(origin, picks, admin, entry, 'add');
  const picks = add(add(add([], ref(sea)), ref(second)), detail);
  assert.equal(picks.length, 3);
  assert.equal(add(picks, detail), picks);
  const move = (picks, entry, action) => changeFeature(origin, picks, admin, entry, action);
  assert.equal(move(picks, ref(sea), 'up'), picks);
  assert.equal(move(picks, detail, 'down'), picks);
  const sorted = move(picks, detail, 'up');
  assert.deepEqual(sorted, [ref(sea), detail, ref(second)]);
  assert.deepEqual(move(sorted, detail, 'down'), picks);
  assert.deepEqual(move(sorted, ref(sea), 'remove'), [detail, ref(second)]);
  assert.deepEqual(
    featuredSlides([{ ...sea, name: '更名', coverPhotoId: detail.photoId }], picks).map((s) => [
      s.name,
      s.count,
      s.artwork
    ]),
    [
      ['更名', sea.photos.length, sea.photos[0].url],
      ['更名', sea.photos.length, sea.photos[1].url]
    ]
  );
});

test('only sample covers follow edits, with no duplicates or resurrection after narrowing access or removing the source', () => {
  const sample = initialFeatures([sea]);
  const next = [{ ...sea, coverPhotoId: detail.photoId }];
  const manual = changeFeature(origin, [], admin, detail, 'add');
  assert.deepEqual(retainFeatures(next, sample), [{ ...detail, followCover: true }]);
  assert.deepEqual(retainFeatures(next, [...sample, ...manual]), manual);
  assert.deepEqual(retainFeatures([sea], manual), manual);
  for (const updated of [[], [{ ...sea, visibility: 'MEMBERS' }], [{ ...sea, photos: [sea.photos[0]] }]]) {
    const retained = retainFeatures(updated, manual);
    assert.deepEqual(retained, []);
    assert.deepEqual(featuredSlides(updated, manual), []);
    assert.deepEqual(retainFeatures([sea], retained), []);
  }
});
