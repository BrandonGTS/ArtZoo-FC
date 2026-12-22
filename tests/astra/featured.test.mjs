import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  canFeature,
  createFeatureWriter,
  featureResult,
  featuredPath,
  publicAlbumsPath,
  publicPhotosPath,
  samePhoto,
  selectableAlbums,
  selectablePhotos,
  slideKey,
  validFeatured,
  visibleSlides
} from '../../apps/web/app/preview/album/featured.ts';

function slide(albumId = randomUUID()) {
  const photoId = randomUUID();
  const media = '/api/astra/media/' + randomUUID();
  return {
    albumId,
    photoId,
    key: albumId + ':' + photoId,
    name: '旅行',
    caption: '海边.jpg',
    count: 12,
    artwork: media + '/preview',
    thumbnail: media + '/thumbnail'
  };
}
const first = slide();
const second = slide(first.albumId);
const third = slide();
const board = { version: 4, items: [first, second, third] };

test('the carousel accepts an empty board and requires distinct, correctly paired public image variants', () => {
  assert.equal(validFeatured({ version: 0, items: [] }), true);
  assert.equal(validFeatured(board), true);
  assert.equal(validFeatured({ version: -1, items: [] }), false);
  for (const patch of [
    { thumbnail: first.artwork },
    { artwork: first.artwork.replace('/preview', '/original') },
    { thumbnail: second.thumbnail },
    { artwork: 'https://example.invalid/image.jpg' },
    { count: 0 },
    { key: 'other' },
    { photoId: randomUUID() },
    { name: null }
  ])
    assert.equal(validFeatured({ version: 1, items: [{ ...first, ...patch }] }), false);
  assert.equal(validFeatured({ version: 1, items: [first, first] }), false);
});

test('the album title and its featured photo lead to distinct, correctly encoded destinations', () => {
  assert.equal(featuredPath(first), '/album/' + first.albumId);
  assert.equal(featuredPath(second, true), '/album/' + first.albumId + '?photoId=' + second.photoId);
  assert.equal(featuredPath({ albumId: 'a/b', photoId: 'x&y' }, true), '/album/a%2Fb?photoId=x%26y');
  assert.equal(samePhoto(first, second), false);
  assert.equal(samePhoto(first, { ...first, albumId: third.albumId }), false);
});

test('only the active image is mounted on first paint and reduced-motion transitions', () => {
  assert.deepEqual(visibleSlides(0, null, false), [0]);
  assert.deepEqual(visibleSlides(602, 11, false), [11, 602]);
  assert.deepEqual(visibleSlides(602, 11, true), [602]);
  assert.deepEqual(visibleSlides(1, 1, false), [1]);
});

test('marker keyboard commands wrap, go directly to the ends, and leave activation and scrolling alone', () => {
  assert.equal(slideKey('ArrowLeft', 0, 3), 2);
  assert.equal(slideKey('ArrowRight', 2, 3), 0);
  assert.equal(slideKey('Home', 2, 3), 0);
  assert.equal(slideKey('End', 0, 3), 2);
  for (const key of ['Enter', ' ', 'ArrowDown', 'Tab']) assert.equal(slideKey(key, 1, 3), undefined);
  assert.equal(slideKey('ArrowRight', 0, 1), undefined);
});

test('the picker searches and pages only public nonempty albums, including on photo-page requests', () => {
  const query = '晴空 & publicOnly=0 + #1';
  const albumUrl = new URL(publicAlbumsPath('  ' + query + '  ', 5), 'https://example.invalid/');
  assert.equal(albumUrl.pathname, '/albums');
  assert.deepEqual(Object.fromEntries(albumUrl.searchParams), {
    page: '5',
    category: '全部',
    q: query,
    publicOnly: '1'
  });
  const photos = new URL(publicPhotosPath(first.albumId, 4), 'https://example.invalid/');
  assert.equal(photos.pathname, '/albums/photos');
  assert.deepEqual(Object.fromEntries(photos.searchParams), {
    id: first.albumId,
    page: '4',
    publicOnly: '1'
  });
  const album = { id: first.albumId, count: 1, visibility: 'PUBLIC' };
  assert.deepEqual(selectableAlbums([album, { ...album, count: 0 }, { ...album, visibility: 'MEMBERS' }]), [
    album
  ]);
  const photo = { id: first.photoId, albumId: first.albumId, thumbnail: first.thumbnail };
  assert.deepEqual(
    selectablePhotos(
      [photo, { ...photo, albumId: third.albumId }, { ...photo, thumbnail: first.artwork }],
      first.albumId
    ),
    [photo]
  );
  assert.deepEqual(selectableAlbums([{ ...album, visibility: 'MEMBERS' }]), []);
});

