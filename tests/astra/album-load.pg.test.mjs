import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { beijingDateKey } from '@artzoo/domain';
import { dataOf, member, request } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';

const ids = (rows) => rows.map((row) => row.id);
const get = async (user, path, query) => dataOf(await request(path, { query, cookie: user?.cookie }));
const list = (user, query) => get(user, 'albums', query);
const albumPage = (user, id, query = {}) => get(user, 'albums/photos', { id, ...query });
const profile = (user, memberId, query = {}) => get(user, 'albums/profile', { memberId, ...query });
const thumbnail = (photo) => '/api/astra/media/' + photo.mediaId + '/thumbnail';
const preview = (photo) => '/api/astra/media/' + photo.mediaId + '/preview';

// 本用例只生成相册与媒体引用，不写图片文件。真实上传及各尺寸访问在 albums.pg.test.mjs 中验证。
async function seed(db, author, contributor) {
  const createdAt = new Date(Date.now() - 1000);
  const day = beijingDateKey(createdAt.getTime());
  const categories = ['活动', '摄影', '日常', '线下'];
  const albums = Array.from({ length: 100 }, (_, i) => ({
    id: randomUUID(),
    name: '同刻相册' + (i + 1),
    category: categories[i % 4],
    creatorId: author.account.id,
    visibility: i % 3 === 1 ? 'MEMBERS' : 'PUBLIC',
    uploadMode: 'community',
    createdAt
  }));
  await db.album.createMany({ data: albums });
  const all = albums.flatMap((album, index) =>
    Array.from({ length: index === 99 ? 120 : 12 }, (_, i) => ({
      id: randomUUID(),
      albumId: album.id,
      mediaId: randomUUID(),
      createdAt,
      uploaderId: ((index === 99 && i < 24) || i % 3 === 0 ? author : contributor).account.id,
      name: '第' + (index + 1) + '册' + (i + 1) + '.png'
    }))
  );
  const byId = new Map(albums.map((a) => [a.id, a]));
  for (let start = 0; start < all.length; start += 200) {
    const photos = all.slice(start, start + 200);
    await db.mediaAsset.createMany({
      data: photos.map((row) => ({
        id: row.mediaId,
        ownerId: row.uploaderId,
        requestId: randomUUID(),
        fingerprint: 'a'.repeat(64),
        kind: 'album',
        stage: 'READY',
        day,
        uploaded: 3,
        bytes: 3,
        mime: 'image/png',
        width: 1,
        height: 1,
        frames: 1,
        generation: randomUUID(),
        createdAt
      }))
    });
    await db.albumPhoto.createMany({ data: photos });
    await db.mediaUse.createMany({
      data: photos.map((photo) => ({
        mediaId: photo.mediaId,
        subject: 'album-photo',
        targetId: photo.id,
        audience: byId.get(photo.albumId).visibility === 'PUBLIC' ? 'PUBLIC' : 'SIGNED',
        original: false
      }))
    });
  }
  const byAlbum = new Map(albums.map((a) => [a.id, []]));
  for (const photo of all) byAlbum.get(photo.albumId).push(photo);
  for (const album of albums)
    await db.album.update({
      where: { id: album.id },
      data: { coverPhotoId: byAlbum.get(album.id)[0].id }
    });
  return { albums: albums.reverse(), byAlbum, all };
}

async function walkDirectory(user, query, expected, byAlbum) {
  const totalPages = Math.ceil(expected.length / 12);
  const seen = [];
  for (let page = 1; page <= totalPages; page++) {
    const batch = await list(user, { ...query, page });
    assert.equal(batch.page, page);
    assert.equal(batch.total, expected.length);
    assert.equal(batch.totalPages, totalPages);
    const slice = expected.slice((page - 1) * 12, page * 12);
    assert.deepEqual(ids(batch.items), ids(slice));
    for (const item of batch.items) {
      const albumPhotos = byAlbum.get(item.id);
      assert.equal(item.count, albumPhotos.length);
      assert.equal(item.coverPhotoId, albumPhotos[0].id);
      assert.equal(item.coverUrl, thumbnail(albumPhotos[0]));
      for (const key of ['photos', 'description', 'photoIds', 'original'])
        assert.ok(!Object.hasOwn(item, key));
      if (!user) assert.ok(!Object.hasOwn(item, 'creatorId') && item.visibility === 'PUBLIC');
      seen.push(item.id);
    }
  }
  assert.equal(new Set(seen).size, expected.length);
}

async function walkPhotos(fetchPage, expected, size, user) {
  const totalPages = Math.ceil(expected.length / size);
  const seen = [];
  for (let page = 1; page <= totalPages; page++) {
    const result = await fetchPage(page);
    assert.equal(result.page, page);
    assert.equal(result.totalPages, totalPages);
    assert.equal(result.total, expected.length);
    assert.equal(result.missing, false);
    const slice = expected.slice((page - 1) * size, page * size);
    assert.deepEqual(ids(result.items), ids(slice));
    for (const [index, item] of result.items.entries()) {
      const row = slice[index];
      assert.equal(item.position, seen.length + 1);
      assert.equal(item.albumId, row.albumId);
      assert.equal(item.name, row.name);
      assert.equal(item.url, preview(row));
      assert.equal(item.thumbnail, thumbnail(row));
      assert.ok(!Object.hasOwn(item, 'original'));
      assert.equal(item.canDelete, user?.account.id === row.uploaderId);
      if (user) assert.equal(item.uploader, row.uploaderId);
      else assert.ok(!Object.hasOwn(item, 'uploader'));
      seen.push(item.id);
    }
  }
  assert.equal(new Set(seen).size, expected.length);
  return seen;
}