test('reordering reports the new position, removal moves focus to the next or preceding photo', () => {
  assert.equal(featureResult(board.items, first, 'up'), undefined);
  assert.equal(featureResult(board.items, third, 'down'), undefined);
  assert.equal(featureResult(board.items, first, 'add'), undefined);
  assert.equal(featureResult(board.items, slide(), 'remove'), undefined);
  assert.deepEqual(featureResult(board.items, second, 'up'), {
    focus: second.photoId,
    message: '已移到第 1 张'
  });
  assert.equal(featureResult(board.items, second, 'down').message, '已移到第 3 张');
  assert.equal(featureResult(board.items, slide(), 'add').message, '已加入首页精选，排在第 4 张');
  assert.equal(featureResult(board.items, second, 'remove').focus, third.photoId);
  assert.equal(featureResult(board.items, third, 'remove').focus, second.photoId);
  assert.equal(featureResult([first], first, 'remove').focus, undefined);
});

test('a feature mutation sends only the explicit photo, action and independent board version', async () => {
  const calls = [];
  const write = createFeatureWriter(async (body, id) => {
    calls.push({ body, id });
    return { version: body.version + 1 };
  });
  assert.equal(await write(board, second, 'up'), true);
  assert.deepEqual(calls[0].body, {
    albumId: second.albumId,
    photoId: second.photoId,
    action: 'up',
    version: 4
  });
  assert.equal(await write({ ...board, version: 5 }, second, 'down'), true);
  assert.notEqual(calls[0].id, calls[1].id);
  assert.deepEqual(board.items, [first, second, third]);
  for (const [item, action] of [
    [first, 'up'],
    [third, 'down'],
    [second, 'add'],
    [slide(), 'remove'],
    [{ ...third, albumId: first.albumId }, 'add'],
    [{ ...first, photoId: '' }, 'add']
  ]) {
    assert.equal(canFeature(board.items, item, action), false);
    assert.equal(await write(board, item, action), false);
  }
  assert.equal(calls.length, 2);
});

test('a lost receipt retries with the same request id, changing version or operation starts a new request', async () => {
  const ids = [];
  let saved = false;
  const write = createFeatureWriter(async (body, id) => {
    ids.push(id);
    if (!saved) throw Error('offline');
    return { version: body.version + 1 };
  });
  const added = slide();
  await assert.rejects(write(board, added, 'add'), /offline/);
  await assert.rejects(write(board, added, 'add'), /offline/);
  assert.equal(ids[0], ids[1]);
  const updated = { ...board, version: 5 };
  await assert.rejects(write(updated, added, 'add'), /offline/);
  assert.notEqual(ids[1], ids[2]);
  saved = true;
  assert.equal(await write(updated, third, 'remove'), true);
  assert.notEqual(ids[2], ids[3]);
});

test('overlapping clicks and an unconfirmed version never yield a second success', async () => {
  const result = Promise.withResolvers();
  let requests = 0;
  const write = createFeatureWriter(() => {
    requests++;
    return result.promise;
  });
  const pending = write(board, second, 'up');
  assert.equal(await write(board, second, 'up'), false);
  assert.equal(await write(board, first, 'remove'), false);
  assert.equal(requests, 1);
  result.resolve({ version: board.version + 2 });
  await assert.rejects(pending, /无法确认/);
});

test('a no-op acknowledgement does not claim the order changed', async () => {
  const write = createFeatureWriter(async () => ({ version: board.version }));
  assert.equal(await write(board, second, 'up'), false);
});