test('同刻 100 本相册与 1308 个引用，首册 120 张。目录、相册和上传者页不重漏，批删后按新位置定位', async (t) => {
  const isolated = await createAstraDatabase();
  t.after(() => isolated.close());
  const db = isolated.db;
  const author = await member(db),
    contributor = await member(db, { membership: 'FRIEND' });
  const { albums, byAlbum, all } = await seed(db, author, contributor);
  const top = albums[0];
  const first = byAlbum.get(top.id);
  assert.equal(albums.length, 100);
  assert.equal(first.length, 120);
  assert.equal(all.length, 1308);
  assert.equal(await db.mediaUse.count({ where: { subject: 'album-photo' } }), 1308);
  const publicAlbums = albums.filter((a) => a.visibility === 'PUBLIC');
  await walkDirectory(contributor, {}, albums, byAlbum);
  await walkDirectory(null, {}, publicAlbums, byAlbum);
  await walkDirectory(author, { publicOnly: 1 }, publicAlbums, byAlbum);
  await walkDirectory(
    author,
    { category: '活动' },
    albums.filter((a) => a.category === '活动'),
    byAlbum
  );
  const last = await list(author, { page: 100 });
  assert.equal(last.page, 9);
  assert.deepEqual(ids(last.items), ids(albums.slice(-4)));
  const shared = await walkPhotos((page) => albumPage(null, top.id, { page }), first, 24, null);
  assert.deepEqual(shared, ids(first));
  const viewed = [];
  for (const album of albums) {
    const batch = await walkPhotos(
      (page) => albumPage(contributor, album.id, { page }),
      byAlbum.get(album.id),
      24,
      contributor
    );
    viewed.push(...batch);
  }
  assert.equal(new Set(viewed).size, 1308);
  const byUploader = (actor) => all.filter((row) => row.uploaderId === actor.account.id).reverse();
  const personal = [];
  for (const uploader of [author, contributor]) {
    const batch = await walkPhotos(
      (page) => profile(contributor, uploader.account.id, { page }),
      byUploader(uploader),
      12,
      contributor
    );
    personal.push(...batch);
  }
  assert.deepEqual(personal.sort(), viewed.sort());

  const lastPhoto = first.at(-1);
  const direct = await albumPage(null, top.id, { page: 1, locate: lastPhoto.id });
  assert.equal(direct.page, 5);
  assert.deepEqual(ids(direct.items), ids(first.slice(96)));
  assert.equal(direct.items.at(-1).position, 120);
  assert.ok(!direct.missing);
  const early = await albumPage(null, top.id, { page: 5, locate: first[23].id });
  assert.equal(early.page, 1);
  const wrongAlbum = await albumPage(contributor, top.id, { page: 2, locate: all[0].id });
  assert.ok(wrongAlbum.missing);
  assert.equal(wrongAlbum.page, 2);
  assert.deepEqual(ids(wrongAlbum.items), ids(first.slice(24, 48)));
  const own = byUploader(contributor);
  const target = own.at(-1);
  const viaProfile = await profile(author, contributor.account.id, { locate: target.id });
  assert.equal(viaProfile.page, Math.ceil(own.length / 12));
  assert.equal(viaProfile.items.at(-1).id, target.id);
  assert.equal(viaProfile.items.at(-1).position, own.length);
  assert.equal(viaProfile.missing, false);
  const wrongUploader = await profile(author, contributor.account.id, { locate: first[0].id, page: 3 });
  assert.ok(wrongUploader.missing);
  assert.equal(wrongUploader.page, 3);
  assert.deepEqual(ids(wrongUploader.items), ids(own.slice(24, 36)));

  const removed = ids(first.slice(0, 24));
  const deletion = await dataOf(
    await request('albums/remove', {
      cookie: author.cookie,
      body: { id: top.id, version: 1, photoIds: removed, intent: 'delete' }
    })
  );
  assert.deepEqual(deletion, { id: top.id, version: 2 });
  const adjusted = await albumPage(null, top.id, { locate: lastPhoto.id });
  assert.equal(adjusted.total, 96);
  assert.equal(adjusted.totalPages, 4);
  assert.equal(adjusted.page, 4);
  assert.equal(adjusted.items.at(-1).position, 96);
  assert.equal(adjusted.items.at(-1).id, lastPhoto.id);
  const stale = await albumPage(null, top.id, { page: 5, locate: removed[23] });
  assert.ok(stale.missing);
  assert.equal(stale.page, 4);
  assert.deepEqual(ids(stale.items), ids(first.slice(96)));
  const updated = (await list(null, {})).items[0];
  assert.equal(updated.count, 96);
  assert.equal(updated.coverPhotoId, first[24].id);
  assert.equal(updated.coverUrl, thumbnail(first[24]));
  const authorView = await profile(contributor, author.account.id, { locate: removed[0] });
  assert.ok(authorView.missing);
  assert.equal(authorView.total, byUploader(author).length - 24);
  assert.equal((await profile(contributor, contributor.account.id)).total, own.length);
  assert.equal(await db.mediaUse.count({ where: { subject: 'album-photo' } }), 1284);
  assert.equal(await db.mediaUse.count({ where: { targetId: { in: removed } } }), 0);
});
